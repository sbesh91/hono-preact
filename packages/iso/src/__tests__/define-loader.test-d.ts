// Type-level assertions for the `serverRoute().loader` surface:
// - a routeless ctx has NO location
// - generator fn drives the accumulating LoaderRef<T, true> discriminant
// - serverRoute supplies typed location.pathParams
// - existing .View/.Boundary/.useData contract (from prior test) stays
//
// Run under `pnpm test:types`.
import { expectTypeOf } from 'vitest';
import { h } from 'preact';
import {
  prefetch,
  serverRoute,
  type LoaderRef,
  type LoaderCtx,
  type LoaderFn,
  type RouteParams,
  type InferLoaderData,
} from '../index.js';
import type { DefineLoaderOptions } from '../define-loader.js';
import type { PrefetchOptions } from '../prefetch.js';
import type { DefineActionOptions } from '../action.js';

// 0. The unified `LoaderCtx` surface: ONE exported ctx type, two shapes chosen
// by its generic. There is no separate exported standalone/route ctx type.
function _unifiedLoaderCtxSurface() {
  // Bare `LoaderCtx` is STANDALONE: no `location`, just the base fields.
  expectTypeOf<LoaderCtx>().not.toHaveProperty('location');
  expectTypeOf<LoaderCtx>().toHaveProperty('c');
  expectTypeOf<LoaderCtx>().toHaveProperty('signal');
  expectTypeOf<LoaderCtx>().toHaveProperty('call');

  // `LoaderCtx<Params>` is ROUTE-BOUND: it adds a typed `location`.
  expectTypeOf<LoaderCtx<{ id: string }>>().toHaveProperty('location');
  expectTypeOf<
    LoaderCtx<{ id: string }>['location']['pathParams']
  >().toEqualTypeOf<{ id: string }>();
}

// 1. serverRoute().loader infers the standalone `LoaderCtx`: ctx has NO location.
function _standaloneCtxHasNoLocation() {
  serverRoute().loader(async (ctx) => {
    expectTypeOf(ctx).not.toHaveProperty('location');
    expectTypeOf(ctx).toHaveProperty('c');
    expectTypeOf(ctx).toHaveProperty('signal');
    return 1;
  });
}

// 2. Generator body drives the accumulating (live-capable) ref.
function _generatorBodyDrivesStreamingRef() {
  const s = serverRoute().loader(async function* () {
    yield 1;
  });
  expectTypeOf(s.View).toBeFunction();
  // A streaming ref's `Boundary` is a collect-mode host (children fold via
  // `useData(initial, reduce)`), no longer `never`. `useData` takes
  // `(initial, reduce)` (the live arm), same as `.View`'s accumulating form.
  expectTypeOf(s.useData).toBeFunction();
  expectTypeOf(s.Boundary).not.toBeNever();
}

// 3. The route is an argument of serverRoute, not of loader.
function _routeFormIsGone() {
  // @ts-expect-error loader takes no route string
  serverRoute().loader('/movies/:id', async () => 1);
}

// 4. serverRoute supplies typed params via location.
function _serverRouteTypedParams() {
  serverRoute('/movies/:id').loader(async ({ location }) => {
    expectTypeOf(location.pathParams.id).toEqualTypeOf<string>();
    return 1;
  });
}

// 5. SingleValueView render arg is the discriminated `LoaderState<Serialize<T>>`.
function _singleValueRenderArg() {
  const loader = serverRoute().loader(async () => ({ n: 1 }));
  loader.View((s) => {
    expectTypeOf(s.status).toEqualTypeOf<
      'loading' | 'success' | 'revalidating' | 'error'
    >();
    if (s.status === 'success' || s.status === 'revalidating') {
      expectTypeOf(s.data).toEqualTypeOf<{ n: number }>();
    }
    if (s.status === 'error') {
      expectTypeOf(s.error).toEqualTypeOf<Error>();
    }
    return null;
  });
}

// 6. SingleValueView opts does NOT accept `fallback`.
function _singleValueNoFallback() {
  const loader = serverRoute().loader(async () => ({ n: 1 }));
  loader.View(
    () => null,
    // @ts-expect-error `fallback` is not accepted in single-value .View() opts
    { fallback: 'loading' }
  );
}

// 7. AccumulatingView opts does NOT accept `fallback`.
async function* gen(): AsyncGenerator<number, void, unknown> {
  yield 1;
}
function _accumulatingNoFallback() {
  const live = serverRoute().loader(gen, { live: true });
  live.View(
    () => null,
    // @ts-expect-error `fallback` is not accepted in accumulating .View() opts
    { initial: 0, reduce: (acc: number) => acc + 1, fallback: 'connecting' }
  );
}

// 8. Boundary does NOT accept `fallback` (state-based model removed it).
function _boundaryNoFallback() {
  const loader = serverRoute().loader(async () => ({ n: 1 }));
  const Boundary = loader.Boundary;
  // @ts-expect-error `fallback` is not accepted on loader.Boundary
  h(Boundary, { fallback: 'loading', children: null });
}

// 9. `fallbackDelay` is NOT present on DefineLoaderOptions.
function _noFallbackDelayOnOptions() {
  expectTypeOf<
    'fallbackDelay' extends keyof DefineLoaderOptions<number> ? true : false
  >().toEqualTypeOf<false>();
}

// 10. `fallbackDelay` is NOT present on LoaderRef.
function _noFallbackDelayOnRef() {
  expectTypeOf<
    'fallbackDelay' extends keyof LoaderRef<number> ? true : false
  >().toEqualTypeOf<false>();
}

// 11. serverRoute().loader does NOT accept `fallbackDelay` at the call site.
function _noFallbackDelayAtCallSite() {
  // @ts-expect-error `fallbackDelay` is not accepted by serverRoute().loader
  serverRoute().loader(async () => 1, { fallbackDelay: 100 });
}

// 12. The exported `LoaderFn` COMPOSES with the exported constructor: a loader
// typed with the framework's own type is accepted by the framework's own
// `loader`, and the resulting ref keeps the single-value discriminant.
// Regression guard: `LoaderFn` used to alias the internal `Loader` union, whose
// ctx was route-bound, so this call failed overload resolution and the result
// degraded to `LoaderRef<T, true>` (making `useData` a `never` that "has no
// call signatures").
type Movie = { id: string; title: string };

function _loaderFnComposesWithDefineLoader() {
  const fn: LoaderFn<Movie> = async () => ({ id: '1', title: 'Heat' });
  const ref = serverRoute().loader<Movie>(fn);
  expectTypeOf(ref).toEqualTypeOf<LoaderRef<Movie, false>>();
  expectTypeOf(ref.useData).toBeFunction();
  // `T` also infers from the annotation, which is the spelling the docs show.
  expectTypeOf(serverRoute().loader(fn)).toEqualTypeOf<
    LoaderRef<Movie, false>
  >();
}

// 13. The same, with the annotation arriving UNNARROWED (a parameter, or a
// `const` imported from another module). Narrowing-by-assignment hid the union
// half of the defect in the single-module spelling above.
function _loaderFnComposesUnnarrowed(fn: LoaderFn<Movie>) {
  expectTypeOf(serverRoute().loader<Movie>(fn)).toEqualTypeOf<
    LoaderRef<Movie, false>
  >();
}

// 14. `LoaderFn<T, Live>` in, `LoaderRef<T, Live>` out: the streaming form
// composes too and keeps the accumulating discriminant.
function _streamingLoaderFnComposes(fn: LoaderFn<Movie, true>) {
  expectTypeOf(serverRoute().loader<Movie>(fn)).toEqualTypeOf<
    LoaderRef<Movie, true>
  >();
}

// 15. The ctx shapes follow `LoaderCtx`: standalone by default, route-bound
// when params are supplied (this is what route-node guards read).
function _loaderFnCtxShapes() {
  const standalone: LoaderFn<Movie> = async (ctx) => {
    expectTypeOf(ctx).not.toHaveProperty('location');
    return { id: '1', title: 'Heat' };
  };
  const routeBound: LoaderFn<Movie, false, { id: string }> = async (ctx) => {
    expectTypeOf(ctx.location.pathParams).toEqualTypeOf<{ id: string }>();
    return { id: ctx.location.pathParams.id, title: 'Heat' };
  };
  void standalone;
  void routeBound;
}

// 16. Both bindings compose with `serverRoute(r).loader`: the route-bound form
// (params typed from the pattern, the spelling the loaders doc shows) and the
// standalone form (its ctx requires less, so the route ctx satisfies it).
function _loaderFnComposesWithServerRoute(
  routeBound: LoaderFn<Movie, false, RouteParams<'/movies/:id'>>,
  standalone: LoaderFn<Movie>
) {
  expectTypeOf(serverRoute('/movies/:id').loader(routeBound)).toEqualTypeOf<
    LoaderRef<Movie, false>
  >();
  expectTypeOf(serverRoute('/movies/:id').loader(standalone)).toEqualTypeOf<
    LoaderRef<Movie, false>
  >();
}

// The public ref and options carry no framework-private fields, and the data
// type stays inferable as authored (a `Date`, not its wire string).
function _publicSurfaceHasNoPrivateFields() {
  type Row = { at: Date; n: number };
  const single = serverRoute().loader(
    async (): Promise<Row> => ({ at: new Date(), n: 1 })
  );
  const stream = serverRoute().loader(async function* (): AsyncGenerator<
    Row,
    void,
    unknown
  > {});
  expectTypeOf<InferLoaderData<typeof single>>().toEqualTypeOf<Row>();
  expectTypeOf<InferLoaderData<typeof stream>>().toEqualTypeOf<Row>();
  expectTypeOf<Extract<keyof typeof single, string>>().toEqualTypeOf<
    'useData' | 'useError' | 'invalidate' | 'Boundary' | 'View'
  >();
  expectTypeOf<
    Extract<keyof DefineLoaderOptions<Row>, `__${string}`>
  >().toBeNever();
  expectTypeOf<Extract<keyof DefineActionOptions, `__${string}`>>().toBeNever();
  expectTypeOf<
    Extract<
      keyof DefineLoaderOptions<Row> | keyof PrefetchOptions<Row>,
      'cache'
    >
  >().toBeNever();
}

void _publicSurfaceHasNoPrivateFields;
void _prefetchDataIsTheWireShape;
void _unifiedLoaderCtxSurface;
void _standaloneCtxHasNoLocation;
void _generatorBodyDrivesStreamingRef;
void _routeFormIsGone;
void _serverRouteTypedParams;
void _singleValueRenderArg;
void _singleValueNoFallback;
void _accumulatingNoFallback;
void _boundaryNoFallback;
void _noFallbackDelayOnOptions;
void _noFallbackDelayOnRef;
void _noFallbackDelayAtCallSite;
void _loaderFnComposesWithDefineLoader;
void _loaderFnComposesUnnarrowed;
void _streamingLoaderFnComposes;
void _loaderFnCtxShapes;
void _loaderFnComposesWithServerRoute;

// `prefetch({ data })` takes the wire shape `useData()` reads, inferred from the
// loader alone.
function _prefetchDataIsTheWireShape() {
  const movie = serverRoute().loader(async () => ({
    id: 1,
    released: new Date(),
  }));
  prefetch(movie, {
    url: '/movies/1',
    data: { id: 1, released: '2026-01-01' },
  });
  // @ts-expect-error a Date is a string once it has crossed the wire
  prefetch(movie, { url: '/movies/1', data: { id: 1, released: new Date() } });
  // @ts-expect-error a partial value is not the loader's data
  prefetch(movie, { url: '/movies/1', data: { id: 1 } });
}
