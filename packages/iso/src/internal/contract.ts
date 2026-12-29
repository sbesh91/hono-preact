// Cross-package wire-contract constants. Each constant documents every
// consumer. Standing rule (primitives review, Section F): when a new
// feature needs cross-package agreement on a path, field name, or
// generated id, the value starts life here, not as matching string
// literals. Typed property positions (e.g. `ActionRef.__module`,
// `mod.__moduleKey` reads) keep literal syntax; these constants own the
// value positions of the contracts listed below (FormData keys, fetch
// URLs, codegen template strings).

/**
 * RPC endpoint for client loader fetches. Consumers: iso
 * `internal/loader-fetch.ts` (the POST), vite `server-entry.ts` (the
 * generated route registration and the reserved-path validation). The
 * generated server entry mounts `loadersHandler` here.
 */
export const LOADERS_RPC_PATH = '/__loaders';

/**
 * Client bundle entry name and its URL form. Consumers: vite
 * `hono-preact.ts` (rollup `entryFileNames`), iso `client-script.tsx`
 * (the production script src). Must stay stable: it is the URL the SSR
 * layer references.
 */
export const CLIENT_ENTRY_FILE = 'static/client.js';
export const CLIENT_ENTRY_URL = `/${CLIENT_ENTRY_FILE}`;

/**
 * Build artifact listing the client entry's static-import closure (root-relative
 * URLs) for `modulepreload` hinting (see #249). Emitted into the client output
 * by vite `preload-manifest.ts` (`preloadManifestPlugin`); read at runtime by
 * the adapter closure readers (Node `fs` at boot, Cloudflare `ASSETS` at first
 * render). `_FILE` is the bundle/fs name; `_URL` is its served path. Not under
 * a hash: the readers reference a fixed name.
 */
export const PRELOAD_MANIFEST_FILE = '__hp-preload.json';
export const PRELOAD_MANIFEST_URL = `/${PRELOAD_MANIFEST_FILE}`;

/**
 * Virtual client-entry module id and its Vite dev-server URL. Consumers:
 * vite `client-entry.ts` (resolveId), iso `client-script.tsx` (the dev
 * script src). Vite's exported VIRTUAL_CLIENT_ENTRY_ID and the
 * clientEntry default in hono-preact.ts are assigned from this constant.
 * The URL form encodes Vite's `/@id/` route plus the `__x00__` escape of
 * the `\0` resolved-id prefix. The /@id/__x00__ encoding is a
 * Vite-internal convention; it breaks only if Vite changes its /@id/
 * escaping, which no local test can detect.
 */
export const VIRTUAL_CLIENT_ID = 'virtual:hono-preact/client';
export const VIRTUAL_CLIENT_DEV_URL = `/@id/__x00__${VIRTUAL_CLIENT_ID}`;

/**
 * Name of the module-key export the vite plugins generate into `.server.*`
 * modules and thread into loader/action stubs. Consumers: vite
 * `module-key-plugin.ts` and `server-only.ts` (codegen). iso and server
 * read it as a typed property (`mod.__moduleKey`); the literal there is
 * the same contract, kept in property syntax. Note:
 * module-key-plugin.ts also embeds this name in its already-transformed
 * detection regex; that regex must be built from this constant.
 */
export const MODULE_KEY_EXPORT = '__moduleKey';

/**
 * Name of the loader-name option the vite module-key plugin threads into
 * `defineLoader` opts for `serverLoaders` entries. Consumers: vite
 * `module-key-plugin.ts` (codegen); iso `define-loader.ts` reads it as a
 * typed option (property syntax there).
 */
export const LOADER_NAME_OPTION = '__loaderName';

/**
 * Name of the route-id option set by `serverRoute(r).loader/liveLoader` at
 * runtime. Consumers: iso `server-route.ts` (set), iso `define-loader.ts`
 * (stored on ref); server dispatcher (Tasks 3+) reads it to distinguish
 * route-bound loaders from route-independent ones.
 */
export const ROUTE_ID_OPTION = '__routeId';

/**
 * Form field names carrying the action identity in POSTs. Consumers: iso
 * `form.tsx` (FormData set/skip, hidden inputs) and `action.ts` (stub
 * property definition AND its own FormData append/skip when building
 * non-streaming POST bodies), server `page-actions-handler.ts` (form reads
 * and payload skip), vite `server-only.ts` (generated action stubs).
 */
export const FORM_MODULE_FIELD = '__module';
export const FORM_ACTION_FIELD = '__action';

/**
 * Reserved key under `deny.data` carrying normalized validation issues
 * (`ValidationIssue[]`). Writers: iso `action.ts` (coerceActionPayload) and
 * iso `loader-schema.ts` (coerceLoaderLocation, coerceLoaderPayload). Readers:
 * `readValidationIssues` in `internal/validation-issues.ts` (consumed by
 * `use-action-result.ts`, `action-envelope.ts`, `loader-fetch.ts`). Also read
 * by public `get-validation-issues.ts` for field-error rendering. A
 * schema-failure deny is otherwise indistinguishable from an app-level deny;
 * this framework-owned key is the contract that keeps them apart.
 */
export const VALIDATION_ISSUES_KEY = '__hpValidationIssues';

/** The `deny(422)` message for a schema-validation failure, on both the server
 *  (coerceActionInput) and the client (useAction gate), so they stay identical. */
export const VALIDATION_FAILED_MESSAGE = 'Validation failed';

/**
 * The socket-upgrade endpoint (a header-only GET; selectors ride the query).
 * Consumers: iso `ws-upgrader.ts` (the seam reads this), server
 * `page-actions-handler.ts` (the generated route registration).
 */
export const SOCKETS_RPC_PATH = '/__sockets';

/**
 * Query params selecting which socket: module key + socket name. Consumers:
 * iso `ws-upgrader.ts` (query-param constants), server routes (query reads).
 */
export const SOCKET_MODULE_PARAM = 'm';
export const SOCKET_NAME_PARAM = 's';

/**
 * Query param carrying the JSON-encoded key params for a realtime upgrade: a
 * room's channel key params, or a route-bound socket's route params. Shared by
 * both (the server tells socket from room by registry lookup).
 */
export const SOCKET_KEY_PARAM = 'r';

/**
 * Client socket-stub descriptor field for the socket name (module reuses
 * FORM_MODULE_FIELD). Consumers: iso form builders and action stubs.
 */
export const FORM_SOCKET_FIELD = '__socket';

/** Client room-stub descriptor field carrying the room's export name (the
 * descriptor name used for the `m::name` registry lookup, identical to the
 * `s` query param for sockets). */
export const FORM_ROOM_FIELD = '__room';

/**
 * WebSocket close codes (4000-4999 = application-defined).
 * 4403 Forbidden; 4408 Timeout.
 */
export const WS_DENY_CODE = 4403;
export const WS_TIMEOUT_CODE = 4408;

// ---------------------------------------------------------------------------
// Preload artifact shape.
//
// The constants above own the artifact's *name* (PRELOAD_MANIFEST_FILE/_URL);
// these types own its *shape*. Both sides of the round-trip live here so the
// build writer (vite `preload-manifest.ts`) and the runtime reader (server
// `preload-modules.ts`) cannot drift: previously each package declared a
// structurally identical copy kept in sync only by a comment (#324).
//
// Types only, so this stays type-erased at runtime and the packages still
// share no runtime code.
// ---------------------------------------------------------------------------

/**
 * Map from route pattern to the client chunk URLs that route needs, in
 * discovery order (outer layout chunks first, leaf view last). Keys are route
 * patterns (`/`, `/docs/:slug`); values are root-relative hrefs
 * (`/static/home-CB6FkG2E.js`).
 *
 * A flat list, not a priority split: like the entry closure, every route chunk
 * is hydration-only and yields to render-critical CSS/fonts, so the server
 * hints them all at `fetchpriority="low"`. Order is preserved only so the head
 * tags read outer-to-inner.
 */
export type RoutePreloadMap = Record<string, string[]>;

/**
 * Map from route pattern to the CSS asset URLs that route needs, the
 * render-critical sibling of {@link RoutePreloadMap}. The server injects the
 * matched route's sheets as `<link rel="stylesheet">` into the SSR head.
 */
export type RouteCssMap = Record<string, string[]>;

/**
 * Query that derives a route table module's import table from the same file:
 * `routes.ts?hp-route-table` holds the lazy imports `routes.ts` declares, so
 * they ship in their own chunk and the client entry keeps only route paths.
 * Written and read by vite `route-import-table.ts`.
 */
export const ROUTE_TABLE_QUERY = '?hp-route-table';

/**
 * Attribute the server stamps on a route chunk's `modulepreload` hint, carrying
 * the chunk's route import key (the module's root-relative path). The client
 * (iso `route-imports.ts`) imports a hinted chunk by its URL, so hydrating the
 * served page never waits on the import table.
 */
export const ROUTE_MODULE_ATTR = 'data-hp-route-module';

/**
 * Map from a route chunk's URL to its route import key. Covers only chunks
 * that are exactly one route module (a dynamic-entry facade), since importing
 * a chunk by URL yields that chunk's exports and nothing narrower.
 */
export type RouteImportKeys = Record<string, string>;

/**
 * The client build artifact: written by vite `preloadManifestPlugin` into the
 * client output under {@link PRELOAD_MANIFEST_FILE}, read back at runtime by
 * the adapter closure readers (Node `fs` at boot, Cloudflare `ASSETS` at first
 * render) and normalized by `resolvePreloadManifest`.
 *
 * `closure` is the client entry's static-import closure (#250); `routes` maps
 * each route pattern to the chunks its matched layout/view need (#249);
 * `routeCss` is the render-critical stylesheet sibling; `globalCss` holds the
 * residual global stylesheet URLs the SSR head injects render-blocking before
 * route sheets (`[]` unless the app configured `css.global`);
 * `routeImportKeys` names the route import each route chunk serves.
 */
export interface PreloadArtifact {
  closure: string[];
  routes: RoutePreloadMap;
  routeCss: RouteCssMap;
  globalCss: string[];
  routeImportKeys: RouteImportKeys;
}

// ---------------------------------------------------------------------------
// Route-path rules.
//
// These are contracts in the same sense as the constants above: the build-time
// route scan (vite `route-preload.ts`) must derive exactly the patterns the
// runtime registers (iso `define-routes.tsx`, `content-routes.tsx`), or the
// preload map is keyed by patterns that never match and the affected routes
// silently ship no hints. They lived as byte-for-byte copies in both packages,
// kept in sync by a comment; this is that single source.
//
// They are pure string functions with no imports, so `contract.ts` remains the
// leaf that `no-runtime-import.test.ts` requires it to be. That test is what
// keeps build-time code out of the runtime barrel, so nothing added here may
// ever import anything.
// ---------------------------------------------------------------------------

/**
 * Join a parent route path to a child's, the way nested route registration
 * does. Every branch below is load-bearing; the shape looks fussier than a
 * string concat because each case means something different.
 *
 * - **`parentPath === ''`** returns the child UNCHANGED, so the result stays
 *   RELATIVE: `('', 'about')` is `'about'`, not `'/about'`. A layout group's
 *   inner Router matches its children relative to itself, which is why
 *   `define-routes.tsx` keeps a separate `here` and `hereAbsolute`. Making this
 *   absolute silently breaks nested routing.
 * - **`childPath === ''`** is a bare-grouping or index child contributing no
 *   segment of its own, so the parent passes through without a trailing slash.
 * - **`parentPath === '/'`** joins against the root without doubling the
 *   separator, and accepts a child that ALREADY starts with `/`. That last case
 *   looks unreachable (`defineRoutes` rejects a nested child path starting with
 *   `/`) but is not: `collectRouteViolations` resets the parent path to `''`
 *   under a root grouping, so those children are validated as top-level, where
 *   a leading slash is legal. `defineRoutes([{ path: '/', children: [{ path:
 *   'x' }, { path: '/y' }] }])` flattens to `['/x', '/y']` because of it.
 */
export function joinRoutePath(parentPath: string, childPath: string): string {
  if (parentPath === '') return childPath;
  if (childPath === '') return parentPath;
  if (parentPath === '/') {
    return childPath.startsWith('/') ? childPath : '/' + childPath;
  }
  return parentPath + '/' + childPath;
}

/**
 * The longest directory prefix common to every key, used as the base a content
 * route's slug is taken relative to. Returns `''` when the keys share no
 * directory, and always ends at a `/` so a partial segment is never treated as
 * a directory.
 */
export function commonDirPrefix(keys: readonly string[]): string {
  if (keys.length === 0) return '';
  let prefix = keys[0];
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i];
    let j = 0;
    while (j < prefix.length && j < k.length && prefix[j] === k[j]) j++;
    prefix = prefix.slice(0, j);
    if (prefix === '') break;
  }
  const lastSlash = prefix.lastIndexOf('/');
  return lastSlash === -1 ? '' : prefix.slice(0, lastSlash + 1);
}

/**
 * The default slug for a content-route module key: strip the base prefix, the
 * final extension, and a trailing `index` segment. The `index` strip takes the
 * preceding separator with it, so `docs/guide/index.mdx` under base `docs/`
 * becomes `guide`, and `docs/index.mdx` becomes `''` (the base's own route).
 */
export function defaultSlug(key: string, base: string): string {
  let s = key.startsWith(base) ? key.slice(base.length) : key;
  s = s.replace(/\.[^./]+$/, '');
  s = s.replace(/(^|\/)index$/, '');
  return s;
}
