import type { Context } from 'hono';
import type { RouteLocation } from './router.js';
import type { InternalLoaderRef } from '../define-loader.js';
import { getRequestHonoContext } from '../cache.js';
import type {
  ServerMiddleware,
  ServerLoaderCtx,
} from '../define-middleware.js';
import { dispatchServer } from './middleware-runner.js';
import { armTimeout, inheritedTimeouts } from './deadline.js';
import { partitionUse } from './use-partitioner.js';
import { coerceLoaderLocation, type LooseLoaderFn } from './loader-schema.js';
import { callerFor } from '../server-caller.js';
import { isAsyncGenerator } from './async-generator.js';
import { withDocumentReads } from './document-search-reads.js';
import { SearchReadTracker } from './search-read-tracker.js';
import type { SearchReads } from './search-reads.js';
import { STREAM } from './stream-result.js';
import type { LoaderRunCallbacks } from './loader-runner.js';

/**
 * The direct-fn loader path: run the loader's server middleware and invoke its
 * function in-process (SSR or test). Everything this module imports is
 * server-only, so `runLoader` pulls it in with a dynamic import that no browser
 * loader route reaches.
 *
 * A loader that returns a generator or a `ReadableStream` resolves to `STREAM`
 * without producing a value. With `callbacks` (a component test, where there is
 * no server to stream from) a generator is read in place.
 *
 * `onReads` gets the search params the value, or the failure, depends on.
 */
export async function runLoaderServer<T>(
  loaderRef: InternalLoaderRef<T, boolean>,
  location: RouteLocation,
  requestSignal: AbortSignal,
  onReads: (reads: SearchReads) => void,
  callbacks?: LoaderRunCallbacks<T>
): Promise<T | typeof STREAM> {
  const tracker = new SearchReadTracker();
  try {
    return await runTracked(
      loaderRef,
      {
        ...location,
        searchParams: tracker.track(location.searchParams ?? {}),
      },
      requestSignal,
      callbacks
    );
  } finally {
    onReads(withDocumentReads(tracker.reads));
  }
}

async function runTracked<T>(
  loaderRef: InternalLoaderRef<T, boolean>,
  location: RouteLocation,
  requestSignal: AbortSignal,
  callbacks?: LoaderRunCallbacks<T>
): Promise<T | typeof STREAM> {
  // Aborted when the result turns out to be a stream, so a function that
  // subscribed to something before returning its generator lets go of it.
  const discard = new AbortController();
  const discardForRequest = () => discard.abort(requestSignal.reason);
  if (requestSignal.aborted) discardForRequest();
  requestSignal.addEventListener('abort', discardForRequest, { once: true });
  const hostSignal = discard.signal;
  const loaderName = loaderRef.__loaderName ?? 'default';

  const { middleware: allMiddleware } = partitionUse(
    loaderRef.use ?? [],
    `the loader's own \`use\` for ${loaderRef.__moduleKey ?? '<unkeyed>'}`
  );
  // Only the loader's own middleware runs here: the app's and the route's
  // already ran around the document. Their `timeout()` entries still count,
  // because each loader has its own deadline.
  const { middleware: serverMw, signal } = armTimeout<'loader'>(
    [
      ...inheritedTimeouts(loaderRef.__routeId),
      ...allMiddleware.filter(
        (m): m is ServerMiddleware<'loader'> => m.runs === 'server'
      ),
    ],
    hostSignal
  );

  const ctx = {
    location,
    signal,
    get c(): Context {
      const c = getRequestHonoContext<Context>();
      if (c === undefined) {
        throw new Error(
          'ctx.c is not available: this loader was invoked without an active server request scope. ' +
            'Loaders that read ctx.c run inside loadersHandler (RPC) or renderPage (SSR); test/edge paths must avoid reading it.'
        );
      }
      return c;
    },
  };

  // Pre-build a ServerLoaderCtx so middleware sees the same
  // ctx shape they see on the RPC path. `c` proxies through the lazy
  // getter so test paths (no request scope) keep working when no consumer
  // reads it.
  const serverCtx: ServerLoaderCtx = {
    scope: 'loader',
    signal,
    location,
    module: loaderRef.__moduleKey ?? '<unkeyed>',
    loader: loaderName,
    get c(): Context {
      return ctx.c;
    },
  };

  const runInner = async (): Promise<unknown> => {
    // coerceLoaderLocation no-ops when both schemas are absent, so the same
    // code shape works for schema and no-schema loaders. This mirrors the RPC
    // path (loaders-handler.ts), which calls coerceLoaderLocation
    // unconditionally, ensuring the two paths cannot diverge.
    const coerced = await coerceLoaderLocation(
      {
        searchSchema: loaderRef.searchSchema,
        paramsSchema: loaderRef.paramsSchema,
      },
      location.pathParams ?? {},
      location.searchParams ?? {}
    );
    // Post-coercion location params are `unknown` (schema output type erased
    // at the ref); the loader author's typed param shape came from the
    // `serverRoute(r).loader` generic. LooseLoaderFn is the sanctioned structural-read
    // boundary shared by BOTH paths (SSR here + RPC loaders-handler).
    const invoke = loaderRef.fn as unknown as LooseLoaderFn;
    // Construct the arg explicitly rather than spreading `ctx` to avoid
    // triggering the lazy `c` getter during object spread. `call` is also
    // lazy so test paths that never invoke it don't trip the scope guard.
    const result = await invoke({
      signal: ctx.signal,
      get c() {
        return ctx.c;
      },
      get call() {
        const { c } = ctx;
        return callerFor(c, AbortSignal.any([c.req.raw.signal, signal])).call;
      },
      location: {
        ...location,
        pathParams: coerced.pathParams,
        searchParams: coerced.searchParams,
      },
    });
    if (isAsyncGenerator(result)) {
      if (callbacks) {
        // The erased loader type cannot say what a generator yields.
        return readInPlace(result as AsyncGenerator<T>, callbacks);
      }
      // Never started, so this ends it without running any of its body.
      await result.return(undefined);
      discard.abort();
      return STREAM;
    }
    if (result instanceof ReadableStream) {
      await result.cancel();
      discard.abort();
      return STREAM;
    }
    return result;
  };

  // Empty middleware path bypasses the dispatcher so existing call sites
  // keep their exact prior behavior.
  if (serverMw.length === 0) {
    return (await runInner()) as T | typeof STREAM;
  }

  const dispatch = await dispatchServer<unknown, 'loader'>({
    middleware: serverMw,
    ctx: serverCtx,
    inner: runInner,
  });

  if (dispatch.kind === 'outcome') {
    throw dispatch.outcome;
  }
  return dispatch.value as T | typeof STREAM;
}

async function readInPlace<T>(
  values: AsyncGenerator<T>,
  callbacks: LoaderRunCallbacks<T>
): Promise<T> {
  callbacks.onStream();
  const first = await values.next();
  if (first.done) {
    throw new Error('Streaming loader closed before emitting any data');
  }
  void (async () => {
    try {
      for await (const value of values) callbacks.onChunk(value);
      callbacks.onEnd();
    } catch (err) {
      callbacks.onError(err instanceof Error ? err : new Error(String(err)));
    }
  })();
  return first.value;
}
