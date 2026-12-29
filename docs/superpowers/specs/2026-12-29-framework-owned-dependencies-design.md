# Framework-owned dependencies (#455 items 1.1 to 1.3)

## Intent

A scaffolded app's `package.json` lives in a user's repository for years. It lists only what the app itself uses, and `hono-preact` owns the libraries it integrates, so upgrading `hono-preact` upgrades them.

## Goals

- A scaffolded app depends on `hono-preact`, `preact`, `hono`, `vite` and `typescript`, plus `@cloudflare/vite-plugin` and `wrangler` on Cloudflare (the app runs `wrangler` itself).
- Apps install, typecheck and build with npm, pnpm, Yarn and Bun.
- Route props and hooks keep the names `searchParams` and `pathParams`.
- No new public export or option.

## Design

**Dependencies of `hono-preact`:** `preact-iso ^2.12.2`, `hoofd`, `preact-render-to-string`, `@hono/node-server ^1.19.14`, `@hono/node-ws 1.3.1`, and `@babel/core ^7`. They leave its peer dependencies.

- `@hono/node-ws` is exact because 1.3.2 requires `@hono/node-server` 2.
- `@babel/core` is a peer of `@preact/preset-vite`; Yarn Plug'n'Play refuses to load the preset unless `hono-preact` provides it.
- `preact-iso` comes from npm. A git dependency is not viable here: pnpm 11 rejects one nested inside a package, and Yarn 4 blocks git sources by default.

**Router adapter:** `packages/iso/src/internal/router.ts` is the only module that imports the `preact-iso` router. It maps `query` and `params` to `searchParams` and `pathParams`, and caches each mapped object so callers can compare by identity. `ViewProps` is declared there, and its three fields are documented. It URL-encodes the static segments of each pattern (`toUrlPattern`), and the server's pattern matcher uses the same function, so `/docs/café` matches at every nesting level.

**Server render:** `renderPage` calls `renderToStringAsync` directly. The `prerender` helper in `preact-iso` appends a `<script type="isodata">` tag to every document.

**Location provider:** `<Routes>` mounts the `LocationProvider`, unless it already sits inside one. The generated client entry, the server entry and custom client entries render `<Routes>` alone.

**Node runtime:** the Node adapter's generated modules import `serve`, `serveStatic` and `createNodeWebSocket` from `hono-preact/server/internal/node`, a framework-private entry like the existing Cloudflare one. An app under pnpm cannot resolve the underlying packages by name.

**Vite config:** `preact-iso` leaves `resolve.dedupe` and the client scan module.

## Breaking changes

- An app that imports `preact-iso` directly gets a second router with its own state. It imports from `hono-preact` instead.
- A custom client entry drops its `LocationProvider`.
- Existing apps remove `preact-iso`, `hoofd`, `preact-render-to-string`, `@preact/preset-vite`, `@hono/node-server` and `@hono/node-ws` from `package.json`, unless they import them.

These ship in a minor release, with the steps in its release notes.

## Also updated

- Both READMEs, and the `vite-config`, `deployment` and CLI docs.
- Scaffold templates and their tests. The `preact-iso` pin test is deleted.
- Tests that assert generated imports, the dedupe list, the runtime entry's exports, and the size probe's externals.
- The packed-scaffold smoke test covers both adapters under npm and pnpm.

## Known limits

- Yarn 4 Plug'n'Play cannot build a Cloudflare app: `@cloudflare/vite-plugin` fails to build there with `ENOTDIR`. `nodeLinker: node-modules` works. The deployment docs say so.
- Cloudflare apps install the two Node packages without bundling them.

## Out of scope

The remaining items of #455, and the brief empty frame on a cold navigation from `/` to `/demo`.
