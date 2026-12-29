# Framework-owned dependencies Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A scaffolded app lists only the packages it uses; `hono-preact` owns the rest.

**Architecture:** One internal adapter module wraps npm `preact-iso` 2.12.2 and keeps the framework's prop names. `<Routes>` mounts the location provider. Generated Node code reaches its runtime through a private `hono-preact` entry.

**Spec:** `docs/superpowers/specs/2026-12-29-framework-owned-dependencies-design.md`

## Global Constraints

- `@hono/node-ws` is exactly `1.3.1`; `@hono/node-server` is `^1.19.14`; `preact-iso` is `^2.12.2`.
- No new public export or option. Every existing name in `hono-preact` stays.
- Nothing is committed or pushed until the user says so.

## Review Focus

- A component placed directly under `<Router>` still receives `searchParams` and `pathParams` (Task 1).
- An app that still wraps `<Routes>` in a provider handles each link click once (Task 2).
- `useLocation()` and `useRoute()` return the same object across renders of one URL (Task 1).
- A pattern that does not match leaves `exec` returning `undefined` (Task 1).
- A custom client entry in a packed app typechecks, builds and boots (Task 4).

### Task 1: Router adapter

**Files:** `packages/iso/src/internal/router.ts`, `packages/iso/src/define-routes.tsx`, `packages/iso/src/internal/route-match.ts`; test `packages/iso/src/internal/__tests__/router.test.tsx`

**Produces:** `Router`, `Route`, `useLocation(): LocationHook`, `useRoute(): RouteHook`, `lazy`, `ErrorBoundary`, `LocationProvider`, `exec(url, pattern, props?: RouterProps): RouterProps | undefined`, `ViewProps`, `RouterProps`.

- [x] Tests: prop names through `<Route>` and through a bare child of `<Router>`; hook names and stable identity; `exec` match, wildcard `rest`, and no match.
- [x] Type `exec` precisely and delete the `matchPattern` cast in `define-routes.tsx`.
- [x] `Router` wraps a bare child in `Route`.

### Task 2: `<Routes>` owns the provider

**Files:** `packages/iso/src/define-routes.tsx`; test `packages/iso/src/__tests__/routes-location-provider.test.tsx`

- [x] Tests: `<Routes>` alone renders the current URL, and one link click makes one history entry; the same holds inside a `LocationProvider`.

### Task 3: Manifests and tests that state them

**Files:** the scaffold, vite, runtime-door, size-probe and hydrate tests; `scripts/size-probe-config.mjs`; `packages/vite/package.json`

- [x] The scaffold test pins the exact dependency list for each adapter.
- [x] `packages/vite` stops declaring the packages its generated code no longer imports.
- [x] Delete `preact-iso-pin.test.ts`; count the router's bytes in the size probe.

### Task 4: Packed-app smoke

**Files:** `smoke/packed-scaffold.smoke.test.ts`

- [x] Run Node and Cloudflare under npm and pnpm: install, typecheck, dev, build, serve. One cell uses a custom `clientEntry`.

### Task 5: Docs

**Files:** both READMEs, `vite-config.mdx`, `deployment.mdx`, `structure.mdx`, `routes.mdx`, `pages.mdx`, the v0.16 release notes, and the type-member pins

- [x] Remove the manual installs, document `ViewProps`, state the Yarn Plug'n'Play limit, add the breaking-change steps.

### Task 6: Verify

- [x] The nine CI steps, `pnpm test:smoke`, and a custom client entry in a real browser.
