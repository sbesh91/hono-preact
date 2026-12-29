# API surface baseline and private-surface removals

Design for steps 1 and 2 of #451: items 5.1, 2.1, 2.2 and 2.3.

## Goal

Every change to the public surface shows up as a reviewed diff, and
framework-private fields and build plumbing leave the public types before
v0.16.0 ships. v0.16.0 already carries a breaking change, so apps absorb these
removals in the same upgrade.

Two PRs, in order:

1. The API report.
2. The removals. The report's diff in this PR is the list of what was removed.

## PR 1: API report

`scripts/api-report.mjs` reads each published package's `exports` map, loads the
built `.d.ts` files with the TypeScript compiler the repo already installs, and
writes one committed file per package:

- `packages/hono-preact/api.md`
- `packages/ui/api.md`

Neither file is in its package's `files` list, so neither is published.

**Contents.** One section per public entry point (every `exports` key without
`/internal`), listing its exports sorted by name. Doc comments are stripped.

- A declaration of ours prints its full signature.
- A re-exported dependency prints its name, its original name when renamed, and
  its source package.
- A value exported with `export type` is marked `(type only)`.
- A type of ours that an exported signature reaches without being exported
  itself prints in a final "Reachable, not exported" section. There are 104 of
  these in `hono-preact`; `DefineLoaderOptions`, the subject of 2.1, is one.

**Commands.** `pnpm api:report` writes the files. `pnpm api:check` generates in
memory, exits 1 when a committed file differs, prints the first differing line,
and names the command that fixes it. A `dist/` that is missing or does not
resolve is an error that says to build first.

**CI.** `api:check` runs in the `Test` job right after the framework build,
since it reads `dist/`. The pre-push list in `CLAUDE.md` gains the same step in
the same position.

**Review rule.** In `REVIEW.md`, the public-API must-check starts from the
`api.md` diff. Each added line needs a justification in the PR description:
what it is for, and why existing primitives cannot compose to cover it.

**Test.** `scripts/__tests__/api-report.test.mjs` runs the generator over a small
fixture package and covers: a value, an overloaded function, a dependency
re-export, a reachable unexported type, an excluded `/internal` entry, and a
changed signature failing the check.

## PR 2: removals

All three removals are type and export changes. The objects `defineLoader`,
`defineAction` and `serverRoute` return keep their current runtime shape, and
the Vite plugin's output does not change.

That constraint protects auth. `packages/server/src/route-binding-guard.ts:755`
reads `__routeId` through an untyped cast, and a missing value reads as "not
route-bound", which skips the route's `use` chain with no error.

### 2.1 Option types

`DefineLoaderOptions` loses `__moduleKey`, `__loaderName`, `__routeId` and
`__routeBound`. `DefineActionOptions` loses `__module`, `__action` and
`__routeId`.

Internal option types extend the public ones with those fields. Only internal
constructors accept them: the existing `makeLoaderRef`, and a matching
`makeActionRef` holding the body of `defineAction`. The implementation
signatures of `defineLoader` and `defineAction`, which callers cannot see, also
accept them, because the Vite plugin injects the fields after typechecking.

Tests that build keyed loaders or actions by hand use the internal constructors,
exported from `hono-preact/internal`.

### 2.2 `LoaderRef`

The public interface is `useData`, `useError`, `invalidate`, `Boundary` and
`View`, plus one optional property keyed by an unexported symbol. That property
exists only in the type. It carries `T`, which `InferLoaderData` currently reads
through `fn`.

`InternalLoaderRef` extends `LoaderRef` with the remaining fields. One function,
`toInternalLoaderRef(ref)`, checks the runtime shape, narrows without a cast, and
throws a named error for a value that is not a loader ref. Every public function
that takes a ref (`prefetch`, `usePrefetch`, `NavLink`, `useAction`'s
`invalidate`, `createCaller`) converts through it once at its boundary. Its type
predicate replaces the two copies of `isLoaderRef` in `server-caller.ts` and
`internal/pre-resolve-route.ts`.

What apps use in place of the removed members:

| Removed read | Use |
|---|---|
| `loader.fn(ctx)` | `createCaller(c).call(loader)` |
| `loader.cache.invalidate()` | `loader.invalidate()` |
| `loader.cache.set(...)` to warm a location | `prefetch(loader, { url, route })` |
| `loader.cache.set(value, key)` with a value in hand | `prefetch(loader, { url, data })` |
| `loader.cache` to reset a loader in a test | `loader.invalidate()` |

`prefetch` also reads the cache, and fetches when it is empty.

The cache itself is internal: `createCache` and `LoaderCache` are not exported,
and neither loader options nor `PrefetchOptions` has a `cache` member. One cache
cannot serve two loaders, because entries are keyed by location only.

`PrefetchOptions` has a `data?: Serialize<T>` member. `prefetch` stores it under
the location's key in the browser without a request, replacing any cached value.
`undefined` fetches as usual, and `data` without a `url` or `location` throws,
because no page would read it.

The other members are configuration the author already wrote at the definition.

### 2.3 `hono-preact/vite`

The entry exports `honoPreact`, `HonoPreactAdapter`, `HonoPreactAdapterContext`,
`ClientAssets` and `ClientAssetSource`. The last two type the `assets` option.

The site's `server-exports-contract.test.ts` gets the validation plugin from the
array `honoPreact()` returns, by plugin name. The Vite package's own tests import
plugins from their source modules.

### Docs

- Pages that name individual plugins (`vite-config`, `structure`, `loaders`,
  `actions`, `deployment`, `quick-start`) describe the behavior and credit
  `honoPreact()`.
- `structure.mdx` drops `cache` from the `LoaderRef` member list.
- The v0.16 release notes gain one breaking-change entry covering 2.1 to 2.3,
  with the table above.
- The coverage-gate allowlist drops the 12 Vite names, and the scaffolder's
  `AGENTS.md` is checked for removed names.

### Tests

- Type tests: each removed option and member is an error on the public type, and
  `InferLoaderData` still resolves the authored type for single-value and
  streaming loaders.
- `toInternalLoaderRef` rejects a value that is not a loader ref.
- The existing route-binding and guard-parity suites pass with their assertions
  unchanged.
- The nine pre-push steps, plus `pnpm test:smoke`, which `REVIEW.md` requires
  before merge.

## Out of scope

- 2.4 (`OptimisticOverlay` in user docs). It is the documented way to project
  optimistic state through `loader.useData()`, so it moves with 1.1 and 1.2.
- `ActionRef.__module`, `__action` and `__phantom`. `<Form action>` and the
  action inference helpers read them, so they move with the mutation design.
- `hono-preact/internal` entry points, which carry no semver guarantee.
- Every other item in #451.
