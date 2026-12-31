import type { Context } from 'hono';
import type { VNode } from 'preact';
import { locationStub } from 'preact-iso/prerender';
import { renderToStringAsync } from 'preact-render-to-string';
// Side-effect import, and it must stay one. `@preact/signals`' Preact adapter
// installs its `options.__r` hook when this module is EVALUATED, and that hook
// is what sets the adapter's `currentComponent` for `useSignal`/`useComputed`.
// `prerender` snapshots `options.__r` once at entry and uses that snapshot for
// the whole render, so an adapter installed mid-render (a lazily-imported route
// chunk pulling in signals for the first time) never runs: `currentComponent`
// stays `undefined` and the first signals hook in the tree throws. Importing it
// here pins the install to module-eval time, ahead of any prerender.
import '@preact/signals';
import {
  isOutcome,
  type AppConfig,
  type RoutesManifest,
  type Outcome,
  type ServerMiddleware,
  type ServerPageCtx,
} from '@hono-preact/iso';
import {
  ActionResultContext,
  env,
  type ActionResultContextValue,
} from '@hono-preact/iso/internal/runtime';
import {
  HonoRequestContext,
  runRequestScope,
  captureRequestScope,
  takeServerStreamingLoaders,
  takeServerDeny,
  takeChannelSnapshot,
  CHANNEL_HEADER,
  encodeSnapshot,
  dispatchServer,
  partitionUse,
  getActionResultSlot,
  DevModeContext,
  createHeadCollector,
  HeadCollectorContext,
  preResolveRoute,
  settledRoutes,
  recordAppTimeout,
} from '@hono-preact/iso/internal';
import type {
  ServerDenyRecord,
  ServerLoaderStream,
  ChannelSnapshot,
} from '@hono-preact/iso/internal';
import { assembleDocument } from './document-shell.js';
import { resolveAssetHints } from './asset-hints.js';
import { streamDocumentResponse } from './stream-pump.js';
import {
  applyOutcomeHeaders,
  translateRootOutcome,
} from './outcome-translation.js';

function buildActionResultContext(): ActionResultContextValue {
  const slot = getActionResultSlot();
  if (!slot) return null;
  if (slot.resolution.kind === 'success') {
    return {
      module: slot.module,
      action: slot.action,
      kind: 'success',
      data: slot.resolution.data,
      submittedPayload: slot.submittedPayload,
    };
  }
  if (slot.resolution.kind === 'error') {
    return {
      module: slot.module,
      action: slot.action,
      kind: 'error',
      message: slot.resolution.message,
      submittedPayload: slot.submittedPayload,
    };
  }
  const { outcome } = slot.resolution;
  if (outcome.__outcome === 'deny') {
    return {
      module: slot.module,
      action: slot.action,
      kind: 'deny',
      status: outcome.status,
      message: outcome.message,
      data: outcome.data,
      ...(outcome.code !== undefined ? { code: outcome.code } : {}),
      submittedPayload: slot.submittedPayload,
    };
  }
  return null;
}

// The route manifest each page root renders, learned from its first render.
// `renderPage` is handed a vnode, not a manifest; the root component is the
// one stable thing about that vnode from request to request.
const routesByRoot = new WeakMap<object, RoutesManifest>();

export async function renderPage(
  c: Context,
  node: VNode,
  options?: {
    defaultTitle?: string;
    appConfig?: AppConfig;
    /**
     * When true, a streaming loader error's real message and name reach the
     * client. When false (default), the error is masked as `Stream failed`,
     * matching the SSE wire's masking. The framework's generated server entry
     * threads its own dev flag here, matching loadersHandler and
     * pageActionsHandler.
     */
    dev?: boolean;
  }
): Promise<Response> {
  const headCollector = createHeadCollector();
  const previousEnv = env.current;
  env.current = 'server';

  let html: string;
  let streamingLoaders: ServerLoaderStream[];
  // Binder that re-enters the per-request ALS store; populated inside the
  // scope below. Streaming loaders that yield, then resume from outside
  // `runRequestScope` (the ReadableStream.start callback runs after this
  // frame returns) lose ALS propagation on V8. Wrapping the drain in this
  // binder restores per-request isolation for `getRequestStore` /
  // `getRequestHonoContext` reads from generator continuations.
  let bindRequestScope: <R>(fn: () => R | Promise<R>) => R | Promise<R> = (
    fn
  ) => fn();

  // Sentinel returned by the root chain when middleware short-circuits with
  // a redirect or deny outcome. We translate to a Response outside the scope
  // (after env.current restoration) so the abort-before-render path stays
  // symmetric with the regular outcome path.
  type RootOutcome = { kind: 'outcome'; outcome: Outcome };
  type RootValue = {
    kind: 'value';
    html: string;
    streamingLoaders: ServerLoaderStream[];
    serverDeny: ServerDenyRecord | null;
  };
  let rootResult: RootOutcome | RootValue;
  // Populated from inside runRequestScope regardless of how the root chain
  // settles (value, outcome, or plain throw), matching loadersHandler and
  // pageActionsHandler: a chain that publishes and then denies or redirects
  // must still carry its snapshot. Taken while the scope is live, since the
  // AsyncLocalStorage store backing it is not live once the scope's promise is
  // awaited by the caller (the same constraint as takeServerDeny below).
  let channels: ChannelSnapshot | null = null;
  /**
   * Carry the snapshot on a response that is not a document. A root chain that
   * publishes and then denies or redirects has nowhere to inline the snapshot,
   * so it rides the same header the RPC paths use. Omitting the header when
   * nothing published is deliberate: an absent header leaves the client store
   * alone, while `{}` reads as "every channel is now empty".
   */
  const withChannelHeader = (res: Response): Response => {
    if (channels) res.headers.set(CHANNEL_HEADER, encodeSnapshot(channels));
    return res;
  };
  try {
    rootResult = await runRequestScope(
      async (): Promise<RootOutcome | RootValue> => {
        const reqUrl = new URL(c.req.url);
        const location = {
          path: reqUrl.pathname,
          searchParams: Object.fromEntries(reqUrl.searchParams),
          // Path params are route-match output; the root layer runs before
          // route matching, so they're empty here. Page-layer middleware
          // (added in a follow-up) will have them populated.
          pathParams: {},
        };

        const rootUse = options?.appConfig?.use ?? [];
        const serverMw = partitionUse(
          rootUse,
          'the app-level `use`'
        ).middleware.filter(
          (m): m is ServerMiddleware<'page'> => m.runs === 'server'
        );
        recordAppTimeout(serverMw);

        const ctx: ServerPageCtx = {
          scope: 'page',
          c,
          signal: c.req.raw.signal,
          location,
        };

        try {
          const dispatch = await dispatchServer<RootValue, 'page'>({
            middleware: serverMw,
            ctx,
            inner: async (): Promise<RootValue> => {
              // Settle the matched route before the render starts, so the
              // render is one synchronous pass. Until this root has rendered
              // once (and whenever its `<Routes>` holds another manifest),
              // `<Routes>` settles the route itself. So does every dev
              // request: a hot-reloaded routes module can sit under a root
              // that kept its identity, and the manifest learned here would
              // run the previous version's guards and loaders.
              const root = typeof node.type === 'function' ? node.type : null;
              const routes = !options?.dev && root && routesByRoot.get(root);
              if (routes) {
                await preResolveRoute({
                  routes,
                  // The pathname as `LocationProvider` normalizes it.
                  path: reqUrl.pathname.replace(/\/+$/g, '') || '/',
                  searchParams: location.searchParams,
                  c,
                });
              }
              // preact-iso's `LocationProvider` reads `globalThis.location`
              // once, synchronously, when it mounts. Set it on the same
              // microtask as the `prerender` call so no other request can
              // interleave and trample the global between us writing it and
              // the provider reading it. Children resume from reducer state,
              // never re-reading the global, so the rest of this render is
              // safe even if another request resets `globalThis.location`
              // while we await suspended children.
              locationStub(reqUrl.pathname + reqUrl.search);
              bindRequestScope = captureRequestScope();
              // Constraint: the head stays in this buffered shell. A Suspense
              // boundary streamed into <head> is moved into place by a script,
              // so with scripting off the document keeps the fallback <title>
              // plus a stranded second one, and the preload scanner never sees
              // late head tags. Any design that streams the shell must await
              // the data feeding the head before the first byte (#379).
              const html = await renderToStringAsync(
                <ActionResultContext.Provider
                  value={buildActionResultContext()}
                >
                  <HonoRequestContext.Provider value={{ context: c }}>
                    <DevModeContext.Provider value={options?.dev}>
                      <HeadCollectorContext.Provider value={headCollector}>
                        {node}
                      </HeadCollectorContext.Provider>
                    </DevModeContext.Provider>
                  </HonoRequestContext.Provider>
                </ActionResultContext.Provider>
              );
              const settled = settledRoutes();
              if (root && settled) routesByRoot.set(root, settled);
              const loaders = takeServerStreamingLoaders();
              // A loader that denied during SSR rendered its errorFallback
              // in-tree (see iso's DataReader / RouteBoundary) and recorded
              // the response facts here. Must be read now, still inside
              // runRequestScope: the AsyncLocalStorage store backing it is
              // not live once this scope's promise is awaited by the caller.
              const serverDeny = takeServerDeny();
              return {
                kind: 'value',
                html,
                streamingLoaders: loaders,
                serverDeny,
              };
            },
          });

          if (dispatch.kind === 'outcome') {
            return { kind: 'outcome', outcome: dispatch.outcome };
          }
          return dispatch.value;
        } finally {
          // After the whole chain has unwound, so a middleware that publishes
          // on its way back out (after `await next()`) is captured too.
          channels = takeChannelSnapshot();
        }
      },
      { honoContext: c }
    );
  } catch (e: unknown) {
    if (isOutcome(e)) return withChannelHeader(translateRootOutcome(c, e));
    throw e;
  } finally {
    env.current = previousEnv;
  }

  if (rootResult.kind === 'outcome') {
    return withChannelHeader(translateRootOutcome(c, rootResult.outcome));
  }
  html = rootResult.html;
  streamingLoaders = rootResult.streamingLoaders;

  // Apply the recorded deny (captured above, still inside runRequestScope) to
  // the assembled document so the branded page ships at the deny status with
  // the deny's headers, matching client-navigation output.
  const serverDeny = rootResult.serverDeny;
  if (serverDeny) {
    applyOutcomeHeaders(c, serverDeny.headers);
    c.status(serverDeny.status);
  }

  // Asset hints (modulepreload closure, route chunks, render-critical CSS,
  // and the `Link` header) are a function of the request path and the
  // `Link` header set so far. See `asset-hints.ts`.
  const {
    preloadModules,
    routePreloadModules,
    routeStyleSheets,
    globalStyleSheets,
    linkHeader,
  } = await resolveAssetHints({
    requestUrl: c.req.url,
    existingLinkHeader: c.res.headers.get('Link'),
  });

  // Append rather than set: a user's middleware may already have written a
  // `Link` header (e.g. a preconnect/preload of their own). Multiple `Link`
  // headers are valid (RFC 8288) and the browser merges them.
  if (linkHeader) c.header('Link', linkHeader, { append: true });

  const fullHtml = assembleDocument({
    html,
    head: headCollector.collect(),
    defaultTitle: options?.defaultTitle,
    preloadModules,
    routePreloadModules,
    routeStyleSheets,
    globalStyleSheets,
    channels,
  });

  // A document carrying a channel bootstrap is per-visitor: one user's
  // published snapshot is inlined into the HTML, so a shared cache that stores
  // it hands that snapshot to the next visitor.
  const hasSnapshot = channels !== null && Object.keys(channels).length > 0;
  const appSetCacheControl = c.res.headers.get('Cache-Control') !== null;

  // Non-streaming case: preserve existing single-shot behavior. Only set the
  // directive when the application has not already written one: an app that
  // has decided how its pages cache owns that decision here, and this must not
  // silently replace it.
  if (streamingLoaders.length === 0) {
    if (hasSnapshot && !appSetCacheControl) {
      c.header('Cache-Control', 'private, no-store');
    }
    return c.html(`<!doctype html>${fullHtml}`);
  }

  // Streaming case: interleave per-loader chunk script tags into the document
  // and stream with multi-producer backpressure. See `stream-pump.ts`.
  return streamDocumentResponse(c, {
    fullHtml,
    streamingLoaders,
    requestSignal: c.req.raw.signal,
    bindRequestScope,
    dev: options?.dev ?? false,
    status: serverDeny ? serverDeny.status : undefined,
    denyHeaders: serverDeny ? serverDeny.headers : undefined,
    // `no-transform` is kept alongside `private, no-store`: it is structural
    // for a streamed document (it stops middleboxes rebuffering the stream),
    // while the private/no-store pair is what keeps a per-visitor snapshot out
    // of a shared cache.
    //
    // Unlike the single-shot path above, a snapshot forces the private
    // directive even when the application wrote its own `Cache-Control`. The
    // streamed response sets `Cache-Control` from a header literal that
    // overwrites whatever the app wrote, so the app's value cannot survive
    // this path either way; the only two reachable outcomes are "per-visitor
    // document marked private" and "per-visitor document shared-cacheable",
    // and correctness wins. An app that wants to own caching on a streamed
    // page must not publish on that page.
    cacheControl: hasSnapshot ? 'private, no-store, no-transform' : undefined,
  });
}
