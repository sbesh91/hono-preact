import { h } from 'preact';
import type {
  ComponentChildren,
  ComponentType,
  FunctionComponent,
} from 'preact';
import { useContext, useRef } from 'preact/hooks';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { Context } from 'hono';
import type { RouteHook } from './internal/router.js';
import type { Serialize } from './internal/serialize.js';
import { createCache, type LoaderCache } from './cache.js';
import {
  LoaderDataContext,
  LoaderErrorContext,
  LoaderStreamContext,
  type LoaderData,
} from './internal/contexts.js';
import { Loader as LoaderHost } from './internal/loader.js';
import { ViewRenderer } from './internal/view-renderer.js';
import {
  resolveLoaderMode,
  type AccumulateOptions,
} from './internal/loader-mode.js';
import { isLoaderState } from './loader-state.js';
import type { LoaderState, StreamState } from './loader-state.js';
import type { LoaderUse } from './internal/use-types.js';
import type { Middleware } from './define-middleware.js';
import type { StreamObserver } from './define-stream-observer.js';
import { validateTimeoutMs } from './internal/timeout.js';
import type { ServerCaller } from './server-caller.js';
import { foldStream } from './internal/loader-signal.js';
import { useComputed } from '@preact/signals';
import type { ReadonlySignal } from '@preact/signals';
export type { StreamStatus, LoaderState, StreamState } from './loader-state.js';

/**
 * The marker that selects the STANDALONE shape of `LoaderCtx`. It is the
 * default for `LoaderCtx`'s `TParams`, so a bare `LoaderCtx` (no route generic)
 * is route-independent: it has no `location`. A real params type (supplied by
 * `serverRoute(r).loader`, or written explicitly as `LoaderCtx<RouteParams<r>>`)
 * is never this marker, so it selects the route-bound shape instead. Type-only
 * (`declare const`), so it adds nothing to the runtime bundle, and unexported,
 * so user code can never accidentally name it.
 */
declare const STANDALONE_CTX: unique symbol;
type StandaloneCtxMarker = typeof STANDALONE_CTX;

/** Fields every loader ctx carries, whether standalone or route-bound. */
type LoaderCtxBase = {
  c: Context;
  signal: AbortSignal;
  /**
   * Invoke another loader or action server-side with no HTTP round-trip,
   * reusing the current request scope. Returns a `CallResult` discriminated
   * union; narrow on `ok`.
   */
  call: ServerCaller['call'];
};

/** The `location` field a route-bound ctx adds, with its params typed. */
type LoaderCtxLocation<TParams, TSearch> = {
  location: Omit<RouteHook, 'pathParams' | 'searchParams'> & {
    pathParams: TParams;
    searchParams: TSearch;
  };
};

/**
 * The single loader ctx type. One surface, two shapes selected by its generic:
 *
 * - `LoaderCtx` (no generic) is STANDALONE: the shape a bare `defineLoader(fn)`
 *   loader receives. No `location`, because a standalone loader is
 *   route-independent.
 * - `LoaderCtx<TParams, TSearch>` is ROUTE-BOUND: it adds a typed `location`
 *   (path/search params). `serverRoute(r).loader(fn)` supplies this generic
 *   automatically from the route pattern (and any param/search schema); write
 *   it explicitly as `LoaderCtx<RouteParams<'/r/:id'>>` only when annotating a
 *   callback TypeScript cannot contextually type (e.g. inside `liveStream`).
 *
 * The standalone-vs-route choice falls out of which constructor you call, so a
 * loader author names just `LoaderCtx`; the generic is inferred for them.
 */
export type LoaderCtx<
  TParams = StandaloneCtxMarker,
  TSearch = Record<string, string>,
> = LoaderCtxBase &
  ([TParams] extends [StandaloneCtxMarker]
    ? {}
    : LoaderCtxLocation<TParams, TSearch>);

/**
 * The type of a loader function as authored. Reach for it when the function is
 * written out of line (a named `const`, a helper two loaders share); a function
 * written inline in the constructor call needs no annotation, since the
 * constructor contextually types its ctx.
 *
 * Its generics mirror `LoaderRef`'s and `LoaderCtx`'s, so a `LoaderFn<T, Live>`
 * is exactly what `defineLoader` takes to return a `LoaderRef<T, Live>`:
 *
 * - `LoaderFn<T>` is the STANDALONE single-value form, `(ctx) => Promise<T>`
 *   over a ctx with no `location`: what a bare `defineLoader(fn)` accepts.
 * - `LoaderFn<T, true>` is the STANDALONE streaming form,
 *   `(ctx) => AsyncGenerator<T, void, unknown>`.
 * - `LoaderFn<T, Live, TParams, TSearch>` is the ROUTE-BOUND form: the ctx
 *   gains the typed `location` that `serverRoute(r).loader(fn)` supplies. Spell
 *   the params out (`LoaderFn<Movie, false, RouteParams<'/movies/:id'>>`) only
 *   when the out-of-line function reads `ctx.location`; a standalone-typed
 *   function requires less of its ctx, so `route.loader` accepts one too.
 *
 * A single call signature per form is what makes this composable: a union of
 * signatures (see `Loader` below) resolves against neither constructor
 * overload, since each overload discriminates on the return type.
 */
export type LoaderFn<
  T,
  Live extends boolean = false,
  TParams = StandaloneCtxMarker,
  TSearch = Record<string, string>,
> = Live extends true
  ? (ctx: LoaderCtx<TParams, TSearch>) => AsyncGenerator<T, void, unknown>
  : (ctx: LoaderCtx<TParams, TSearch>) => Promise<T>;

/**
 * Any loader function the framework holds or dispatches: the union `LoaderRef`
 * stores in `fn` and the constructors' implementation signatures accept. It is
 * NOT the type to annotate an authored loader with; that is `LoaderFn`, which
 * this derives its two authored members from.
 *
 * `TParams` defaults to the ROUTE-BOUND `Record<string, string>` because the
 * route-bound function type is the supertype here: its ctx carries `location`,
 * so a standalone function (whose ctx requires less) is assignable to it, and
 * this one type therefore accepts both bindings.
 *
 * The `ReadableStream` arm is the raw stream return the loaders handler pipes to
 * SSE. That is a runtime form only, unreachable through the constructors'
 * public overloads, which is why `LoaderFn` does not offer it.
 */
export type Loader<
  T,
  TParams = Record<string, string>,
  TSearch = Record<string, string>,
> =
  | LoaderFn<T, boolean, TParams, TSearch>
  | ((ctx: LoaderCtx<TParams, TSearch>) => Promise<ReadableStream<T>>);

// The accumulating (streaming) `.View` form: streaming loaders only. The render fn
// receives the discriminated union as its first argument and the caller's own
// props as its second: `StreamState<Acc>` (pattern-match on `status`), with the
// folded accumulator riding the data-carrying arms. The chunk handed to
// `reduce` is the JSON-round-tripped wire shape (`Serialize<T>`). The explicit
// reload callback is read via `useReload()`, not handed in.
type AccumulatingView<T> = <Acc, P extends Record<string, unknown> = {}>(
  render: (state: StreamState<Acc>, props: P) => ComponentChildren,
  opts: {
    initial: Acc;
    reduce: (acc: Acc, chunk: Serialize<T>) => Acc;
    errorFallback?:
      | ComponentChildren
      | ((err: Error, reset: () => void) => ComponentChildren);
  }
) => FunctionComponent<P>;

// The single-value `.View` form: non-streaming loaders. The render fn receives
// the discriminated union as its first argument and the caller's own props as
// its second: `LoaderState<Serialize<T>>` (pattern-match on `status`), with the
// loader value (the JSON round-trip the client receives) riding the
// data-carrying arms. The explicit reload callback is read via `useReload()`,
// not handed in.
type SingleValueView<T> = <P extends Record<string, unknown> = {}>(
  render: (state: LoaderState<Serialize<T>>, props: P) => ComponentChildren,
  opts?: {
    errorFallback?:
      | ComponentChildren
      | ((err: Error, reset: () => void) => ComponentChildren);
  }
) => FunctionComponent<P>;

declare const LOADER_DATA: unique symbol;

/**
 * A reference to a defined loader. `Live` (the streaming discriminant, fixed by
 * the fn return type: `AsyncGenerator` -> `true`, `Promise` -> `false`) selects
 * the consumption surface at the type level:
 *
 * - `LoaderRef<T, true>` (a streaming loader) exposes the accumulating
 *   `View(render, { initial, reduce })` form and the adaptive
 *   `useData(initial, reduce)` read; `Boundary` runs in collect-mode (children
 *   fold the stream via `useData(initial, reduce)`). The single-value
 *   `View(render)` and argument-free `useData()` are `never` (a streaming loader
 *   has no single value).
 * - `LoaderRef<T, false>` exposes the single-value `View(render)` form, the
 *   argument-free `useData()`, and `Boundary`.
 *
 * Using the wrong form is therefore a compile error rather than a runtime throw.
 * `Live` defaults to `false` (the common, non-streaming case) so a bare
 * `LoaderRef<T>` has a callable single-value `.View`. Code that must accept
 * either form (internals, `AnyLoaderRef`) parameterizes it as
 * `LoaderRef<T, boolean>`, whose `View` is the union of both shapes (not
 * directly callable; such code never calls `.View`, it only holds/forwards the ref).
 */
export interface LoaderRef<T, Live extends boolean = false> {
  /** Carries `T` for inference (`InferLoaderData`); never present at runtime. */
  readonly [LOADER_DATA]?: T;
  /**
   * Read the loader's data as a reactive signal, adaptive on `Live`:
   *
   * - Single-value loader: `useData()` returns a
   *   `ReadonlySignal<LoaderState<Serialize<T>>>` (pattern-match
   *   `.value.status`).
   * - Live (streaming) loader: `useData(initial, reduce)` folds every chunk
   *   through `reduce` (the SAME reducer shape the accumulating
   *   `.View(render, { initial, reduce })` form takes) and returns a
   *   `ReadonlySignal<StreamState<Acc>>`, `Acc` inferred from `initial` /
   *   `reduce`. Multiple `useData` calls under one host fold the SAME
   *   underlying stream independently.
   *
   * Either form: read `.value` in render; a binding updates without the
   * loader host re-rendering.
   *
   * HOSTS: the single-value form reads any non-accumulating host (`.Boundary`,
   * or a `.View(render)` render function). The live form needs `.Boundary`
   * specifically -- it folds the retained chunk log, which only that host
   * keeps. A `.View(render, { initial, reduce })` host hands its render
   * function the folded state directly and retains no log.
   *
   * REDUCERS MUST NOT CLOSE OVER CHANGING STATE. The live arm memoizes the
   * FIRST render's `reduce` and `initial`; a fresh inline arrow passed on a
   * later render is discarded. So a reducer that captures a prop --
   * `(acc, tick) => acc + tick.qty * rate` -- keeps folding with the `rate` it
   * captured at mount, and every chunk arriving after `rate` changes is folded
   * at the stale value. Nothing throws; the number is just wrong, until the
   * component unmounts.
   *
   * Keep the reducer a pure function of `(acc, chunk)`. If a fold genuinely
   * depends on changing state, fold the raw chunks into an accumulator that
   * does not, and apply the state where you RENDER the result instead:
   *
   * ```tsx
   * const qty = ticker.useData(0, (acc, tick) => acc + tick.qty); // pure
   * return <p>{qty.value.data * rate}</p>;                        // state here
   * ```
   *
   * The pin is deliberate. Honouring a changed reducer means refolding the
   * whole retained log, and because an inline arrow is a fresh reference on
   * every render that refold would run on every render: measured at 5,000
   * chunks it is 12,502,500 reducer calls against 5,000, i.e. the O(n^2) the
   * collect-mode log was restructured to remove. Applying the new reducer only
   * to later chunks is cheap but yields a value that is part old-behaviour and
   * part new, which is harder to reason about than consistent staleness.
   */
  useData: Live extends true
    ? <Acc>(
        initial: Acc,
        reduce: (acc: Acc, chunk: Serialize<T>) => Acc
      ) => ReadonlySignal<StreamState<Acc>>
    : () => ReadonlySignal<LoaderState<Serialize<T>>>;
  useError(): Error | null;
  invalidate(): void;
  /**
   * The lower-level state-based host: it renders its children eagerly and
   * provides the loader's reactive state on context, which children read via
   * `useData()`. On a single-value loader, children call `useData()`
   * (pattern-match `.value.status`). On a streaming loader, the boundary runs in
   * collect-mode and children call `useData(initial, reduce)` to fold the stream
   * (each consumer folds independently off the one shared subscription). The
   * accumulating `.View(render, { initial, reduce })` form remains available as
   * the render-prop alternative.
   */
  Boundary: Live extends true
    ? ComponentType<{
        errorFallback?:
          | ComponentChildren
          | ((err: Error, reset: () => void) => ComponentChildren);
        children: ComponentChildren;
      }>
    : ComponentType<{
        errorFallback?:
          | ComponentChildren
          | ((err: Error, reset: () => void) => ComponentChildren);
        accumulate?: AccumulateOptions;
        children: ComponentChildren;
      }>;
  /**
   * Consume the loader through the framework's `.View` convention. The form is
   * fixed by the fn return type: a streaming loader (AsyncGenerator fn) exposes
   * only the accumulating `View(render, { initial, reduce })` form; a
   * single-value loader (Promise fn) exposes only the single-value `View(render)`
   * form. The other form is a compile error.
   */
  View: Live extends true ? AccumulatingView<T> : SingleValueView<T>;
}

/**
 * Every field the object behind a `LoaderRef` really has. Not exported from
 * `index.ts`: framework code gets one from a public ref with
 * `toInternalLoaderRef`.
 */
export interface InternalLoaderRef<
  T,
  Live extends boolean = false,
> extends LoaderRef<T, Live> {
  readonly __id: symbol;
  readonly __moduleKey?: string;
  readonly __loaderName?: string;
  /** The route pattern this loader is bound to (e.g. `/movies/:id`), set by
   * `serverRoute(r).loader(fn)`. `undefined` for route-independent loaders
   * created with bare `defineLoader(fn)`. Consumed by the server dispatcher
   * to select the route-matched loader set. */
  readonly __routeId?: string;
  /** Whether this loader is bound to a route (created via `serverRoute().loader`).
   * Derived from `__routeId` on the server ref; threaded explicitly onto the
   * client stub by the Vite plugin (which has no route string to set
   * `__routeId`). `LoaderHost` reads it to refuse a route-bound loader consumed
   * with no resolvable location on either side. */
  readonly __routeBound: boolean;
  readonly fn: Loader<T>;
  readonly cache: LoaderCache<T>;
  readonly cacheKeyParams: string[] | '*';
  /** Search-params schema, as authored on `serverRoute(r).loader(fn, { searchSchema })`. */
  readonly searchSchema?: StandardSchemaV1;
  /** Path-params schema, as authored on `serverRoute(r).loader(fn, { paramsSchema })`. */
  readonly paramsSchema?: StandardSchemaV1;
  /** True when this loader opts out of SSR (client-only subscription). Set via
   * `{ live: true }` in opts; runtime flag only (the streaming discriminant
   * `Live` is driven by the fn return type). */
  readonly live: boolean;
  /**
   * Raw value as authored on `defineLoader({ timeoutMs })`. `undefined`
   * means "use the handler's configured default"; `false` means "no
   * timeout, only the request signal aborts".
   */
  readonly timeoutMs?: number | false;
  /**
   * Per-loader middleware and (for streaming loaders) stream observers,
   * exactly as authored on `defineLoader({ use })`. The handler-side
   * dispatcher calls `partitionUse(ref.use)` to split middleware from
   * observers; both partitions flow through the SSR/RPC streaming pump.
   * Typed as the union the partitioner accepts so the contract is
   * advertised at the consumer rather than hidden behind `unknown`.
   */
  readonly use: ReadonlyArray<Middleware | StreamObserver<unknown, never>>;
}

export function isInternalLoaderRef<T, Live extends boolean>(
  value: LoaderRef<T, Live>
): value is InternalLoaderRef<T, Live>;
export function isInternalLoaderRef(
  value: unknown
): value is InternalLoaderRef<unknown, boolean>;
export function isInternalLoaderRef(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'fn' in value &&
    '__id' in value
  );
}

/** The framework's view of a public ref. Call it once, where the ref enters. */
export function toInternalLoaderRef<T, Live extends boolean>(
  ref: LoaderRef<T, Live>
): InternalLoaderRef<T, Live> {
  if (!isInternalLoaderRef(ref)) {
    throw new Error(
      'hono-preact: expected a loader created by defineLoader() or ' +
        'serverRoute().loader(), but got a value that is not a loader.'
    );
  }
  return ref;
}

/**
 * A loader reference with its data type erased: for APIs that operate ON a
 * loader (invalidate, prefetch) without reading its data shape.
 *
 * Uses `LoaderRef<any>`, not `LoaderRef<unknown>`, deliberately. `LoaderRef<T>`
 * is invariant in `T` (it surfaces `T` through `useData(): ReadonlySignal<LoaderState<Serialize<T>>>`),
 * so a concrete `LoaderRef<Movie>` is NOT assignable to `LoaderRef<unknown>`. The
 * `any` argument erases the data type so any loader is accepted; these call
 * sites never inspect the data with a meaningful type. `boolean` (not the default
 * `false`) erases liveness so a streaming `LoaderRef<T, true>` is also accepted.
 */
export type AnyLoaderRef = LoaderRef<any, boolean>;

/** The two schema options a route-bound loader may carry. */
export type LoaderSchemaOptions = {
  paramsSchema?: StandardSchemaV1;
  searchSchema?: StandardSchemaV1;
};

/**
 * The pathParams type a loader's ctx sees, given its opts `O`: the
 * `paramsSchema` output if present, else `Fallback` (the bare-form default or
 * the route form's `RouteParams<RouteId>`).
 */
export type ParamsFromOptions<
  O,
  Fallback = Record<string, string>,
> = O extends {
  paramsSchema: infer P extends StandardSchemaV1;
}
  ? StandardSchemaV1.InferOutput<P>
  : Fallback;

/** The searchParams type a loader's ctx sees, given its opts `O`. */
export type SearchFromOptions<O> = O extends {
  searchSchema: infer S extends StandardSchemaV1;
}
  ? StandardSchemaV1.InferOutput<S>
  : Record<string, string>;

/**
 * The options a loader author can set. `cache` is an opt-in for sharing a cache
 * instance across multiple loaders; when omitted, the loader gets its own.
 * Route-specific fields (`paramsSchema`, `searchSchema`, `cacheKeyParams`) are
 * present here but absent from `StandaloneOpts` (which is derived via `Omit`).
 */
export type DefineLoaderOptions<T> = {
  /**
   * Marks this loader as a client-only subscription that never runs on SSR
   * (the `{ live }` flag controls runtime SSR skip behavior; the streaming
   * type discriminant is driven by the fn return type instead). Usually
   * composed via `liveStream`; pass `true` when the generator is an unbounded
   * subscription that must not hang `renderToStringAsync`.
   */
  live?: boolean;
  cache?: LoaderCache<T>;
  /**
   * Per-loader timeout in milliseconds. When omitted, the handler applies
   * its configured default (30s). Pass `false` to disable the timeout for
   * this loader (rely solely on the request signal). Streaming loaders
   * (AsyncGenerator fn, live or not) default to `false` (no 30s cap, since a
   * stream legitimately runs long) unless this is set explicitly. The
   * deadline is enforced on the loader RPC path (client navigation) only; the
   * initial SSR render applies no `timeoutMs`.
   */
  timeoutMs?: number | false;
  /**
   * Per-loader middleware and (for streaming loaders) stream observers.
   */
  use?: LoaderUse<T, boolean>;
  cacheKeyParams?: string[] | '*';
  /**
   * Standard Schema validating + coercing `ctx.location.searchParams`. NOTE:
   * distinct from `cacheKeyParams` above (that is the cache-key dependency
   * list). On failure the loader RPC responds 400 and the error boundary
   * catches it.
   */
  searchSchema?: StandardSchemaV1;
  /**
   * Standard Schema validating + coercing `ctx.location.pathParams`. On failure
   * the loader RPC responds 404. Non-live loaders only.
   */
  paramsSchema?: StandardSchemaV1;
};

/**
 * `DefineLoaderOptions` plus the fields the framework sets: the Vite plugin
 * injects them into `defineLoader(...)` and `route.loader(...)` calls after
 * typechecking, and `_defineRouteLoader` adds the route.
 */
export type InternalLoaderOptions<T> = DefineLoaderOptions<T> & {
  /** Set by the module-key Vite plugin. */
  __moduleKey?: string;
  __loaderName?: string;
  /** Set by `_defineRouteLoader`. */
  __routeId?: string;
  /** Set by the Vite plugin's client loader stub to mark a route-bound loader
   * when no `__routeId` string is available client-side. */
  __routeBound?: boolean;
};

/**
 * Opts shape for a bare `defineLoader(fn, opts?)` call: `DefineLoaderOptions`
 * minus the route-only fields. Derived so there is a single source of truth.
 * Internal only; caller code relies on inference rather than naming this type.
 */
type StandaloneOpts<T> = Omit<
  DefineLoaderOptions<T>,
  'paramsSchema' | 'searchSchema' | 'cacheKeyParams'
>;

// Stash a shared cache map on globalThis so duplicate copies of
// @hono-preact/iso (workspace hoisting quirks) still see the same map.
// The module-key plugin threads `{ __moduleKey }` into every `defineLoader`
// call at EVERY importer of a `.server.*` module, so without this dedup each
// importer would get its own private LoaderCache and `ref.invalidate()`
// would only clear the calling importer's copy. That breaks cross-route
// invalidation (movie.tsx invalidating `moviesListLoader` no longer flushes
// the list page's cache).
//
// NOTE on process-global identity, and why it is safe. `Symbol.for(...)` keys
// this map in the process-wide Symbol registry, so the REGISTRY is shared
// across every consumer of @hono-preact/iso in the same V8 isolate, including a
// long-lived Node process serving multiple tenants from one realm. What the
// registry holds is the cache INSTANCE per loader id, never a cached value: the
// instance is a set of closures over its own key, and on the server it reads
// and writes cached values through the per-request AsyncLocalStorage store (see
// `createCache` in cache.ts). So two concurrent requests, hence two tenants,
// each get their own per-request store and never observe each other's cached
// data even though they hold the same cache instance. The shared identity is
// intentional: in the browser it is what lets sibling routes (and duplicate
// hoisted copies of iso) share one cache, so a cross-route `ref.invalidate()`
// is seen everywhere; on the server the per-request ALS store supplies the
// isolation. There is no cross-tenant data leak here, so the registry stays a
// process-global by design rather than being threaded per request.
const SHARED_CACHES_KEY = Symbol.for('@hono-preact/iso/loaderCaches');

type SharedCacheMap = Map<symbol, LoaderCache<unknown>>;

function getSharedCaches(): SharedCacheMap {
  const g = globalThis as unknown as Record<symbol, SharedCacheMap>;
  let map = g[SHARED_CACHES_KEY];
  if (!map) {
    map = new Map();
    g[SHARED_CACHES_KEY] = map;
  }
  return map;
}

/**
 * The cold arm for the `null` routing signal below. Module-level so the
 * projection returns a STABLE reference: a `computed` recompute that lands here
 * hands back the same object, and a memoized consumer sees no change.
 */
const COLD_LOADING: LoaderState<unknown> = { status: 'loading' };

/**
 * Project `LoaderDataContext`'s value down to the single-value `LoaderState`
 * half, for `useData()`'s no-arg arm.
 *
 * `null` is unreachable defense: it is the cold-error routing signal, and
 * `loader.tsx` renders the `errorFallback` instead of the children, so no
 * mounted consumer sees it.
 *
 * A `StreamState` is NOT unreachable, and is a real user mistake rather than an
 * internal one. One host produces it: a NON-streaming loader consumed with
 * `accumulate` (`{ kind: 'fold' }` per `internal/loader-mode.ts`, a supported
 * host pinned by `loader-accumulate.test.tsx`). That host folds chunks into an
 * accumulator of the CALLER's type, while `useData()` on a non-streaming ref is
 * typed `ReadonlySignal<LoaderState<Serialize<T>>>` -- `Acc` is unrelated to
 * `Serialize<T>` and `StreamState` is not `LoaderState`, so there is no honest
 * value to return. Returning a fabricated `{ status: 'loading' }` (what this
 * did before) leaves the consumer on a skeleton that never resolves, with
 * nothing in the console to explain it.
 *
 * So: throw, and name the fix. An accumulating host's state is read through
 * `.View(render, { initial, reduce })`, which receives it directly.
 */
function toSingleValueState(s: LoaderData): LoaderState<unknown> {
  if (s === null) return COLD_LOADING;
  if (isLoaderState(s)) return s;
  // The throw is unconditional, the explanation is not (#338): a production
  // client build gets the locator alone. Read `import.meta.env` INSIDE the
  // function and inline, never via a helper taking the message as an argument,
  // or the long string stays referenced and never tree-shakes.
  throw new Error(
    typeof import.meta.env === 'undefined' ||
      import.meta.env.SSR ||
      import.meta.env.DEV
      ? 'loader.useData() was called under an accumulating host. A host given ' +
          '`accumulate` folds chunks into your own accumulator, which `useData()` ' +
          'cannot type or return. Read that state with ' +
          '`loader.View(render, { initial, reduce })`, whose render function ' +
          'receives it directly.'
      : 'loader.useData() was called under an accumulating host.'
  );
}

/**
 * Symbol that `liveStream` stamps onto the generator function it returns.
 * `makeLoaderRef` reads it via `isLiveStreamFn` (no cast; plain `in` check)
 * to auto-set `live: true` without requiring callers to pass the flag.
 * Exported so `server-route.ts` can import it for tagging without a cast.
 */
export const LIVE_STREAM_MARKER = Symbol('hono-preact/liveStream');

/** Returns true when fn was produced by `liveStream` (carries the marker). */
function isLiveStreamFn(fn: object): boolean {
  return LIVE_STREAM_MARKER in fn;
}

// Detect whether a fn is an async generator function at runtime so we can
// guard `.View`/`.Boundary`/`.useData()` without coupling the guard to the
// `live` SSR flag (which is a separate concept after the redesign). The
// prototype check is the standard V8/SpiderMonkey/JavaScriptCore idiom; it does
// not rely on `.name`, which can be minified away.
const ASYNC_GENERATOR_FN_PROTO = Object.getPrototypeOf(async function* () {});

function isAsyncGeneratorFn(fn: unknown): boolean {
  return (
    typeof fn === 'function' &&
    Object.getPrototypeOf(fn) === ASYNC_GENERATOR_FN_PROTO
  );
}

// Overload ordering is load-bearing: the streaming (AsyncGenerator) overload is
// listed FIRST, so a loosely-typed fn (any / union return type) resolves to the
// streaming ref. Well-typed fns (clear Promise or AsyncGenerator return) resolve
// correctly to the matching discriminant.
//
// `{ live }` is a RUNTIME SSR flag only (skip on server when true). The type
// discriminant is driven solely by the fn return type: AsyncGenerator fn ->
// LoaderRef<T, true> (accumulating .View only); Promise fn -> LoaderRef<T, false>
// (single-value .View + Boundary + useData).

// `defineLoader` infers the STANDALONE ctx: a bare `LoaderCtx` (no route
// generic), which has no `location`. A standalone loader is route-independent;
// reach for `serverRoute(r).loader` when path/search params are needed.

/** Streaming / accumulating loader: fn returns an AsyncGenerator. */
export function defineLoader<T>(
  fn: (ctx: LoaderCtx) => AsyncGenerator<T, void, unknown>,
  opts?: StandaloneOpts<T>
): LoaderRef<T, true>;
/** Single-value loader: fn returns a Promise. */
export function defineLoader<T>(
  fn: (ctx: LoaderCtx) => Promise<T>,
  opts?: StandaloneOpts<T>
): LoaderRef<T, false>;
export function defineLoader(
  fn: Loader<unknown>,
  opts?: InternalLoaderOptions<unknown>
): LoaderRef<unknown, boolean> {
  return makeLoaderRef(fn, opts);
}

/**
 * Internal route-binding helper used by `serverRoute(r).loader(fn, opts)`.
 * Passes `__routeId` in opts so the ref knows which route it is bound to.
 * NOT exported from `index.ts`; import directly from `define-loader.js` in
 * server-route.ts and tests only.
 *
 * Overload ordering mirrors `defineLoader`: streaming (AsyncGenerator) first so
 * loosely-typed fns resolve to the streaming ref. The third overload accepts the
 * `Loader<unknown>` union used internally by `serverRoute`'s dispatch shim.
 */
/** Streaming route-bound loader: fn returns an AsyncGenerator. The ctx is the
 * route-bound `LoaderCtx<Record<string, string>>` (has `location`); the precise
 * param types are supplied by `serverRoute(r).loader`'s public overloads. */
export function _defineRouteLoader<T>(
  routeId: string,
  fn: (
    ctx: LoaderCtx<Record<string, string>>
  ) => AsyncGenerator<T, void, unknown>,
  opts?: InternalLoaderOptions<T>
): InternalLoaderRef<T, true>;
/** Single-value route-bound loader: fn returns a Promise. */
export function _defineRouteLoader<T>(
  routeId: string,
  fn: (ctx: LoaderCtx<Record<string, string>>) => Promise<T>,
  opts?: InternalLoaderOptions<T>
): InternalLoaderRef<T, false>;
/** Internal shim: accepts the `Loader<unknown>` union forwarded by `serverRoute`. */
export function _defineRouteLoader(
  routeId: string,
  fn: Loader<unknown>,
  opts?: InternalLoaderOptions<unknown>
): InternalLoaderRef<unknown, boolean>;
export function _defineRouteLoader(
  routeId: string,
  fn: Loader<unknown>,
  opts?: InternalLoaderOptions<unknown>
): InternalLoaderRef<unknown, boolean> {
  return makeLoaderRef(fn, { ...opts, __routeId: routeId });
}

/**
 * Internal constructor for the Vite plugin's client loader stub. Unlike public
 * `defineLoader` (which infers the STANDALONE ctx, no `location`), the fn here
 * receives the route-bound ctx, so the stub reads `ctx.location` to forward it
 * to the loader RPC with NO cast. NOT exported from `index.ts`; imported
 * directly by `internal/loader-stub.ts`.
 */
export function _defineLoaderStub<T>(
  fn: (ctx: LoaderCtx<Record<string, string>>) => Promise<T>,
  opts?: InternalLoaderOptions<T>
): InternalLoaderRef<T, false>;
export function _defineLoaderStub(
  fn: Loader<unknown>,
  opts?: InternalLoaderOptions<unknown>
): InternalLoaderRef<unknown, boolean> {
  return makeLoaderRef(fn, opts);
}

/**
 * Builds every loader ref. Overloads mirror `defineLoader`, over the options
 * the framework may set; the third takes the `Loader<unknown>` union the
 * constructors above forward. Tests use it to build a keyed or route-bound
 * loader by hand.
 */
export function makeLoaderRef<T>(
  fn: (ctx: LoaderCtx) => AsyncGenerator<T, void, unknown>,
  opts?: InternalLoaderOptions<T>
): InternalLoaderRef<T, true>;
export function makeLoaderRef<T>(
  fn: (ctx: LoaderCtx) => Promise<T>,
  opts?: InternalLoaderOptions<T>
): InternalLoaderRef<T, false>;
export function makeLoaderRef(
  fn: Loader<unknown>,
  opts?: InternalLoaderOptions<unknown>
): InternalLoaderRef<unknown, boolean>;
export function makeLoaderRef(
  fn: Loader<unknown>,
  opts?: InternalLoaderOptions<unknown>
): InternalLoaderRef<unknown, boolean> {
  // liveStream-tagged fns are inherently unbounded; always live regardless of
  // opts. Honouring an explicit { live: false } on a liveStream fn would
  // SSR-pump a never-completing generator, so the marker wins unconditionally.
  // `live` has exactly ONE runtime job: tell the SSR runner to SKIP this
  // generator (an unbounded subscription must not run during renderToStringAsync
  // / the streaming document drain). It does NOT drive the SSR state projection
  // (that is keyed on the consumption form in `loader.tsx`) nor the timeout
  // default (keyed on `isStreaming` below).
  const live = isLiveStreamFn(fn) ? true : (opts?.live ?? false);
  // Runtime streaming discriminant: fn is an async generator function.
  // Used for .View / .Boundary / useData() guards and the timeout default,
  // independent of the `live` SSR-skip flag.
  const isStreaming = isAsyncGeneratorFn(fn);

  validateTimeoutMs(opts?.timeoutMs, 'defineLoader');
  const idKey = opts?.__moduleKey
    ? opts.__loaderName
      ? `${opts.__moduleKey}::${opts.__loaderName}`
      : opts.__moduleKey
    : null;

  const __id = idKey
    ? Symbol.for(`@hono-preact/loader:${idKey}`)
    : Symbol(`@hono-preact/loader:<unkeyed>`);

  let cache = opts?.cache;
  if (!cache) {
    if (opts?.__moduleKey) {
      // Keyed loaders: dedupe the auto-attached cache by __id so every
      // importer of the same .server module shares one LoaderCache.
      const shared = getSharedCaches();
      const existing = shared.get(__id) as LoaderCache<unknown> | undefined;
      if (existing) {
        cache = existing;
      } else {
        cache = createCache<unknown>();
        shared.set(__id, cache as LoaderCache<unknown>);
      }
    } else {
      // Unkeyed loaders only happen when consumers call defineLoader(fn)
      // directly without the plugin transform (i.e. in tests). Each call
      // gets a fresh cache.
      cache = createCache<unknown>();
    }
  }

  // Shared body for `useData` (single-value arm). A plain local fn rather than
  // a `this` call keeps the object literal's method typing simple and avoids
  // an `as any` on `this`. `useDataDispatch` below only ever calls this when
  // `!isStreaming`, so no `isStreaming` guard is needed here.
  function readDataSignal(): ReadonlySignal<LoaderState<unknown>> {
    const source = useContext(LoaderDataContext);
    if (!source) {
      throw new Error(
        'loader.useData() must be called inside a `loader.View` render function or a `<Loader>`.'
      );
    }
    // The context's signal carries the WHOLE consumption union, and
    // `ReadonlySignal<A | B>` is not assignable to `ReadonlySignal<A>`, so the
    // narrowing has to happen INSIDE a derived signal rather than at the read.
    // `source` is a single stable signal (see `LoaderDataProvider`);
    // `useComputed` memoizes the derived reactive for this component instance
    // so a binding does not resubscribe each render.
    return useComputed(() => toSingleValueState(source.value));
  }

  // Shared body for `useData` (live arm). Reads the collect-mode host's
  // `LoaderStreamContext` (the retained chunk log plus status/error) and folds
  // it through the caller's `reduce`, memoized once per call site so the fold
  // stays incremental (O(n) over the stream) and a late mount still consumes
  // the whole retained log (`foldStream` in `loader-signal.ts` owns the fold).
  //
  // The memo PINS the first render's `reduce`/`initial`, so a reducer that
  // closes over changing state silently keeps folding with the captured value.
  // That is a known trade, decided rather than overlooked: the two
  // alternatives were measured and both are worse. Refolding the log to honour
  // a new reducer runs on EVERY render (an inline arrow is a fresh reference
  // each time) -- 12,502,500 reducer calls against 5,000 at a 5,000-chunk
  // stream, the exact O(n^2) collect-mode was restructured to remove. Applying
  // the new reducer to later chunks only stays linear but mixes old and new
  // behaviour in one accumulator. The contract is documented on `useData`'s
  // JSDoc and in `live-loaders.mdx`: keep the reducer pure in (acc, chunk).
  function readLiveDataSignal<Acc>(
    initial: Acc,
    reduce: (acc: Acc, chunk: unknown) => Acc
  ): ReadonlySignal<StreamState<Acc>> {
    const ctx = useContext(LoaderStreamContext);
    if (!ctx) {
      throw new Error(
        typeof import.meta.env === 'undefined' ||
          import.meta.env.SSR ||
          import.meta.env.DEV
          ? 'live loader.useData(initial, reduce) must be called inside a ' +
              '`loader.Boundary` host. A `.View(render, { initial, reduce })` host ' +
              'folds the stream into ONE accumulator and retains no chunk log, so ' +
              'it cannot serve a second, independent fold; its render function ' +
              'already receives the folded state.'
          : 'live loader.useData(initial, reduce) must be called inside a `loader.Boundary` host.'
      );
    }
    const resultRef = useRef<ReadonlySignal<StreamState<Acc>> | null>(null);
    if (resultRef.current === null) {
      resultRef.current = foldStream(ctx, initial, reduce);
    }
    return resultRef.current;
  }

  // `useData`'s public type is adaptive on `Live` (never a union at any one
  // call site: single-value loaders get the no-arg form, live loaders get
  // `(initial, reduce)`). ONE runtime implementation has to serve both static
  // shapes, so it is declared here with real overload signatures (matching
  // `defineLoader`'s own overload style) and referenced below, rather than
  // written inline as an object-literal method: an inline method's inferred
  // return type would be the UNION of both branches' return types, which is
  // not assignable back to either narrow field type.
  function useDataDispatch(): ReadonlySignal<LoaderState<unknown>>;
  function useDataDispatch<Acc>(
    initial: Acc,
    reduce: (acc: Acc, chunk: unknown) => Acc
  ): ReadonlySignal<StreamState<Acc>>;
  function useDataDispatch(
    initial?: unknown,
    reduce?: (acc: unknown, chunk: unknown) => unknown
  ):
    | ReadonlySignal<LoaderState<unknown>>
    | ReadonlySignal<StreamState<unknown>> {
    if (isStreaming) {
      if (typeof reduce !== 'function') {
        throw new Error(
          'This is a streaming loader: useData(initial, reduce) requires a reduce function; call `loader.useData(initial, reduce)`.'
        );
      }
      return readLiveDataSignal(initial, reduce);
    }
    return readDataSignal();
  }

  const ref: InternalLoaderRef<unknown> = {
    __id,
    __moduleKey: opts?.__moduleKey,
    __loaderName: opts?.__loaderName,
    __routeId: opts?.__routeId,
    fn,
    cache: cache!,
    cacheKeyParams: opts?.cacheKeyParams ?? [],
    searchSchema: opts?.searchSchema,
    paramsSchema: opts?.paramsSchema,
    live,
    // Route-bound iff created via `serverRoute().loader` (which threads a
    // `__routeId`) or explicitly flagged by the client stub the Vite plugin
    // emits. Read by `LoaderHost` to refuse a route-bound loader consumed with
    // no resolvable location, on BOTH the server and the client.
    __routeBound: opts?.__routeBound ?? opts?.__routeId !== undefined,
    // Streaming loaders (bounded OR unbounded) legitimately run longer than the
    // single-shot default; the handler's 30s cap would abort a long stream
    // mid-flight. Keyed on `isStreaming`, NOT `live`, so a finite (non-live)
    // streaming loader is exempt too. Single-value loaders keep the default.
    timeoutMs: opts?.timeoutMs ?? (isStreaming ? false : undefined),
    // LoaderUse<T, boolean> structurally collapses to the same shape the
    // partitioner accepts; the cast hides only the generic narrowing on
    // StreamObserver's TChunk/TResult which is invariant. Identity-preserving.
    use: (opts?.use ?? []) as ReadonlyArray<
      Middleware | StreamObserver<unknown, never>
    >,
    useData: useDataDispatch,
    useError() {
      return useContext(LoaderErrorContext);
    },
    invalidate() {
      cache!.invalidate();
    },
    // `Boundary` and `View` close over `ref`. The captures are by reference
    // and only deref at call time (component render), so the cycle is safe;
    // both are fully initialized before any consumer can invoke them.
    Boundary: (props) => {
      // The ONE place a host's mode is decided. `resolveLoaderMode` owns the
      // three-way (and the order it tests in, which is load-bearing): with
      // `accumulate` this is the fold-mode path `View` delegates here (it always
      // passes the reducer) AND the non-streaming accumulating host, which is
      // supported; without it, a streaming loader collects (the host provides
      // the raw chunk-log context and children fold it via `useData(initial,
      // reduce)`) and a single-value loader provides its `LoaderState`.
      return h(LoaderHost<unknown>, {
        loader: ref,
        errorFallback: props.errorFallback,
        mode: resolveLoaderMode(props.accumulate, isStreaming),
        children: props.children,
      });
    },
    // `render: (state: any, props: any)` keeps the call shape while satisfying
    // both public overloads; `any` survives only on `reduce` (the unavoidable
    // variance seam between the two opts shapes). The public contract is the
    // two `View` overloads above; this implementation signature is internal.
    View: (
      render: (state: any, props: any) => ComponentChildren,
      viewOpts?: {
        initial?: unknown;
        reduce?: (acc: any, chunk: any) => any;
        errorFallback?:
          | ComponentChildren
          | ((err: Error, reset: () => void) => ComponentChildren);
      }
    ) => {
      // The accumulating (streaming) form is selected by `initial` + `reduce`.
      // A streaming loader has no single value, so it must use the accumulating
      // form; conversely the accumulating form is hydration-safe only for
      // streaming loaders.
      const accumulate =
        viewOpts &&
        typeof viewOpts.reduce === 'function' &&
        'initial' in viewOpts
          ? { initial: viewOpts.initial, reduce: viewOpts.reduce }
          : undefined;
      if (isStreaming && !accumulate) {
        // Defense-in-depth for JS callers; `LoaderRef<T, true>.View` is the
        // accumulating form only, so this is already a type error in TS.
        throw new Error(
          'This is a streaming loader: consume it via `loader.View(render, { initial, reduce })`.'
        );
      }
      // `accumulate` is built ONCE per `View(...)` call, not per render, so its
      // `initial`/`reduce` identities are fixed for the life of the returned
      // component. That is what lets the runner's `useStableLoaderMode` hold the
      // resolved fold mode stable across renders.
      const Wrapped: FunctionComponent<any> = (props) =>
        h(ref.Boundary, {
          errorFallback: viewOpts?.errorFallback,
          accumulate,
          children: h(ViewRenderer, {
            props,
            render,
          }),
        });
      return Wrapped;
    },
  };

  return ref;
}
