import type { Context } from 'hono';
import {
  isOutcome,
  type Outcome,
  type StreamObserver,
  type ServerStreamCtx,
} from '@hono-preact/iso';
import {
  fanStart,
  fanChunk,
  fanEnd,
  fanError,
  fanAbort,
  CHANNEL_HEADER,
  encodeSearchReads,
  encodeWireValue,
  SEARCH_READS_EVENT,
  SEARCH_READS_HEADER,
  type SearchReadTracker,
} from '@hono-preact/iso/internal';
import { maskStreamError } from './stream-error.js';

/**
 * Options shared by both SSE response helpers. Encodes the lifecycle the SSE
 * pump runs through:
 *
 * - Observer fanout: `onStart` fires before the first chunk, `onChunk` per
 *   value yielded by the source, `onEnd` on normal completion, `onError` on
 *   a thrown error, `onAbort` when the consumer cancels the response stream
 *   before the source finishes.
 */
export type SseResponseOptions = {
  /**
   * When true, the generator's return value (if defined) is emitted as
   * `event: result` before the stream closes. Only meaningful for
   * generator-sourced responses; ignored for `ReadableStream` sources.
   */
  emitResult?: boolean;
  /**
   * Which search params the source has read. The headers carry them, and a
   * `search` frame updates them when the source reads another one later.
   */
  reads?: SearchReadTracker;
  /**
   * Stream observers harvested from the loader/action's `use` array (the
   * non-middleware partition). Hooks are isolated: a throwing observer
   * never corrupts the stream.
   */
  observers?: ReadonlyArray<StreamObserver<unknown, never>>;
  /** Server-stream ctx threaded to each observer hook. */
  observerCtx?: ServerStreamCtx;
  /**
   * The encoded channel snapshot to carry on the `X-HP-Channels` response
   * header, or `undefined` when the request's route-node chain published
   * nothing. Must ride the `Response` init here: once the stream body starts
   * flushing chunks there is no later point to add a header.
   */
  channelHeader?: string;
  /**
   * When true, a thrown stream error's real `message` and `name` ride the
   * `event: error` frame. When false (default), the frame is masked as
   * `{ message: 'Stream failed', name: 'Error' }`: mid-stream errors reach
   * the client verbatim on the wire, so production must not leak internal
   * detail (mirroring the JSON paths' 'Loader failed' / 'Action failed'
   * masking).
   */
  dev?: boolean;
  /**
   * Encodes a `deny`, `redirect` or timeout the source threw, which the
   * `event: error` frame then carries unmasked: the author wrote it for the
   * client. Without it an outcome is masked like any other throw.
   */
  outcomeBody?: (outcome: Outcome) => unknown;
};

type SSEFrame = { event?: string; id?: string; data: string };

function sseEncodeTransform(): TransformStream<SSEFrame, Uint8Array> {
  const encoder = new TextEncoder();
  return new TransformStream<SSEFrame, Uint8Array>({
    transform(frame, controller) {
      const lines: string[] = [];
      if (frame.event) lines.push(`event: ${frame.event}`);
      if (frame.id) lines.push(`id: ${frame.id}`);
      lines.push(`data: ${frame.data}`);
      controller.enqueue(encoder.encode(lines.join('\n') + '\n\n'));
    },
  });
}

function encodeErrorPayload(
  err: unknown,
  dev: boolean,
  outcomeBody?: SseResponseOptions['outcomeBody']
): string {
  if (outcomeBody && isOutcome(err)) return JSON.stringify(outcomeBody(err));
  return JSON.stringify(maskStreamError(err, dev));
}

/**
 * Adapt a `ReadableStream<T>` as an async generator (with no return value).
 * The reader is released in `finally`, which fires either when the consumer
 * stops iterating or when the source is exhausted.
 */
async function* iterReadable<T>(
  stream: ReadableStream<T>
): AsyncGenerator<T, void, unknown> {
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.cancel().catch(() => undefined);
  }
}

/**
 * The shared pump implementation. Iterates `source` (a generator that may
 * return a final value), encodes each yielded value as a JSON `data:` frame,
 * runs the observer lifecycle, and translates errors into `event: error`
 * frames.
 *
 * Observer state (`chunks`, `started`, `finished`) lives in the outer
 * function scope so the outer ReadableStream's `cancel()` callback can fire
 * `onAbort` when the consumer cancels mid-stream.
 */
function buildSseResponse(
  source: AsyncGenerator<unknown, unknown, unknown>,
  options: SseResponseOptions
): Response {
  const {
    emitResult = false,
    observers,
    observerCtx,
    dev = false,
    channelHeader,
    outcomeBody,
    reads,
  } = options;
  let sentReads = reads && encodeSearchReads(reads.reads);
  const obs = observers ?? [];
  let chunks = 0;
  let started = false;
  let finished = false;

  // Sent before the chunk, or the error, they led to.
  function* newReads(): Generator<SSEFrame, void, unknown> {
    const now = reads && encodeSearchReads(reads.reads);
    if (now === undefined || now === sentReads) return;
    sentReads = now;
    yield { event: SEARCH_READS_EVENT, data: now };
  }

  async function* framePump(): AsyncGenerator<SSEFrame, void, unknown> {
    if (obs.length > 0 && observerCtx) {
      fanStart(obs, observerCtx);
      started = true;
    }
    try {
      while (true) {
        const step = await source.next();
        yield* newReads();
        if (step.done) {
          // `return deny(...)` means what `throw deny(...)` does.
          if (outcomeBody && isOutcome(step.value)) throw step.value;
          if (emitResult && step.value !== undefined) {
            yield { event: 'result', data: JSON.stringify(step.value) };
          }
          if (started && observerCtx) {
            fanEnd(obs, observerCtx, { chunks, result: step.value });
          }
          finished = true;
          return;
        }
        yield { data: encodeWireValue(step.value) };
        if (started && observerCtx) {
          fanChunk(obs, observerCtx, step.value, chunks);
        }
        chunks += 1;
      }
    } catch (err) {
      await source.return(undefined).catch(() => undefined);
      if (started && observerCtx) {
        fanError(obs, observerCtx, err, { chunks });
      }
      yield* newReads();
      yield { event: 'error', data: encodeErrorPayload(err, dev, outcomeBody) };
      finished = true;
    }
  }

  const pump = framePump();
  const body = new ReadableStream<SSEFrame>({
    async pull(controller) {
      const { value, done } = await pump.next();
      if (done) {
        controller.close();
      } else {
        controller.enqueue(value);
      }
    },
    cancel() {
      // Consumer cancelled before the pump completed. Notify observers via
      // `onAbort` exactly when we've genuinely been aborted mid-stream
      // (i.e. the source started but didn't finish naturally).
      if (!finished && started && observerCtx) {
        fanAbort(obs, observerCtx, { chunks });
      }
      pump.return(undefined).catch(() => undefined);
      source.return(undefined).catch(() => undefined);
    },
  }).pipeThrough(sseEncodeTransform());

  return new Response(body, {
    headers: {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      ...(sentReads !== undefined ? { [SEARCH_READS_HEADER]: sentReads } : {}),
      ...(channelHeader !== undefined
        ? { [CHANNEL_HEADER]: channelHeader }
        : {}),
    },
  });
}

/**
 * Wrap an async generator as an SSE response.
 *
 * Each yield is JSON-encoded and written as a `data:` event. If `emitResult`
 * is true and the generator's return value is defined, it is written as
 * `event: result\ndata: <json>` before the stream closes. If the generator
 * throws, an `event: error` frame is written and the stream closes cleanly.
 * Observer lifecycle hooks (`onStart` / `onChunk` / `onEnd` / `onError` /
 * `onAbort`) fire from inside the pump.
 */
export function sseGeneratorResponse(
  gen: AsyncGenerator<unknown, unknown, unknown>,
  options: SseResponseOptions = {}
): Response {
  return buildSseResponse(gen, options);
}

/**
 * Wrap a `ReadableStream<T>` (with `T` a JSON-encodable value) as an SSE
 * response. Each enqueued chunk is JSON-encoded and written as a `data:`
 * event. Observer lifecycle hooks fire identically to `sseGeneratorResponse`;
 * `emitResult` is not meaningful here (streams have no return value) and is
 * ignored.
 */
export function sseReadableStreamResponse(
  source: ReadableStream<unknown>,
  options: SseResponseOptions = {}
): Response {
  return buildSseResponse(iterReadable(source), {
    ...options,
    emitResult: false,
  });
}

/**
 * Hono keeps headers set with `ctx.c.header()` aside until it builds a
 * response, so one built by hand has to be rebuilt through the context to
 * carry them.
 */
export function withPreparedHeaders(c: Context, res: Response): Response {
  return c.newResponse(res.body, { headers: res.headers });
}

// Re-exported (not redefined) so `loaders-handler` / `page-actions-handler`
// keep importing it from here while sharing one definition with iso's loader
// runner. See `@hono-preact/iso` `internal/async-generator.ts`.
export { isAsyncGenerator } from '@hono-preact/iso/internal/runtime';
