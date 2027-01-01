# hono-preact

A small full-stack framework. Hono on the edge, Preact in the browser, manifest driven routes, typed RPC, streaming everywhere.

[**Docs**](https://framework.sbesh.com/docs) · [**Demo**](https://framework.sbesh.com/demo) · [**GitHub**](https://github.com/sbesh91/hono-preact)

[![Lighthouse Performance](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/sbesh91/hono-preact/metrics/lighthouse-badge.json)](https://framework.sbesh.com)

## What it is

`hono-preact` is a single-package framework that pairs Hono (the server that handles requests on Cloudflare Workers or Node) with Preact (the renderer in the browser). Routes are declared in code, not inferred from a folder tree, and loaders, actions, guards, and forms are typed end-to-end.

Four files are the core of every project.

## Quick start

The fastest way to start is the scaffolder. Run it with no arguments for the
interactive wizard, or pass a directory:

```bash
npm create hono-preact
# or: pnpm create hono-preact my-app
```

The wizard picks the adapter (Cloudflare Workers or Node), optional
features such as `hono-preact-ui` components, and whether to install and init
git. For scripting, every prompt has a flag (`--adapter`, `--with ui`,
`--no-install`, `--no-git`, `--yes`); with npm, pass tool flags after `--`
(`npm create hono-preact my-app -- --adapter node`). pnpm, yarn, and bun forward
them directly.

Full CLI reference: [Docs · CLI](https://framework.sbesh.com/docs/cli).

## What a project looks like

The core of a scaffolded app is four files:

```ts
// vite.config.ts
import { honoPreact } from 'hono-preact/vite';
import { cloudflareAdapter } from 'hono-preact/adapter-cloudflare';
import { defineConfig } from 'vite';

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

```tsx
// src/pages/home.tsx
export default function Home() {
  return <h1>Hello</h1>;
}
```

```tsx
// src/Layout.tsx
import { ClientScript, Head } from 'hono-preact';
import type { ComponentChildren } from 'preact';
export default function Layout({ children }: { children: ComponentChildren }) {
  return (
    <html>
      <Head defaultTitle="hono-preact" />
      <body>
        <main id="app">{children}</main>
        <ClientScript />
      </body>
    </html>
  );
}
```

Full walkthrough: [Docs · Quick start](https://framework.sbesh.com/docs/quick-start).

## Manual install

Adding hono-preact to an existing project instead of scaffolding a new one:

```bash
pnpm add hono-preact hono preact
pnpm add -D vite
```

For Cloudflare Workers, also add the two packages its adapter uses:

```bash
pnpm add -D @cloudflare/vite-plugin wrangler
```

## Status

`v0.15.0`. Pre-1.0; expect changes between minor versions.

## License

[MIT](./LICENSE)
