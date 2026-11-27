import { Effect, Option, Schema } from 'effect';
import { HttpBody, HttpClient, type HttpClientResponse } from 'effect/http';
import { parse, type HTMLElement } from 'node-html-parser';

import { CheckFailed, type Check } from '../grading/check';
import { getHtml } from '../grading/response';

/** A fresh name, so each check works with its own dogs even when grading the same site again. */
const newDogName = () => `grader-${crypto.randomUUID().slice(0, 8)}`;

const BREED = 'Grader Hound';

/** Reads a page into elements that can be searched with CSS selectors. */
const getPage = Effect.fnUntraced(function* (path: string) {
  const html = yield* getHtml(path);

  return yield* Effect.try({
    try: () => parse(html),
    catch: (error) =>
      new CheckFailed({ message: `${path} couldn't be read as HTML`, details: String(error) })
  });
});

/** HTML forms send with GET unless they say otherwise. */
const FormMethod = Schema.Literals(['get', 'post']);

/**
 * A form on page 3, with the names it gives its fields. Students name their routes and fields
 * themselves, so fields are found by what their names contain, like "breed" in "dogBreed".
 */
type DogForm = {
  readonly method: typeof FormMethod.Type;
  readonly path: string;
  readonly fields: {
    readonly name: string | undefined;
    readonly breed: string | undefined;
    readonly age: string | undefined;
  };
  readonly ageType: string | undefined;
};

const readForm = (form: HTMLElement): DogForm | undefined => {
  const method = Schema.decodeUnknownOption(FormMethod)(
    (form.getAttribute('method') ?? 'get').toLowerCase()
  );
  if (Option.isNone(method)) return undefined;

  // The action is relative to /page3, as in a browser. Only the path is kept, since requests go
  // to the submission's address.
  const action = new URL(form.getAttribute('action') ?? '', 'http://site/page3');

  const inputs = form.querySelectorAll('input[name], select[name], textarea[name]');
  const named = (pattern: RegExp) =>
    inputs.find((input) => pattern.test(input.getAttribute('name') ?? ''));
  const breed = named(/breed/i);
  const age = named(/age/i);
  const name = inputs.find(
    (input) => input !== breed && input !== age && /name/i.test(input.getAttribute('name') ?? '')
  );

  return {
    method: method.value,
    path: action.pathname,
    fields: {
      name: name?.getAttribute('name'),
      breed: breed?.getAttribute('name'),
      age: age?.getAttribute('name')
    },
    ageType: age?.getAttribute('type')
  };
};

/** Finds a form on page 3, listing the forms it does have when none fits. */
const findForm = Effect.fnUntraced(function* (
  description: string,
  fits: (form: DogForm) => boolean
) {
  const page = yield* getPage('/page3');
  const forms = page.querySelectorAll('form').flatMap((form) => readForm(form) ?? []);

  const found = forms.find(fits);
  if (found) return found;

  const listed = forms.map(
    ({ method, path, fields }) =>
      `${method.toUpperCase()} ${path} with fields ${Object.values(fields).filter(Boolean).join(', ') || 'none'}`
  );
  return yield* new CheckFailed({
    message: `/page3 has no form ${description}`,
    details: listed.join('\n') || 'No forms found'
  });
});

const findCreateForm = findForm(
  'with name, breed and age fields',
  ({ fields }) =>
    fields.name !== undefined && fields.breed !== undefined && fields.age !== undefined
);

const findLookupForm = findForm(
  'with only a name field, for looking up a dog',
  ({ fields }) => fields.name !== undefined && fields.breed === undefined
);

/** Submits a form the way a browser does, with every field filled in from `values`. */
const submit = (form: DogForm, values: Record<string, string>) => {
  if (form.method === 'post') {
    return HttpClient.post(form.path, { body: HttpBody.urlParams(values) });
  }
  return HttpClient.get(form.path, { urlParams: values });
};

/**
 * The values to submit for a dog, keyed by the form's own field names. Fields the form doesn't
 * have are skipped, so this works for the lookup form too. An empty string is what a browser sends
 * for an empty field.
 */
const formValues = (form: DogForm, dog: { name?: string; breed?: string; age?: string }) => {
  const values: Record<string, string> = {};
  if (form.fields.name && dog.name !== undefined) values[form.fields.name] = dog.name;
  if (form.fields.breed && dog.breed !== undefined) values[form.fields.breed] = dog.breed;
  if (form.fields.age && dog.age !== undefined) values[form.fields.age] = dog.age;
  return values;
};

const describeSubmit = (form: DogForm, response: HttpClientResponse.HttpClientResponse) =>
  `${form.method.toUpperCase()} ${form.path} returned ${response.status}`;

const createDog = Effect.fnUntraced(function* (name: string, age: string) {
  const form = yield* findCreateForm;
  const response = yield* submit(form, formValues(form, { name, breed: BREED, age }));
  if (response.status >= 400) {
    return yield* new CheckFailed({
      message: `Creating a dog failed: ${describeSubmit(form, response)}`,
      details: (yield* response.text).slice(0, 500)
    });
  }
});

/** The text of page 4's list item for a dog, if it has one. */
const findListItem = Effect.fnUntraced(function* (name: string) {
  const page = yield* getPage('/page4');
  return page.querySelectorAll('li').find((item) => item.text.includes(name))?.text;
});

const expectError = Effect.fnUntraced(function* (
  form: DogForm,
  response: HttpClientResponse.HttpClientResponse,
  what: string
) {
  if (response.status >= 400) return;

  return yield* new CheckFailed({
    message: `Expected an error status for ${what}, but ${describeSubmit(form, response)}`,
    details: (yield* response.text).slice(0, 500)
  });
});

export const simpleModels: Check[] = [
  {
    label: 'Page 3 has forms to create and look up a dog',
    run: Effect.gen(function* () {
      const create = yield* findCreateForm;
      if (create.ageType !== 'number') {
        return yield* new CheckFailed({
          message: `The age field's type is ${create.ageType ? `"${create.ageType}"` : 'missing'}, not "number"`
        });
      }

      const lookup = yield* findLookupForm;
      return `Found ${create.method.toUpperCase()} ${create.path} to create and ${lookup.method.toUpperCase()} ${lookup.path} to look up`;
    })
  },
  {
    label: 'A new dog shows up in page 4’s list',
    run: Effect.gen(function* () {
      const name = newDogName();
      yield* createDog(name, '3');

      const item = yield* findListItem(name);
      if (item === undefined) {
        return yield* new CheckFailed({ message: `/page4 has no <li> for the new dog "${name}"` });
      }

      return `Created "${name}" and /page4 listed it`;
    })
  },
  {
    label: 'Creating a dog with missing information returns an error',
    run: Effect.gen(function* () {
      const form = yield* findCreateForm;
      const missing = [
        { field: 'name', dog: { name: '', breed: BREED, age: '3' } },
        { field: 'breed', dog: { name: newDogName(), breed: '', age: '3' } },
        { field: 'age', dog: { name: newDogName(), breed: BREED, age: '' } }
      ];

      for (const { field, dog } of missing) {
        const response = yield* submit(form, formValues(form, dog));
        yield* expectError(form, response, `a dog without a ${field}`);

        if (dog.name && (yield* findListItem(dog.name)) !== undefined) {
          return yield* new CheckFailed({
            message: `A dog without a ${field} was still added to /page4`
          });
        }
      }

      return 'A missing name, breed, or age each returned an error and added no dog';
    })
  },
  {
    label: 'Looking up a dog by name increases its age',
    run: Effect.gen(function* () {
      const name = newDogName();
      yield* createDog(name, '7');
      // A newer dog, so code that ages the most recent dog, like the example's updateLast, fails.
      yield* createDog(newDogName(), '7');

      const lookup = yield* findLookupForm;
      const response = yield* submit(lookup, formValues(lookup, { name }));
      if (response.status >= 400) {
        return yield* new CheckFailed({
          message: `Looking up "${name}" failed: ${describeSubmit(lookup, response)}`,
          details: (yield* response.text).slice(0, 500)
        });
      }

      // Page 4 doesn't have to show ages, so the lookup's own response also counts. The name is
      // removed first, since its random letters can contain digits.
      const showsAge = (text: string) => /\b8\b/.test(text.replaceAll(name, ''));
      const item = (yield* findListItem(name)) ?? '';
      const reply = yield* response.text;
      if (!showsAge(item) && !showsAge(reply)) {
        return yield* new CheckFailed({
          message: `Neither /page4 nor the lookup's response showed "${name}" aged from 7 to 8`,
          details: `/page4: ${item || 'no <li> for the dog'}\nLookup response: ${reply.slice(0, 500)}`
        });
      }

      return `Looking up "${name}" raised its age from 7 to 8`;
    })
  },
  {
    label: 'Looking up a dog that doesn’t exist returns an error',
    run: Effect.gen(function* () {
      const lookup = yield* findLookupForm;

      // A dog that exists must be found first, or a missing route would pass as an error.
      const name = newDogName();
      yield* createDog(name, '3');
      const found = yield* submit(lookup, formValues(lookup, { name }));
      if (found.status >= 400) {
        return yield* new CheckFailed({
          message: `Looking up an existing dog failed too: ${describeSubmit(lookup, found)}`
        });
      }

      const response = yield* submit(lookup, formValues(lookup, { name: newDogName() }));
      yield* expectError(lookup, response, 'a dog that doesn’t exist');

      return `Looking up a missing dog returned ${response.status}`;
    })
  }
];
