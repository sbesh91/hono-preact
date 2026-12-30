# {{name}}

A [hono-preact](https://framework.sbesh.com) app, scaffolded for Cloudflare Workers.

## Develop

```bash
{{run}} dev
```

The Cloudflare adapter runs your worker inside workerd via `@cloudflare/vite-plugin`, so development mirrors production.

## Build

```bash
{{run}} build
```

Outputs:

- `dist/client/` static assets, served from Cloudflare's CDN
- `dist/<name>/` the Worker bundle (hyphens in `wrangler.jsonc`'s `name` become underscores)

## Deploy

```bash
{{run}} build
{{run}} deploy
```

Build first: `wrangler deploy` uploads the Worker and assets the build wrote to `dist/`.

## Learn more

- [Quick Start](https://framework.sbesh.com/docs/quick-start)
- [Composing Hono Middleware](https://framework.sbesh.com/docs/hono-middleware)
- [Build & Deploy](https://framework.sbesh.com/docs/deployment)
