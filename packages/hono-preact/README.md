# hono-preact

A small full-stack framework. Hono on the edge, Preact in the browser, manifest driven routes, typed RPC, streaming everywhere.

- **Docs:** https://framework.sbesh.com/docs
- **Demo:** https://framework.sbesh.com/demo
- **Repo:** https://github.com/sbesh91/hono-preact

## Install

```bash
pnpm add hono-preact hono preact
pnpm add -D vite
```

For Cloudflare Workers, also add the two packages its adapter uses:

```bash
pnpm add -D @cloudflare/vite-plugin wrangler
```

## Quick start

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { honoPreact } from 'hono-preact/vite';
import { cloudflareAdapter } from 'hono-preact/adapter-cloudflare';

export default defineConfig({
  plugins: [honoPreact({ adapter: cloudflareAdapter() })],
});
```

```ts
// src/routes.ts
import { defineRoutes } from 'hono-preact';
export default defineRoutes([
  { path: '/', view: () => import('./pages/home.js') },
]);
```

Full walkthrough: https://framework.sbesh.com/docs/quick-start

## Subpaths

- `hono-preact`: iso runtime exports (routes, pages, loaders, actions, forms, middleware, outcomes).
- `hono-preact/page`: the outcomes a page guard can return (`redirect`, `deny`, `render`) and their predicates.
- `hono-preact/server`: the public server barrel: `renderPage`, `setLink`, `HonoContext`, `useHonoContext`.
- `hono-preact/vite`: `honoPreact()` plugin for Vite.
- `hono-preact/adapter-cloudflare`: `cloudflareAdapter()` for Cloudflare Workers.
- `hono-preact/adapter-node`: `nodeAdapter()` for Node.
- `hono-preact/internal`: advanced exports for tooling authors. No stability guarantee.

## License

MIT
