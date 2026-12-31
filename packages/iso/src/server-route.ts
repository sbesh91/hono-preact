import {
  LIVE_STREAM_MARKER,
  makeLoaderRef,
  type DefineLoaderOptions,
  type Loader,
  type LoaderCtx,
  type LoaderRef,
  type LoaderSchemaOptions,
  type ParamsFromOptions,
  type SearchFromOptions,
} from './define-loader.js';
import type {
  RegisteredPaths,
  RegisteredSubtrees,
  RouteParams,
} from './internal/typed-routes.js';
import type { ActionUseElements, DenyOf } from './internal/use-types.js';
import type { Channel, Topic } from './define-channel.js';
import { subscribeTopic } from './internal/subscribe-topic.js';
import {
  makeSocketRef,
  type SocketHandler,
  type SocketRef,
} from './define-socket.js';
import { makeRoomRef, type RoomHandler, type RoomRef } from './define-room.js';
import {
  makeActionRef,
  type ActionFn,
  type ActionRef,
  type DefineActionOptions,
} from './action.js';
import { reservedParamNamesIn } from './internal/param-slots.js';
import type { StandardSchemaV1 } from '@standard-schema/spec';

/**
 * A pure generator helper for channel-driven live loaders. Yields `load(ctx)`
 * once on connect, then re-runs and yields again on every `publish` to
 * `topic(ctx)`. Compose it with `route.loader`:
 *
 * ```ts
 * route.loader(liveStream({ topic, load }))
 * ```
 *
 * `liveStream` is inherently live (unbounded channel subscription), so `live`
 * is inferred automatically. No `{ live: true }` flag needed. The returned
 * generator is an `AsyncGenerator<T>`, driving the `LoaderRef<T, true>` type
 * discriminant.
 *
 * `topic` and `load` are contextually typed from the `route.loader(...)` call
 * they are passed to, so writing them INLINE needs no annotation and `ctx.location.pathParams` is typed from the route's pattern:
 *
 * ```ts
 * serverRoute('/board/:boardId').loader(
 *   liveStream({
 *     topic: (ctx) => boardChannel.key({ boardId: ctx.location.pathParams.boardId }),
 *     load: (ctx) => loadBoard(ctx.location.pathParams.boardId),
 *   })
 * )
 * ```
 *
 * That contextual type only flows into a callback written in place. Pull one
 * out into a named `const` (or a helper two loaders share) and TypeScript has
 * no call to infer `C` from, so `ctx` becomes implicitly `any` (or errors under
 * `noImplicitAny`). Annotate it with `LoaderCtx` and the route's params to get
 * the same type back:
 *
 * ```ts
 * const load = (ctx: LoaderCtx<RouteParams<'/board/:boardId'>>) =>
 *   loadBoard(ctx.location.pathParams.boardId);
 *
 * serverRoute('/board/:boardId').loader(liveStream({ topic, load }))
 * ```
 *
 * Implementation note: the function is tagged at runtime with `LIVE_STREAM_MARKER`
 * via `Object.assign`. `makeLoaderRef` reads the marker via `isLiveStreamFn`
 * (plain `in` check, cast-free) to auto-set `live: true`. The declared return
 * type is the plain function type so TypeScript can propagate the contextual
 * type from `route.loader` back to infer `C` from the callback usages.
 */
export function liveStream<T, C extends { signal: AbortSignal }>(opts: {
  /** The channel topic this loader re-runs on. Build it with `channel.key(...)`. */
  topic: (ctx: C) => Topic<unknown>;
  /** Produce the data. Runs on first connect and on every publish to `topic`. */
  load: (ctx: C) => Promise<T>;
}): (ctx: C) => AsyncGenerator<T, void, unknown> {
  const gen = async function* (ctx: C) {
    yield await opts.load(ctx);
    for await (const _ of subscribeTopic(opts.topic(ctx), ctx.signal)) {
      yield await opts.load(ctx);
    }
  };
  // Stamp the marker on the function in place so isLiveStreamFn (which uses
  // `LIVE_STREAM_MARKER in fn`) can detect it in makeLoaderRef. Object.assign
  // mutates gen and returns the typed intersection, but the declared return
  // type is the plain function type to preserve TypeScript's contextual
  // inference of C at call sites (route.loader).
  Object.assign(gen, { [LIVE_STREAM_MARKER]: true as const });
  return gen;
}

/** The `ctx` of a route-bound loader, retyped by the schemas in its options. */
type BoundLoaderCtx<
  RouteId extends string,
  O extends LoaderSchemaOptions,
> = LoaderCtx<ParamsFromOptions<O, RouteParams<RouteId>>, SearchFromOptions<O>>;

/** Options for a route-bound loader. `O` captures the schemas; a key that is not
 * an option is typed `never`, since inferring `O` would otherwise accept it. */
type BoundLoaderOptions<T, O> = DefineLoaderOptions<T> &
  O & { [K in Exclude<keyof O, keyof DefineLoaderOptions<unknown>>]: never };

/** Options for a routeless loader: there is no location to validate or key on. */
type RoutelessLoaderOptions<T> = Omit<
  DefineLoaderOptions<T>,
  'paramsSchema' | 'searchSchema' | 'cacheKeyParams'
>;

/**
 * What `serverRoute()` returns: constructors for server units that belong to no
 * page. They run behind `defineApp({ use })` and their own `use`, never behind a
 * page's.
 */
export interface RoutelessBinder {
  /**
   * Define a streaming loader that belongs to no page: the fn returns an
   * `AsyncGenerator<T>`. Its `ctx` has no `location`.
   */
  loader<T>(
    fn: (ctx: LoaderCtx) => AsyncGenerator<T, void, unknown>,
    opts?: RoutelessLoaderOptions<T>
  ): LoaderRef<T, true>;
  /**
   * Define a single-value loader that belongs to no page: the fn returns a
   * `Promise<T>`. Its `ctx` has no `location`.
   */
  loader<T>(
    fn: (ctx: LoaderCtx) => Promise<T>,
    opts?: RoutelessLoaderOptions<T>
  ): LoaderRef<T, false>;

  /**
   * Define a server action. Consume it with `useAction(serverActions.x)`, or
   * give it to a `<Form>`. The body reads its data from `payload`: pass
   * `{ input }` to validate it and infer its type. A guard's `deny` data in
   * `use` types the failure the caller receives.
   *
   * On a route-bound binder the page's `use` chain (auth gates) runs first, with
   * a `location` matched against this route's pattern.
   */
  // `const U` captures the `use` array as a tuple, so each guard keeps its own
  // deny type. Its default is the erased array, so an action without `use`
  // reports `unknown` deny data.
  action<
    TInput extends StandardSchemaV1,
    TResult,
    TChunk = never,
    const U extends ActionUseElements = ActionUseElements,
  >(
    fn: ActionFn<StandardSchemaV1.InferOutput<TInput>, TResult, TChunk>,
    opts: DefineActionOptions<TChunk, TResult, U> & { input: TInput }
  ): ActionRef<
    StandardSchemaV1.InferOutput<TInput>,
    TResult,
    TChunk,
    DenyOf<U>
  >;
  action<
    TPayload,
    TResult,
    TChunk = never,
    const U extends ActionUseElements = ActionUseElements,
  >(
    fn: ActionFn<TPayload, TResult, TChunk>,
    opts?: DefineActionOptions<TChunk, TResult, U>
  ): ActionRef<TPayload, TResult, TChunk, DenyOf<U>>;

  /**
   * Define a duplex WebSocket. Consume it with `useSocket(serverSockets.x)`.
   * The handler only ever touches its own connection (`socket`); per-connection
   * state lives on `socket.data`. `open` may return a teardown fn.
   */
  socket<Incoming, Outgoing, Data = undefined>(
    handler: SocketHandler<Incoming, Outgoing, Data>
  ): SocketRef<Incoming, Outgoing>;

  /**
   * Define a broadcasting room addressed by a `Channel`. Consume it with the
   * rooms client hook. `ctx.params` in `onJoin` is typed from the CHANNEL name
   * pattern (e.g. `defineChannel('room/:roomId')`): the room key rides the wire,
   * so the channel is the only param source at runtime. The handler can
   * `broadcast` to other members and publish `presence` state; `presence` seeds
   * the joining member's initial state. `onJoin` may return a teardown fn.
   *
   * On a route-bound binder the page's `use` chain guards the upgrade. A guard
   * reads `ctx.location.pathParams` under the route's param names, and those
   * values come from the channel key, so every `:param` of the route must also be
   * a `:param` of the channel. Startup fails when one is missing and any guard
   * (app, page, or the room's own `use`) could read it; with no guard at all it
   * warns instead.
   */
  room<Name extends string, Payload, State = void, Data = undefined>(
    channel: Channel<Name, Payload>,
    handler: RoomHandler<Payload, Payload, State, Data, RouteParams<Name>>
  ): RoomRef<Payload, Payload, State, RouteParams<Name>>;
}

/**
 * What `serverRoute(route)` returns: constructors for the server units of one
 * page, behind that page's `use` chain.
 */
export interface RouteBinder<RouteId extends string> extends Pick<
  RoutelessBinder,
  'action' | 'room'
> {
  // The overloads split by argument count: with no options there is no `O` left
  // to infer, so a nested `liveStream({...})` gets this route's `ctx`.
  /**
   * Define a streaming loader bound to this route. `ctx.location.pathParams` is
   * typed from the route's pattern. The fn returns an `AsyncGenerator<T>`, which
   * drives the `LoaderRef<T, true>` type discriminant (accumulating `.View` only).
   * Pass `{ live: true }` to opt out of SSR (client-only subscription that never
   * runs during `renderToStringAsync`). When composing with `liveStream`, the
   * flag is inferred automatically; no explicit `{ live: true }` is needed.
   */
  loader<T>(
    fn: (
      ctx: LoaderCtx<RouteParams<RouteId>>
    ) => AsyncGenerator<T, void, unknown>
  ): LoaderRef<T, true>;
  /**
   * Define a single-value loader bound to this route. `ctx.location.pathParams`
   * is typed from the route's pattern, so no per-loader route id or
   * `LoaderCtx<...>` annotation is needed. The fn returns a `Promise<T>`, which
   * drives the `LoaderRef<T, false>` type discriminant (single-value `.View`,
   * `Boundary`, and `useData`). Pass `{ live: true }` to opt out of SSR.
   */
  loader<T>(
    fn: (ctx: LoaderCtx<RouteParams<RouteId>>) => Promise<T>
  ): LoaderRef<T, false>;
  /** A streaming loader with options. `paramsSchema` and `searchSchema` retype `ctx.location`. */
  loader<T, O extends LoaderSchemaOptions = {}>(
    fn: (ctx: BoundLoaderCtx<RouteId, O>) => AsyncGenerator<T, void, unknown>,
    opts: BoundLoaderOptions<T, O>
  ): LoaderRef<T, true>;
  /** A single-value loader with options. `paramsSchema` and `searchSchema` retype `ctx.location`. */
  loader<T, O extends LoaderSchemaOptions = {}>(
    fn: (ctx: BoundLoaderCtx<RouteId, O>) => Promise<T>,
    opts: BoundLoaderOptions<T, O>
  ): LoaderRef<T, false>;

  /**
   * Define a duplex WebSocket bound to this route. Consume with
   * `useSocket(serverSockets.x, { params })`. Binding selects the route's
   * page-level `use` (auth) chain for the upgrade guard probe AND, for a
   * param-bearing route, requires the client to supply the route params via a
   * typed `params` option. Those params are validated at the upgrade (a missing
   * slot denies 4403), read by the guard as `ctx.location.pathParams`, and
   * passed to the edge `data` factory as its second argument. The declared
   * pattern is stamped on the def and validated fail-closed at boot: the boot
   * check also rejects (throws, does not just deny) a route whose `:param`
   * segment does not conform to the shared param grammar (e.g. a hyphen, as in
   * `:board-id`), since such a segment would otherwise resolve NO required
   * params and pass the guard an empty object for a param the same guard sees
   * populated over plain HTTP.
   */
  socket<Incoming, Outgoing, Data = undefined>(
    handler: SocketHandler<Incoming, Outgoing, Data, RouteParams<RouteId>>
  ): SocketRef<Incoming, Outgoing, RouteParams<RouteId>>;
}

/**
 * Define the server units of one page. `route.loader(fn)` infers
 * `ctx.location.pathParams` from the route's pattern; the route id
 * autocompletes and validates against your registered routes. For a
 * channel-driven live subscription that re-pushes on publish, compose with
 * `liveStream`:
 *
 * ```ts
 * const route = serverRoute('/movies/:id');
 * export const serverLoaders = {
 *   default: route.loader(async ({ location }) => getMovie(location.pathParams.id)),
 *   live: route.loader(liveStream({ topic, load })),
 * };
 * ```
 *
 * The route also selects the `use` chain that runs before each unit, so a unit
 * in a page's server file must name that page's route.
 *
 * Call it with no argument for units that belong to no page, in `src/server`:
 *
 * ```ts
 * export const serverActions = { logout: serverRoute().action(logout) };
 * ```
 *
 * A layout or grouping node's SUBTREE binds with the wildcard spelling,
 * `serverRoute('/movies/*')`: the returned binder resolves the `use` chain
 * every descendant of `/movies` inherits (ancestors outer-first, then the
 * node's own `use`), without the index child's additions. The exact path
 * (`serverRoute('/movies')`) is the page scope, the pattern's deepest
 * composed chain. `RouteParams` of a wildcard pattern are the prefix params
 * only, matching the derived layout location the loader receives.
 */
export function serverRoute(): RoutelessBinder;
export function serverRoute<
  const RouteId extends RegisteredPaths | RegisteredSubtrees,
>(route: RouteId): RouteBinder<RouteId>;
export function serverRoute(...args: [route?: string]): RouteBinder<string> {
  const [route] = args;
  // An argument that is present but not a string is a route that failed to
  // resolve. Treating it as routeless would drop the page's guards.
  if (args.length > 0 && typeof route !== 'string') {
    throw new Error(
      `serverRoute(${String(route)}) needs a route pattern. Pass the page's ` +
        `route, or call serverRoute() with no argument for a unit that ` +
        `belongs to no page.`
    );
  }
  // Reject a reserved param name at DEFINITION, the same convergent check
  // `defineRoutes` runs on the route tree (`reservedParamNamesIn`). A
  // registered route with such a param is already rejected there, but a
  // `serverRoute`-bound loader/action/socket/room can name its own pattern
  // directly, so this closes the same prototype-chain param-read hazard on
  // that surface too: with no route-bound unit able to DECLARE a reserved
  // param name, no guard on ANY tier can read one, so the params objects the
  // guard sees stay ordinary objects (no null-prototype needed).
  const reserved = route === undefined ? [] : reservedParamNamesIn(route);
  if (reserved.length > 0) {
    throw new Error(
      `serverRoute('${route}'): the param ':${reserved[0]}' is reserved -- ` +
        `it is an Object.prototype member, so on a plain params object a ` +
        `guard reading an ABSENT param of this name would read the ` +
        `inherited member instead of undefined and wrongly treat it as ` +
        `present. Rename the param to a name that is not an ` +
        `Object.prototype member.`
    );
  }
  return {
    loader: (
      fn: Loader<unknown>,
      opts?: DefineLoaderOptions<unknown>
    ): LoaderRef<unknown, boolean> =>
      makeLoaderRef(fn, { ...opts, __routeId: route }),
    action: (
      fn: ActionFn<unknown, unknown, unknown>,
      opts?: DefineActionOptions<unknown, unknown>
    ) => makeActionRef(fn, { ...opts, __routeId: route }),
    socket: (handler) => makeSocketRef(handler, route),
    room: (channel, handler) => makeRoomRef(channel, handler, route),
  };
}
