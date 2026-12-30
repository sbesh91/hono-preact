# Router surface and re-exported types

Covers items 3.1 and 3.2 of #451. Ships in v0.16.0.

## Intent

The public API names nothing that belongs to the installed router, so the
router can change version or be replaced without a breaking release.

Non-goals: Preact 11 support (#379), and any change to route matching,
navigation or loading.

## Router

- `defineRoutes` and `Routes` are the only way to declare and mount routes. The
  router component, its route element and its lazy loader are private to
  `packages/iso/src/internal/`.
- `useLocation()` returns exactly `{ url, path, searchParams }`.
- `useNavigate()` is the only public way to navigate from code. The framework
  reaches the router's own function through the internal `useRouterNavigate()`.

## Location type

`RouteLocation { path, searchParams, pathParams }` is exported. It types a
view's props, `useRoute()`, `ctx.location` in loaders, actions and middleware,
and the `location` option of `prefetch`.

## Types and values from other packages

| Export | Position |
|---|---|
| `@preact/signals` primitives, `Signal`, `ReadonlySignal` | Part of our API, because the data hooks return signals. The package stays a dependency of `hono-preact`: a second copy in an app breaks rendering. A breaking change in it ships as a breaking release of ours. |
| `StandardSchemaV1` | Exported. A shared spec with its version in the name, used in our signatures. |
| `RedirectStatusCode` | Exported from hono, a peer, and used by `redirect()`. |
| `ContentfulStatusCode` | Not exported. No public signature uses it. |

## Upgrade

The v0.16 release notes list each removed name and its replacement.
