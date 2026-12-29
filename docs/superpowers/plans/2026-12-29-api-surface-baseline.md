# API Surface Baseline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make every public API change a reviewed diff, then remove framework-private fields and build plumbing from the public types for v0.16.0.

**Architecture:** PR 1 adds a script that prints each package's public declarations from its built `.d.ts` files into a committed `api.md`, checked in CI. PR 2 narrows `LoaderRef`, the definition option types and the `hono-preact/vite` barrel; internal code reads the private fields through one conversion function.

**Tech Stack:** TypeScript 6 compiler API, Node ESM scripts, Vitest 4, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-29-api-surface-baseline-design.md`

## Global Constraints

- No new dependency.
- The objects `defineLoader`, `defineAction` and `serverRoute` return keep their current runtime shape. The Vite plugin's output does not change.
- No inline casts where a type predicate or reshaped type works.
- No em-dashes in prose, comments or commit messages.
- Docs describe what is, with no "previously" or "replaces". The release notes are the exception.
- PR 1 branch: `spec/api-surface-baseline-451` (holds the spec and this plan). PR 2 branch: `feat/private-surface-451`, from `origin/main` after PR 1 merges.
- Pushing and opening PRs needs the user's go-ahead.

## Verification

"Static checks" below means these, started together in one call once the build finishes:

`pnpm api:check` · `pnpm format:check` · `pnpm typecheck` · `pnpm typecheck:tests` · `pnpm test:types`

Run `pnpm test` and `pnpm test:integration` one after the other. The integration suite is kept out of the parallel pool because it boots real servers and fails when starved of CPU.

## Review Focus

- A `dist/` left over from an older build: `api:check` compares stale types. A missing `dist/` must error with the build command, and CI must run the check after the build. (Task 1)
- A public signature that reaches a private type through a second hop: it must still appear under "Reachable, not exported". (Task 1)
- A route-bound loader whose `__routeId` stops reaching the server: its route guards are skipped silently. (Task 3)
- `prefetch(notALoader)` from untyped code: an error that names the problem, not a `TypeError` deep in the cache. (Task 3)
- `InferLoaderData` on a loader returning a `Date`: it resolves the authored `Date`, not the serialized `string`. (Task 3)

---

## PR 1: API report

### Task 1: Report generator

**Files:**
- Create: `scripts/api-report.mjs`
- Create: `scripts/__tests__/api-report.test.mjs`
- Create (generated): `packages/hono-preact/api.md`, `packages/ui/api.md`
- Modify: `package.json` (scripts)

**Interfaces:**
- Produces: `generateReport(packageDir: string): string`; `firstDifference(committed: string, fresh: string): { line: number, committed: string, fresh: string } | null`. CLI: `node scripts/api-report.mjs [--check]` over `packages/hono-preact` and `packages/ui`.
- Produces: `pnpm api:report` and `pnpm api:check`.

- [ ] **Step 1: Write the failing tests.** Build a fixture package in a temp directory with a `package.json` `exports` map and hand-written `dist/*.d.ts`: `.` exports `declare const limit: number`, an overloaded `parse`, `export { dep } from 'some-dep'` (a stub under the fixture's `node_modules`), and `open(o: OpenOptions): void`, where the unexported `OpenOptions` has a field of the unexported type `Deep`. `./internal` exports `secret`.

```js
it('prints each overload', () =>
  expect(report.match(/function parse\(/g)).toHaveLength(2));
it('prints a value with its type', () =>
  expect(report).toContain('const limit: number'));
it('names a dependency re-export without its body', () => {
  expect(report).toContain("dep (re-export from 'some-dep')");
  expect(report).not.toContain('depBody');
});
it('lists unexported types reached through any number of hops', () => {
  const tail = report.split('## Reachable, not exported')[1];
  expect(tail).toContain('OpenOptions');
  expect(tail).toContain('Deep');
});
it('omits internal entry points', () => expect(report).not.toContain('secret'));
it('strips doc comments', () => expect(report).not.toContain('/**'));
it('is stable across runs', () =>
  expect(generateReport(dir)).toBe(report));
it('errors with the build command when dist is missing', () =>
  expect(() => generateReport(noDist)).toThrow(/build/));
it('reports the first differing line', () => {
  expect(firstDifference('a\nb', 'a\nc')).toEqual({ line: 2, committed: 'b', fresh: 'c' });
  expect(firstDifference('a', 'a')).toBeNull();
});
```

- [ ] **Step 2:** Run `pnpm exec vitest run scripts/__tests__/api-report.test.mjs`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `scripts/api-report.mjs`.** One `ts.createProgram` per package over the `types` file of every `exports` key without `/internal`. For each entry, `checker.getExportsOfModule`, resolve aliases, sort by name with `<` (not `localeCompare`, which varies by machine locale), print declarations with `ts.createPrinter({ removeComments: true })`. Print a variable through its `VariableStatement`, so `const` survives. A declaration under a `node_modules` directory is a dependency. For reachability, walk identifiers in each printed declaration, follow symbols declared at the top level of the package's own `dist/`, and repeat until none are new. Format: `# <package name> public API`, `## <import path>` per entry, one `ts` fence per export.
- [ ] **Step 4:** Rerun Step 2's command. Expected: PASS.
- [ ] **Step 5:** Add the two scripts to `package.json`, run `pnpm api:report`, then `pnpm api:check` (exit 0). Read both files: `packages/hono-preact/api.md` must show `DefineLoaderOptions` under "Reachable, not exported" and `__moduleKey` inside it.
- [ ] **Step 6:** Confirm neither file is published: `npm pack --dry-run --json --ignore-scripts` in each package lists no `api.md`.
- [ ] **Step 7: Commit** `feat: generate a committed public API report (#451)`.

### Task 2: Gate and review rule

**Files:**
- Modify: `.github/workflows/ci.yml` (`Test` job, after "Build framework packages")
- Modify: `CLAUDE.md` (pre-push list), `REVIEW.md:178` and `:193`, `REVIEW.md:209`, `.claude/skills/release.md:81`

- [ ] **Step 1:** Add CI step `API report is current`, running `pnpm api:check`.
- [ ] **Step 2:** In `CLAUDE.md`, insert `pnpm api:check` as step 2 of the pre-push list and renumber, including the prose that says "step 4 never typechecks a single test file". Change "nine" to "ten" there and in the `REVIEW.md` and `release.md` lines above.
- [ ] **Step 3:** In `REVIEW.md`, open the "Public-API and breaking-change surface" item with: "Start from the `api.md` diff (`packages/hono-preact/api.md`, `packages/ui/api.md`). Each added line needs a justification in the PR description: what it is for, and why existing primitives cannot compose to cover it."
- [ ] **Step 4: Prove the gate fails.** Append a line to a copy-backed `packages/ui/api.md`, run `pnpm api:check` (exit 1, names the line and `pnpm api:report`), restore from the copy, run it again (exit 0).
- [ ] **Step 5:** Build, then static checks, then `pnpm test`, `pnpm test:integration`, `pnpm --filter site build`.
- [ ] **Step 6: Commit** `ci: fail when the public API report is out of date (#451)`. Ask to push and open PR 1.

---

## PR 2: Private-surface removals

### Task 3: Narrow the loader and action types

**Files:**
- Modify: `packages/iso/src/define-loader.ts`, `action.ts`, `server-route.ts`, `server-caller.ts`, `prefetch.ts`, `use-invalidate.ts`, `internal.ts`
- Modify: `packages/iso/src/internal/{loader.tsx,loader-readers.ts,loader-reload.ts,loader-runner.ts,loader-runner-server.ts,loader-stub.ts,pre-resolve-route.ts,use-loader-runner.tsx}`
- Test: `packages/iso/src/__tests__/define-loader.test-d.ts`, new `packages/iso/src/__tests__/internal-loader-ref.test.ts`
- Migrate: the test files `pnpm typecheck:tests` reports (37 in `iso`, 10 in `server`, 3 in `apps/site`)

**Interfaces:**
- Produces, in `define-loader.ts`:
  - `interface LoaderRef<T, Live extends boolean = false>`: `useData`, `useError`, `invalidate`, `Boundary`, `View`, and `readonly [LOADER_DATA]?: T`, where `declare const LOADER_DATA: unique symbol` is not exported.
  - `interface InternalLoaderRef<T, Live extends boolean = false> extends LoaderRef<T, Live>`: the 13 other current members, with their doc comments.
  - `type InternalLoaderOptions<T> = DefineLoaderOptions<T> & { __moduleKey?: string; __loaderName?: string; __routeId?: string; __routeBound?: boolean }`
  - `isInternalLoaderRef(value: unknown): value is InternalLoaderRef<unknown, boolean>`
  - `toInternalLoaderRef<T, Live extends boolean>(ref: LoaderRef<T, Live>): InternalLoaderRef<T, Live>`
  - `makeLoaderRef`, exported, with the same two overloads as `defineLoader` but taking `InternalLoaderOptions<T>` and returning `InternalLoaderRef`.
- Produces, in `action.ts`: `InternalActionOptions` (`DefineActionOptions` plus `__module?`, `__action?`, `__routeId?: string`) and `makeActionRef`, with `defineAction`'s overloads over `InternalActionOptions`.
- `internal.ts` exports `makeLoaderRef`, `makeActionRef`, `toInternalLoaderRef` and `InternalLoaderRef`. `index.ts` exports none of them.

- [ ] **Step 1: Write the failing type tests** in `define-loader.test-d.ts`.

```ts
type Row = { at: Date; n: number };
const single = defineLoader(async (): Promise<Row> => ({ at: new Date(), n: 1 }));
const stream = defineLoader(async function* (): AsyncGenerator<Row> {});
expectTypeOf<InferLoaderData<typeof single>>().toEqualTypeOf<Row>();
expectTypeOf<InferLoaderData<typeof stream>>().toEqualTypeOf<Row>();
expectTypeOf<Extract<keyof typeof single, string>>().toEqualTypeOf<
  'useData' | 'useError' | 'invalidate' | 'Boundary' | 'View'
>();
expectTypeOf<Extract<keyof DefineLoaderOptions<Row>, `__${string}`>>().toBeNever();
expectTypeOf<Extract<keyof DefineActionOptions, `__${string}`>>().toBeNever();
```

- [ ] **Step 2: Write the failing runtime tests** in `internal-loader-ref.test.ts`.

```ts
it('returns the same object for a loader ref', () => {
  const ref = defineLoader(async () => 1);
  expect(toInternalLoaderRef(ref)).toBe(ref);
});
it('names the problem when prefetch gets something else', async () => {
  // @ts-expect-error untyped callers can pass anything
  await expect(prefetch({})).rejects.toThrow(/not a loader/);
});
it('keeps the route id on the object the server guard reads', () => {
  const ref = serverRoute('/movies/:id').loader(async () => 1);
  expect(Object.entries(ref)).toContainEqual(['__routeId', '/movies/:id']);
});
```

- [ ] **Step 3:** Run `pnpm test:types` and `pnpm exec vitest run packages/iso/src/__tests__/internal-loader-ref.test.ts` together. Expected: both FAIL.
- [ ] **Step 4: Implement the types and constructors.** `defineLoader` and `defineAction` keep their public overloads and delegate; their implementation signatures take the internal option types, because the Vite plugin injects those fields after typechecking. `_defineRouteAction` calls `makeActionRef`. Error text: `hono-preact: expected a loader created by defineLoader() or serverRoute().loader(), but got a value that is not a loader.`
- [ ] **Step 5: Convert at the public boundaries.** `prefetch`, `useInvalidate`, `createCaller` and `Loader` (`internal/loader.tsx`) call the conversion once. Everything beneath takes `InternalLoaderRef`. `NavLink` and `usePrefetch` go through `prefetch`, so they need no change. `isInternalLoaderRef` replaces the local `isLoaderRef` in `server-caller.ts` and `pre-resolve-route.ts`.
- [ ] **Step 6: Migrate the tests.** A test that passes private options uses `makeLoaderRef` or `makeActionRef`; a test that reads private members wraps the ref in `toInternalLoaderRef`. Change no assertion.
- [ ] **Step 7:** Build, then `pnpm typecheck`, `pnpm typecheck:tests` and `pnpm test:types` together, then `pnpm test`. Expected: all pass. `git diff packages/server/src/__tests__/route-binding-guard.test.ts` is empty.
- [ ] **Step 8:** Run `pnpm api:report` and read the diff: removals only, apart from `LOADER_DATA`.
- [ ] **Step 9: Commit** `feat!: remove framework-private fields from loader and action types (#451)`.

### Task 4: Narrow `hono-preact/vite`

**Files:**
- Modify: `packages/vite/src/index.ts`
- Modify: `packages/vite/src/__tests__/{server-loader-validation-plugin,server-only-plugin,server-rooms-stub,server-sockets-stub}.test.ts`
- Modify: `apps/site/src/__tests__/server-exports-contract.test.ts`, `apps/site/src/pages/docs/__tests__/exports-coverage.test.ts`
- Test: new `packages/vite/src/__tests__/public-exports.test.ts`

- [ ] **Step 1: Write the failing test.**

```ts
import * as api from '../index.js';
it('exports honoPreact and nothing else at runtime', () =>
  expect(Object.keys(api)).toEqual(['honoPreact']));
```

- [ ] **Step 2:** Run it. Expected: FAIL, listing 13 names.
- [ ] **Step 3:** Reduce `index.ts` to `honoPreact` and the types `HonoPreactAdapter`, `HonoPreactAdapterContext`, `ClientAssets`, `ClientAssetSource`. Point the four plugin tests at their source modules.
- [ ] **Step 4:** In the site contract test, find the plugin named `server-loader-validation` in the array returned by `honoPreact({ adapter: { name: 'test', vitePlugins: () => [], wrapEntry: () => '' } })`, and throw if it is absent so the test cannot pass vacuously. Remove the 12 Vite names from `INTENTIONALLY_UNDOCUMENTED`.
- [ ] **Step 5:** Build, then run `pnpm typecheck`, `pnpm typecheck:tests` and `pnpm exec vitest run packages/vite apps/site/src/__tests__ apps/site/src/pages/docs/__tests__/exports-coverage.test.ts` together. Expected: PASS.
- [ ] **Step 6:** `pnpm api:report`, then **commit** `feat!: export only honoPreact and its option types from hono-preact/vite (#451)`.

### Task 5: Docs, release notes and full verification

**Files:**
- Modify: `apps/site/src/pages/docs/{vite-config,structure,loaders,actions,deployment,quick-start}.mdx`
- Modify: `apps/site/src/pages/docs/__tests__/type-members-known-gaps.json`
- Modify: `docs/superpowers/specs/2026-12-28-v0.16-release-notes.md`, `REVIEW.md:128`

- [ ] **Step 1:** Read `apps/site/BRAND.md`. Reword each plugin mention in the six pages as behavior of `honoPreact()`. Remove the `__moduleKey`, `__loaderName` and `__id` internals from `quick-start.mdx:140`, and `cache` from the `LoaderRef` members at `structure.mdx:65`. `rg "(serverOnly|serverLoaderValidation|moduleKey|guardStrip|clientShim)Plugin" apps/site/src/pages/docs -g '*.mdx'` must return nothing.
- [ ] **Step 2:** Drop the removed `LoaderRef.*` rows from both lists in the known-gaps JSON.
- [ ] **Step 3:** Add one breaking-change entry to the v0.16 notes, "Breaking: private fields and build plumbing leave the public types", with the spec's replacement table and the five names `hono-preact/vite` exports. In `REVIEW.md:128`, name the check instead of the plugin.
- [ ] **Step 4:** Build and run `pnpm gen:agents-corpus`, then static checks alongside `pnpm --filter site build`, then `pnpm test`, `pnpm test:integration` and `pnpm test:smoke` in turn.
- [ ] **Step 5:** Check the edited docs pages in a browser.
- [ ] **Step 6: Commit** `docs: describe the narrowed public surface (#451)`. Ask to push and open PR 2.
