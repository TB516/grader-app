import { Effect, Schema } from 'effect';
import { HttpClient } from 'effect/http';

import { CheckFailed, type Check } from '../grading/check';
import { expectContentType, expectStatus, getHtml } from '../grading/response';

/** Bytes asked for per request. Small and bounded, so grading never downloads a whole video. */
const CHUNK_SIZE = 1024;

/** The Content-Range of a partial response, like "bytes 0-1023/8734483". */
const ContentRange = Schema.TemplateLiteralParser([
  'bytes ',
  Schema.Int,
  '-',
  Schema.Int,
  '/',
  Schema.Int
]);

/**
 * GETs CHUNK_SIZE bytes of a media file from `start`, the way a player asks for the part it needs,
 * and returns the file's total size. The range has an end, as Safari's first request does, so a
 * server must honour both ends of it.
 */
const getRange = Effect.fnUntraced(function* (path: string, mediaType: string, start: number) {
  const end = start + CHUNK_SIZE - 1;
  const response = yield* HttpClient.get(path, { headers: { range: `bytes=${start}-${end}` } });
  yield* expectStatus(response, 206);
  yield* expectContentType(response, mediaType);

  const acceptRanges = response.headers['accept-ranges'];
  if (acceptRanges !== 'bytes') {
    return yield* new CheckFailed({
      message: `Expected Accept-Ranges "bytes" but got ${acceptRanges ? `"${acceptRanges}"` : 'none'}`
    });
  }

  const contentRange = response.headers['content-range'] ?? '';
  const [, first, , last, , size] = yield* Schema.decodeUnknownEffect(ContentRange)(
    contentRange
  ).pipe(
    Effect.mapError(
      () =>
        new CheckFailed({
          message: `Content-Range "${contentRange}" is not like "bytes 0-1023/8734483"`
        })
    )
  );
  if (first !== start || last !== end) {
    return yield* new CheckFailed({
      message: `Asked for bytes ${start}-${end} but Content-Range says ${first}-${last}`
    });
  }

  const bytes = yield* response.arrayBuffer;
  if (bytes.byteLength !== CHUNK_SIZE) {
    return yield* new CheckFailed({
      message: `Asked for ${CHUNK_SIZE} bytes but got ${bytes.byteLength}`
    });
  }

  return size;
});

/**
 * Plays from the start, then skips to the middle as a viewer seeking would. First, a request
 * without a Range header must still work, since the PDF says to start from the beginning then.
 * It's a HEAD request, so the whole file isn't downloaded.
 */
const expectStreams = Effect.fnUntraced(function* (path: string, mediaType: string) {
  const whole = yield* HttpClient.head(path);
  if (whole.status !== 200 && whole.status !== 206) {
    return yield* new CheckFailed({
      message: `Without a Range header, expected HTTP status 200 or 206 but got ${whole.status}`
    });
  }
  yield* expectContentType(whole, mediaType);

  const size = yield* getRange(path, mediaType, 0);
  yield* getRange(path, mediaType, Math.floor(size / 2));
});

/** Each page and the media file the PDF has it play. */
const pages = [
  { path: '/', media: 'party.mp4' },
  { path: '/page2', media: 'bling.mp3' },
  { path: '/page3', media: 'bird.mp4' }
];

const fromStartAndMiddle = 'streamed from the start and from the middle';

export const streamingMedia: Check[] = [
  {
    label: 'Pages load at /, /page2 and /page3',
    run: Effect.gen(function* () {
      for (const { path, media } of pages) {
        const html = yield* getHtml(path);
        if (!html.includes(media)) {
          return yield* new CheckFailed({ message: `${path} doesn't load ${media}` });
        }
      }

      const fallback = yield* getHtml('/this-page-does-not-exist');
      const index = yield* getHtml('/');
      if (fallback !== index) {
        return yield* new CheckFailed({
          message: 'An unknown URL returned a different page than /'
        });
      }

      return 'Each page loaded with its media, and an unknown URL returned the index page';
    })
  },
  {
    label: '/party.mp4 streams',
    run: Effect.gen(function* () {
      yield* expectStreams('/party.mp4', 'video/mp4');
      return `/party.mp4 ${fromStartAndMiddle}`;
    })
  },
  {
    label: '/bling.mp3 streams',
    run: Effect.gen(function* () {
      yield* expectStreams('/bling.mp3', 'audio/mpeg');
      return `/bling.mp3 ${fromStartAndMiddle}`;
    })
  },
  {
    label: '/bird.mp4 streams',
    run: Effect.gen(function* () {
      yield* expectStreams('/bird.mp4', 'video/mp4');
      return `/bird.mp4 ${fromStartAndMiddle}`;
    })
  }
];
