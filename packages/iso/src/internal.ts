// @hono-preact/iso/internal: escape-hatch tier for advanced consumers.
//
// These primitives compose the default <Page> pipeline by hand: custom
// middleware composition, distinct fallbacks for the middleware host vs.
// the loader, advanced SSR work. Reach for them knowingly and expect to
// read the source.
//
// STABILITY: intentionally less stable than the package's main surface.
// Symbols may be renamed, retyped, or removed in any non-major release.
// Pin a framework version if your code reaches in here.
//
// (Framework plumbing the generated code and our vite plugins depend on
// lives on the separate `/internal/runtime` door, not here.)

export { Loader } from './internal/loader.js';
// `Loader`'s `mode` prop is required, so the type and the resolver that builds it
// have to be reachable from the same entry point: without these a consumer of
// this subpath could not construct the prop at all. `resolveLoaderMode`
// is what `.Boundary` / `.View` use, so a direct `<Loader>` gets the same
// derivation rather than guessing a literal.
export {
  resolveLoaderMode,
  type LoaderMode,
  type AccumulateOptions,
} from './internal/loader-mode.js';
export { Envelope } from './internal/envelope.js';
export { RouteBoundary } from './internal/route-boundary.js';

export {
  serializeActionOutcome,
  decodeActionResponse,
  RENDER_PAGE_SCOPE_MESSAGE,
  type ActionEnvelope,
  type ActionResolution,
  type SerializedEnvelope,
  type DecodedEnvelope,
} from './internal/action-envelope.js';

export { LoaderIdContext, LoaderDataContext } from './internal/contexts.js';
export { ReloadContext } from './reload-context.js';
export {
  RouteLocationsContext,
  RouteLocationsProvider,
} from './internal/route-locations.js';

export { getPreloadedData, deletePreloadedData } from './internal/preload.js';
export { getPreloadedDeny, deletePreloadedDeny } from './internal/preload.js';
export type { PreloadedDeny } from './internal/preload.js';
export {
  runRequestScope,
  getRequestStore,
  getRequestHonoContext,
  captureRequestScope,
  getActionResultSlot,
  setActionResultSlot,
  type ActionResultSlot,
} from './cache.js';
export { default as wrapPromise } from './internal/wrap-promise.js';
export { HonoRequestContext, DevModeContext } from './internal/contexts.js';
export {
  createHeadCollector,
  HeadCollectorContext,
  type HeadStatic,
} from './internal/head-collector.js';
export { PageMiddlewareHost } from './internal/page-middleware-host.js';

export { getNavDirection } from './internal/history-shim.js';
export { __subscribePhase, type PhaseName } from './internal/route-change.js';
export {
  ViewTransitionEvent,
  type NavDirection,
  type ViewTransitionReason,
} from './internal/view-transition-event.js';

export {
  renderElement,
  type RenderElementRender,
} from './internal/render-element.js';
export { mergeRefs } from './internal/merge-refs.js';

export { subscribeToLoaderStream } from './internal/stream-registry.js';
export type { StreamEvent } from './internal/stream-registry.js';

export {
  registerServerStreamingLoader,
  takeServerStreamingLoaders,
} from './internal/streaming-ssr.js';
export type { ServerLoaderStream } from './internal/streaming-ssr.js';

export {
  recordServerDeny,
  takeServerDeny,
} from './internal/server-deny-registry.js';
export type { ServerDenyRecord } from './internal/server-deny-registry.js';

export {
  publishToChannel,
  takeChannelSnapshot,
  seedChannelSnapshot,
} from './internal/channel-registry.js';
export { CHANNEL_HEADER, encodeSnapshot } from './internal/channel-wire.js';
export type { ChannelSnapshot } from './internal/channel-wire.js';

export {
  beginSubmit,
  endSubmit,
  isPending,
  pendingSignal,
} from './internal/form-submit-store.js';

export { assignSafeRedirect, isSameOrigin } from './internal/safe-redirect.js';

export {
  setLastActionResult,
  clearLastActionResult,
  getLastActionResult,
  lastActionResultSignal,
  type StoredActionResult,
} from './internal/action-result-store.js';

// Route-binding helper: exported here (not from the main surface) for tests
// and framework internals that need to create route-bound refs directly
// without going through the `serverRoute(r).loader/.socket/.room(fn)` public APIs.
export {
  _defineRouteLoader,
  makeLoaderRef,
  toInternalLoaderRef,
  type InternalLoaderRef,
} from './define-loader.js';
export { makeActionRef } from './action.js';
export { _defineRouteSocket } from './define-socket.js';
export { _defineRouteRoom } from './define-room.js';

// Middleware dispatcher + observer fanout. Internal-stability subpath.
export {
  dispatchServer,
  dispatchClient,
  type DispatchResult,
} from './internal/middleware-runner.js';
export { partitionUse } from './internal/use-partitioner.js';
// The classification predicates behind `partitionUse`, for callers that need
// to classify a `use` entry without partitioning a whole array (e.g. the
// server package's boot-time route-binding guard).
export { isMiddleware, isObserver } from './internal/use-entry.js';
export {
  fanStart,
  fanChunk,
  fanEnd,
  fanError,
  fanAbort,
} from './internal/stream-observer-runner.js';

// SSE codec (decoder). The encoder and the SSE wire format are intentionally
// framework-internal (the encoder is package-private in @hono-preact/server);
// readSSE is the one blessed escape-hatch for reading a streaming
// loader/action response as typed events in tests and advanced consumers.
export { readSSE } from './internal/sse-decoder.js';
export type { SSEEvent } from './internal/sse-decoder.js';

// Server-internal registry plumbing. Not part of the public API surface.
export type { SocketDef } from './define-socket.js';
export type { RoomDef } from './define-room.js';
// Room wire types the server room runtime narrows the pub/sub object and the
// inbound client frame against. The room layer is the sole publisher/subscriber
// on its own topics, so these are read back through the `unknown`-typed seams.
export type {
  RoomEnvelope,
  RoomClientFrame,
  PresenceMember,
} from './internal/room-envelope.js';
export { preResolveRoute } from './internal/pre-resolve-route.js';
export { settledRoutes } from './internal/pre-resolved.js';
export { armTimeout, recordAppTimeout } from './internal/deadline.js';
export { timeoutMessage } from './internal/timeout.js';
export { callerFor } from './server-caller.js';
