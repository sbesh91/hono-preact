import type { RouteLocation } from './router.js';
import type { InternalLoaderRef } from '../define-loader.js';
import { isBrowser } from '../is-browser.js';
import { fetchLoaderData } from './loader-fetch.js';
import type { SearchReads } from './search-reads.js';
import type { STREAM } from './stream-result.js';

export type LoaderRunCallbacks<T> = {
  /** The response is a stream. Called before its first value is read. */
  onStream: () => void;
  onChunk: (value: T) => void;
  onError: (err: Error) => void;
  onEnd: () => void;
  /** What the value was computed from. A stream can call it again. */
  onReads: (reads: SearchReads) => void;
};

/**
 * Invoke a loader at runtime. Picks between client-side RPC fetch
 * (when in browser + has __moduleKey) and direct fn invocation (SSR
 * or test).
 *
 * The direct-fn path is server-only (it dispatches server middleware and calls
 * `createCaller`), so it lives in `loader-runner-server.ts` and is pulled in
 * via a dynamic `import()`. A
 * browser loader route always takes the fetch path, so it never bundles or
 * fetches that server chunk (REVIEW.md §5, "server stays off the client").
 */
export function runLoader<T>(
  loaderRef: InternalLoaderRef<T, boolean>,
  location: RouteLocation,
  signal: AbortSignal,
  callbacks: LoaderRunCallbacks<T>
): Promise<T | typeof STREAM> {
  const useFetchPath =
    isBrowser() &&
    typeof fetch === 'function' &&
    loaderRef.__moduleKey !== undefined;

  if (useFetchPath) {
    const loaderName = loaderRef.__loaderName ?? 'default';
    const handle = fetchLoaderData<T>(
      loaderRef.__moduleKey!,
      loaderName,
      {
        path: location.path,
        pathParams: (location.pathParams ?? {}) as Record<string, string>,
        searchParams: (location.searchParams ?? {}) as Record<string, string>,
      },
      signal,
      callbacks.onStream,
      callbacks.onReads
    );
    // Stream subsequent chunks to the caller's callbacks. Teardown is driven by
    // the request `signal` (abort stops the pump), so the unsubscribe handle is
    // not retained here.
    handle.subscribe(callbacks);
    return dropIfAborted(handle.first, signal);
  }

  // Direct-fn (SSR / test) path. Loaded lazily so the server-only dispatch
  // cluster never ships to a browser loader route. The client never reaches
  // this branch (the `isBrowser()` gate above), so it never fetches the chunk;
  // the server/worker build resolves it normally. Callers already `await` the
  // result, so the extra microtask is transparent, and the request scope
  // (AsyncLocalStorage) persists across the dynamic import.
  return dropIfAborted(
    import('./loader-runner-server.js').then((m) =>
      m.runLoaderServer<T>(
        loaderRef,
        location,
        signal,
        callbacks.onReads,
        isBrowser() ? callbacks : undefined
      )
    ),
    signal
  );
}

/**
 * A request the caller aborted never settles: its outcome, a late value or the
 * `AbortError` itself, belongs to a location the caller has replaced. Whatever
 * aborted it owns the session's in-flight bookkeeping from then on (see
 * `nextAbortSignal`), so nothing waits on this promise.
 */
function dropIfAborted<T>(run: Promise<T>, signal: AbortSignal): Promise<T> {
  const dropped = () => new Promise<T>(() => {});
  return run.then(
    (value) => (signal.aborted ? dropped() : value),
    (err: unknown) => {
      if (signal.aborted) return dropped();
      throw err;
    }
  );
}
