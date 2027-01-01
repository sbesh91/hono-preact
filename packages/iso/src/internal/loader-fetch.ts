import { decodeWireValue } from './wire-value.js';
import {
  decodeSearchReads,
  SEARCH_READS_EVENT,
  SEARCH_READS_HEADER,
  type SearchReads,
} from './search-reads.js';
import { readSSE } from './sse-decoder.js';
import { TimeoutError } from '../action.js';
import { LOADERS_RPC_PATH } from './contract.js';
import { toError } from './to-error.js';
import { readValidationIssues } from './validation-issues.js';
import { LoaderValidationError } from '../loader-validation-error.js';
import { LoaderDenyError } from '../loader-deny-error.js';
import { isDenyCode } from '../outcomes.js';
import { applyChannelHeaders } from './channel-sink.js';

export type LoaderFetchCallbacks<T> = {
  onChunk: (value: T) => void;
  onError: (err: Error) => void;
  onEnd: () => void;
};

type SerializedLocation = {
  path: string;
  pathParams: Record<string, string>;
  searchParams: Record<string, string>;
};

export type LoaderFetchHandle<T> = {
  /**
   * Resolves with the first (or only) loader value. Rejects on an error or
   * timeout that occurs before the first chunk. For a redirect outcome the
   * promise never settles (the page is navigating away).
   */
  first: Promise<T>;
  /**
   * Attach callbacks for a streaming loader: onChunk fires for each chunk
   * after the first, onError for a mid-stream error, onEnd at stream
   * end. No-op for non-streaming (JSON) responses. Returns an unsubscribe that
   * stops the background pump. Call at most once.
   */
  subscribe(callbacks: LoaderFetchCallbacks<T>): () => void;
};

type SSEMessage = { event: string; data: string };

/**
 * POST to /__loaders and consume the response.
 *
 * Static loaders return JSON; `handle.first` resolves with the parsed value.
 * Streaming loaders return SSE; `handle.first` resolves with the first chunk
 * and `handle.subscribe(callbacks)` drives the rest (onChunk per later chunk,
 * onError mid-stream, onEnd at end). The pump starts only after `first`
 * settles, so subscribing synchronously after the call loses no chunks.
 */
export function fetchLoaderData<T>(
  moduleKey: string,
  loaderName: string,
  location: SerializedLocation,
  signal: AbortSignal,
  onStream: () => void = () => {},
  onReads: (reads: SearchReads) => void = () => {}
): LoaderFetchHandle<T> {
  // Populated only when the response is SSE and its first chunk has been read.
  // `subscribe` pumps off this iterator; null means a non-streaming response
  // (nothing to pump).
  let streamIter: AsyncGenerator<SSEMessage> | null = null;

  const first = (async (): Promise<T> => {
    const res = await fetch(LOADERS_RPC_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ module: moduleKey, loader: loaderName, location }),
      signal,
    });

    // Applied before the body is examined, and before the `res.ok` bail, so a
    // denied or errored round-trip still updates the store. A 401 is exactly
    // the response that should clear a stale session hint.
    applyChannelHeaders(res.headers);
    onReads(decodeSearchReads(res.headers.get(SEARCH_READS_HEADER)));

    if (!res.ok) throw await loaderHttpError(res);
    if (!isEventStream(res)) return readJsonResult<T>(res);
    if (!res.body) throw new Error('Streaming loader response has no body');

    onStream();
    // SSE: read the first message event (await first chunk). Hand the iterator
    // to `subscribe` so later chunks pump on demand.
    const iter = readSSE(res.body);
    const firstChunk = await readFirstChunk<T>(iter, onReads);
    streamIter = iter;
    return firstChunk;
  })();

  function subscribe(callbacks: LoaderFetchCallbacks<T>): () => void {
    let stopped = false;
    // Start the pump only after `first` settles: a non-streaming response or a
    // pre-first-chunk rejection leaves `streamIter` null (nothing to pump).
    first.then(
      () => {
        if (stopped || streamIter === null) return;
        void pumpStream<T>(
          streamIter,
          () => stopped,
          signal,
          callbacks,
          onReads
        );
      },
      () => {
        /* first rejected before any chunk: no stream to pump */
      }
    );
    return () => {
      stopped = true;
    };
  }

  return { first, subscribe };
}

function isEventStream(res: Response): boolean {
  return (res.headers.get('Content-Type') ?? '').includes('text/event-stream');
}

/**
 * Build the error to throw for a non-ok loader response. Prefers the structured
 * outcome envelope (`timeout` / `deny`), then the legacy `{ error }` shape, then
 * a generic status message with remediation. A `deny` whose `data` carries the
 * reserved validation-issues key becomes a `LoaderValidationError` so the issues
 * survive to the error boundary (`getValidationIssues` parity with actions);
 * any other deny becomes a `LoaderDenyError` carrying status / code / data, so
 * an `errorFallback` can switch on the typed code the way an action consumer
 * can, instead of parsing the message.
 */
async function loaderHttpError(res: Response): Promise<Error> {
  return errorFromBody(await res.json().catch(() => ({})), res.status);
}

type ErrorBody = {
  error?: string;
  __outcome?: string;
  message?: string;
  timeoutMs?: number;
  data?: unknown;
  code?: unknown;
};

function errorFromBody(body: ErrorBody, status: number): Error {
  if (body.__outcome === 'timeout' && typeof body.timeoutMs === 'number') {
    return new TimeoutError(body.timeoutMs);
  }
  if (body.__outcome === 'deny') {
    // `deny()` defaults `message` for first-party callers, but a hand-rolled
    // envelope from custom server middleware might still arrive without one.
    const message =
      typeof body.message === 'string'
        ? body.message
        : `Request denied (${status})`;
    // A loader schema (paramsSchema/searchSchema) failure ships the normalized
    // issues under the reserved key; preserve them on a LoaderValidationError
    // so an error boundary can render field errors via getValidationIssues().
    const issues = readValidationIssues(body.data);
    if (issues) return new LoaderValidationError(status, message, issues);
    // Membership in the DenyCode vocabulary IS the narrowing, so an envelope
    // carrying an unrecognized `code` degrades to `undefined` rather than
    // smuggling an arbitrary string through as a typed code.
    const code = isDenyCode(body.code) ? body.code : undefined;
    return new LoaderDenyError(status, message, { code, data: body.data });
  }
  return new Error(
    body.error ??
      `Loader failed with status ${status}. Check the loader's .server.ts for a thrown error, and the server logs for details.`
  );
}

function isRedirectOutcome(json: unknown): json is { to: string } {
  return (
    json !== null &&
    typeof json === 'object' &&
    (json as { __outcome?: unknown }).__outcome === 'redirect' &&
    typeof (json as { to?: unknown }).to === 'string'
  );
}

/**
 * Parse a non-streaming (JSON) loader response. A loader that legitimately
 * returns `{ __outcome: 'redirect', to }` is misinterpreted as a redirect
 * (documented v0.1 contract; see C6/C4 in the middleware review): we hand off
 * to the browser and return a never-settling promise because the current
 * document is being replaced. Trust boundary: `to` comes straight from the body
 * and is passed to `location.assign`; treat your own server as trusted.
 */
async function readJsonResult<T>(res: Response): Promise<T> {
  const json = decodeWireValue(await res.text());
  if (isRedirectOutcome(json)) return leavePage(json.to);
  return json as T;
}

/** Navigate away. Never settles: the current document is being replaced. */
function leavePage(to: string): Promise<never> {
  if (typeof window !== 'undefined') window.location.assign(to);
  return new Promise(() => {});
}

type LoaderStreamEvent<T> =
  | { kind: 'redirect'; to: string }
  | { kind: 'chunk'; value: T }
  | { kind: 'error'; error: Error }
  | { kind: 'malformed'; which: 'chunk' | 'error'; cause: unknown }
  | { kind: 'reads'; reads: SearchReads }
  | { kind: 'ignore' };

/**
 * Classify one SSE event from the loader RPC stream. Single source of truth for
 * the wire protocol (message = chunk, error = named Error, search = reads) and
 * the JSON parsing. Callers decide disposition (resolve/throw on the first chunk
 * vs. fire callbacks while pumping) and how to surface a malformed event.
 */
function classifyLoaderEvent<T>(ev: SSEMessage): LoaderStreamEvent<T> {
  if (ev.event === 'message') {
    try {
      return { kind: 'chunk', value: decodeWireValue(ev.data) as T };
    } catch (cause) {
      return { kind: 'malformed', which: 'chunk', cause };
    }
  }
  if (ev.event === 'error') {
    try {
      // A `deny`, `redirect` or timeout thrown by the generator arrives as the
      // envelope a non-streaming response carries, plus its status.
      const parsed = JSON.parse(ev.data) as ErrorBody & {
        name?: string;
        status?: number;
      };
      if (isRedirectOutcome(parsed)) return { kind: 'redirect', to: parsed.to };
      if (parsed.__outcome !== undefined) {
        return {
          kind: 'error',
          error: errorFromBody(parsed, parsed.status ?? 500),
        };
      }
      const error = new Error(parsed.message ?? 'Streamed error');
      if (parsed.name) error.name = parsed.name;
      return { kind: 'error', error };
    } catch (cause) {
      return { kind: 'malformed', which: 'error', cause };
    }
  }
  if (ev.event === SEARCH_READS_EVENT) {
    return { kind: 'reads', reads: decodeSearchReads(ev.data) };
  }
  return { kind: 'ignore' };
}

/**
 * Drain the SSE stream until the first `message` event and parse it as `T`.
 * An `error` event before the first message rejects with that error. Other event
 * types are ignored.
 */
async function readFirstChunk<T>(
  iter: AsyncGenerator<SSEMessage>,
  onReads: (reads: SearchReads) => void
): Promise<T> {
  while (true) {
    const step = await iter.next();
    if (step.done) {
      throw new Error('Streaming loader closed before emitting any data');
    }
    const event = classifyLoaderEvent<T>(step.value);
    switch (event.kind) {
      case 'chunk':
        return event.value;
      case 'error':
        throw event.error;
      case 'redirect':
        return leavePage(event.to);
      case 'malformed':
        if (event.which === 'chunk') {
          throw new Error('Malformed first chunk in streaming loader');
        }
        throw new Error('Malformed error event in streaming loader');
      case 'reads':
        onReads(event.reads);
        break;
      case 'ignore':
        break;
    }
  }
}

/**
 * Pump SSE events after the first chunk to the subscriber's callbacks: onChunk
 * per later message, onError on a mid-stream error, onEnd at stream end.
 * Stops early when `isStopped()` flips (unsubscribe) or the request aborts.
 */
async function pumpStream<T>(
  iter: AsyncGenerator<SSEMessage>,
  isStopped: () => boolean,
  signal: AbortSignal,
  callbacks: LoaderFetchCallbacks<T>,
  onReads: (reads: SearchReads) => void
): Promise<void> {
  try {
    while (true) {
      if (isStopped()) return;
      const step = await iter.next();
      if (signal.aborted) return;
      if (step.done) {
        callbacks.onEnd();
        return;
      }
      const event = classifyLoaderEvent<T>(step.value);
      switch (event.kind) {
        case 'chunk':
          callbacks.onChunk(event.value);
          break;
        case 'error':
          callbacks.onError(event.error);
          return;
        case 'redirect':
          void leavePage(event.to);
          return;
        case 'malformed':
          // A malformed mid-stream chunk is skipped; a malformed terminal
          // error event still ends the stream with a generic error.
          if (event.which === 'chunk') break;
          callbacks.onError(new Error('Streamed error'));
          return;
        case 'reads':
          onReads(event.reads);
          break;
        case 'ignore':
          break;
      }
    }
  } catch (err) {
    if (signal.aborted) return;
    callbacks.onError(toError(err));
  }
}
