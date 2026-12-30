# Head tags and `Link` headers

Covers item 4.1 of #451. Ships in v0.16.0.

## Intent

An app adds to the document head and to the `Link` response header with general
primitives. `AppConfig` has no key for a head feature, so a new one needs no new
config.

Non-goals: changing the hints the framework sends for its own scripts and
stylesheets (#270), and web app manifests (#340).

## Approach

- **A tag on every page** goes in `<Head>` in the root `Layout`, which renders
  only on the server. Speculation rules are such a tag, so the app owns which
  links prefetch, how eagerly, and which links opt out.
- **A tag a page sets** uses `useLink`, `useMeta` and `useTitle`.
- **A `Link` header** is set with `setLink(c, link)`.
- `AppConfig` holds `use`.

## `setLink`

```ts
setLink(c: Context, link: LinkOptions & { href: string }): void
```

- Exported from `hono-preact/server`. It works wherever there is a Hono
  context: app-level `use`, a route's `use`, or `src/api.ts`.
- `link` is the object `useLink` takes, with `href` required.
- Each call appends to the header.
- Characters in `href` that a header cannot carry, or that would end the URL,
  are percent-encoded. An already encoded URL is unchanged.
- The framework caps its own `modulepreload` entries so the whole `Link` header
  stays inside its 12 KB budget, counting what is already set.

A header is sent only for links passed to `setLink`. A CDN can store `Link`
headers and replay them to other visitors as 103 Early Hints, so a per-user or
signed URL does not belong in one. The docs say so.

Middleware calls `setLink` inside `defineServerMiddleware`. The build strips
that call from the browser bundle by name, so the body and its imports stay on
the server.
