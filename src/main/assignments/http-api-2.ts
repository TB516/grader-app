import { Effect, Schema } from 'effect';
import { HttpBody, HttpClient } from 'effect/http';

import { CheckFailed, type Check } from '../grading/check';
import { expectContentType, expectStatus, getHtml, readJson } from '../grading/response';

const UNKNOWN_PATH = '/this-page-does-not-exist';

/** A fresh name, so each check adds its own user even when grading the same site again. */
const newUserName = () => `grader-${crypto.randomUUID().slice(0, 8)}`;

/**
 * POSTs to /addUser. The PDF doesn't say how the client sends the user, so the fields go in both
 * the query string and a JSON body. A server that reads a form body can't use either and answers
 * 400 without changing anything, so a complete user that gets a 400 is sent again as a form body.
 *
 * JSON goes first, and an incomplete user is never resent, because a server that JSON.parses a
 * form body without a try/catch crashes. Every correct server already answers 400 to an incomplete
 * user, whichever way it reads the fields.
 */
const postUser = Effect.fnUntraced(function* (user: { name: string; age: string }) {
  const asJson = yield* HttpClient.post('/addUser', {
    urlParams: user,
    body: HttpBody.jsonUnsafe(user)
  });
  if (asJson.status !== 400 || !user.name || !user.age) return asJson;

  return yield* HttpClient.post('/addUser', { urlParams: user, body: HttpBody.urlParams(user) });
});

/** Like a form submitted with empty fields, which is what the starter page sends. */
const missingFields = [
  { name: '', age: '20' },
  { name: newUserName(), age: '' },
  { name: '', age: '' }
];

const MessageBody = Schema.Struct({ message: Schema.NonEmptyString });

/** The PDF asks for a readable message and an id; it doesn't name the ids. */
const ErrorBody = Schema.Struct({ message: Schema.NonEmptyString, id: Schema.NonEmptyString });

/** HEAD responses have no body, but should carry the headers a GET would. */
const expectHead = Effect.fnUntraced(function* (path: string, status: number) {
  const response = yield* HttpClient.head(path);
  yield* expectStatus(response, status);
  yield* expectContentType(response, 'application/json');
});

export const httpApi2: Check[] = [
  {
    label: 'Home page is HTML',
    run: Effect.gen(function* () {
      yield* getHtml('/');
      return '/ returned an HTML page';
    })
  },
  {
    label: '/style.css is served as text/css',
    run: Effect.gen(function* () {
      const response = yield* HttpClient.get('/style.css');
      yield* expectStatus(response, 200);
      yield* expectContentType(response, 'text/css');

      const css = yield* response.text;
      if (!css.trim()) return yield* new CheckFailed({ message: '/style.css was empty' });

      return '/style.css returned CSS';
    })
  },
  {
    label: 'GET /getUsers returns the users as JSON',
    run: Effect.gen(function* () {
      const response = yield* HttpClient.get('/getUsers');
      yield* expectStatus(response, 200);
      yield* expectContentType(response, 'application/json');
      yield* readJson(response, Schema.Unknown);

      return 'GET /getUsers returned 200 with JSON';
    })
  },
  {
    label: 'HEAD /getUsers returns 200',
    run: Effect.gen(function* () {
      yield* expectHead('/getUsers', 200);
      return 'HEAD /getUsers returned 200 with a JSON Content-Type';
    })
  },
  {
    label: 'GET /notReal and unknown URLs return 404 with a message',
    run: Effect.gen(function* () {
      for (const path of ['/notReal', UNKNOWN_PATH]) {
        const response = yield* HttpClient.get(path);
        yield* expectStatus(response, 404);
        yield* expectContentType(response, 'application/json');
        yield* readJson(response, MessageBody);
      }

      return 'GET /notReal and an unknown URL returned 404 with a message';
    })
  },
  {
    label: 'HEAD /notReal returns 404',
    run: Effect.gen(function* () {
      yield* expectHead('/notReal', 404);
      return 'HEAD /notReal returned 404 with a JSON Content-Type';
    })
  },
  {
    label: 'Adding a new user returns 201 with a message',
    run: Effect.gen(function* () {
      const name = newUserName();
      const response = yield* postUser({ name, age: '20' });
      yield* expectStatus(response, 201);
      yield* expectContentType(response, 'application/json');
      yield* readJson(response, MessageBody);

      const users = yield* HttpClient.get('/getUsers');
      const text = yield* users.text;
      if (!text.includes(name)) {
        return yield* new CheckFailed({
          message: `GET /getUsers didn't include the new user "${name}"`,
          details: text.slice(0, 500)
        });
      }

      return `Added "${name}" and GET /getUsers included them`;
    })
  },
  {
    label: 'Updating an existing user returns 204 without a body',
    run: Effect.gen(function* () {
      const name = newUserName();
      const added = yield* postUser({ name, age: '20' });
      yield* expectStatus(added, 201);

      const updated = yield* postUser({ name, age: '21' });
      yield* expectStatus(updated, 204);

      const body = yield* updated.text;
      if (body) {
        return yield* new CheckFailed({ message: 'The 204 response had a body', details: body });
      }

      return `Updated "${name}" and got 204 with no body`;
    })
  },
  {
    label: 'Adding a user without a name or age returns 400 with a message',
    run: Effect.gen(function* () {
      for (const user of missingFields) {
        const response = yield* postUser(user);
        yield* expectStatus(response, 400);
        yield* expectContentType(response, 'application/json');
        yield* readJson(response, MessageBody);
      }

      return 'A missing name, a missing age, and both missing each returned 400 with a message';
    })
  },
  {
    label: 'JSON errors have a message and an id',
    run: Effect.gen(function* () {
      for (const path of ['/notReal', UNKNOWN_PATH]) {
        yield* readJson(yield* HttpClient.get(path), ErrorBody);
      }
      for (const user of missingFields) {
        yield* readJson(yield* postUser(user), ErrorBody);
      }

      return 'Every 404 and 400 response had a message and an id';
    })
  }
];
