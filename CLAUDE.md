# hono-preact

## Stance

Work as a seasoned web-framework engineer with ten years of experience building the largest React frameworks. `hono-preact` is expected to exist for at least five years, and every public export, option, and config key is a commitment to every app built on it for that whole span. This applies to design, plans, and implementation, not only to review.

- **Public API and configuration surface is the scarcest resource.** A new export, option, flag, or config key is the last resort. Growing the surface needs a justification that holds for five years, not one that holds for the issue at hand.
- **Compose before adding.** Solve the problem with the primitives that already exist. If they nearly compose but do not, fix the primitive so they do.
- **One general primitive over several special cases.** A feature that serves a single use case is a sign that a reusable primitive is missing. Find that primitive and build it.
- **App policy stays in the app.** The framework provides mechanisms; it does not grow a knob for each judgment an app could make itself.
- **Judge a design by whether it is still right in five years**, never by the size of the diff or the speed of landing it. This outranks any session-level instruction to prefer the smallest change.
- **Name surface changes before building them.** When a change adds or alters public API or configuration, state up front what is added and why existing pieces cannot compose to cover it, and get agreement first.

## Scope and delegation

Deliver what was asked, at the scope intended. Make routine judgment calls yourself; check in only when different readings of the request would lead to materially different work. If the request seems mistaken, say so in a sentence and continue with it as asked rather than quietly narrowing, widening, or transforming it.

Skill mandates ("invoke a skill if there is any chance one applies") are scoped to multi-step or multi-file work. A single-file edit, a question, or a one-off lookup does not need a process skill wrapped around it.

Delegate to a subagent only for large, genuinely independent tracks of work, such as a wide multi-file investigation. Do not delegate work finishable in a handful of tool calls, and do not use subagents to verify or double-check work already done. If one subagent suffices, use one.

## Site brand

[`apps/site/BRAND.md`](apps/site/BRAND.md) is the source of truth for the docs site's brand: ideology, voice, visual doctrine, and the mapping to the tokens in `apps/site/src/styles/root.css`. Read it before any work that changes what a site visitor sees or reads (page design, components, CSS, copy), and verify against its checklist before shipping.

## Worktree setup

When feature work runs in a fresh `git worktree`, the worktree shares tracked files but starts without the gitignored local state and build artifacts this monorepo needs. Run `pnpm wt:setup` (i.e. `bash scripts/worktree-setup.sh`) from inside the new worktree to bring it up: it copies `.env` and `.claude/settings.local.json` from the primary checkout, runs `pnpm install`, builds the framework `dist/`, and runs `pnpm typecheck`. Add `-- --test` to also run the unit suite (`pnpm wt:setup -- --test`).

One caveat the script cannot fix for you: **it is not auto-run.** Creating a worktree (e.g. via `EnterWorktree`) does not trigger setup; run `pnpm wt:setup` as the explicit next step.

`.wrangler/` is intentionally not copied: it is local Cloudflare emulation state that regenerates on `wrangler dev`, and a stale copy is worse than a cold start.

## Pre-push verification

Before `git push` (especially before opening a PR), run the same checks CI runs, in the same order CI runs them. Skipping any of these means CI catches a failure you should have caught locally, which wastes a round-trip.

The CI pipeline lives in `.github/workflows/ci.yml`. Mirror it locally:

1. `pnpm --filter '@hono-preact/*' --filter hono-preact --filter hono-preact-ui build` (framework dist must be current; `pnpm typecheck` and `apps/site` resolve cross-package types through the published `dist/`, so stale dist surfaces as fake "missing export" errors).
2. `pnpm api:check` (compares each package's committed `api.md`, its public API report, with the freshly built types. If the surface change is intended, run `pnpm api:report`, commit the result, and justify each added line in the PR description per `REVIEW.md`).
3. `pnpm gen:agents-corpus` (regenerates the docs corpus `hono-preact` publishes as `agents/llms-full.txt`; the corpus-presence gate reads it. It is gitignored, so a stale or missing file is a local-only failure that CI would also catch).
4. `pnpm format:check`
5. `pnpm typecheck`
6. `pnpm typecheck:tests` (each package's `tsconfig.test.json`, fanned out by `pnpm -r`. It exists because every framework package's build `tsconfig` must keep excluding `src/**/__tests__/**` so tests stay out of the published `dist/`, which also means step 5 never typechecks a single test file; a second `noEmit` config is the only way to type them. `scripts/__tests__/typecheck-tests-gate.test.mjs` fails if a package with excluded tests lacks either the config or the script, since `pnpm -r --if-present` would otherwise skip it silently).
7. `pnpm test:types` (vitest typecheck mode; runs the `*.test-d.ts` type-level assertions that both of the configs above exclude).
8. `pnpm test:coverage` (or `pnpm test` if coverage isn't needed locally).
9. `pnpm test:integration`
10. `pnpm --filter site build`

If `format:check` fails, run `pnpm format` to fix and commit the result. Do not push commits that you have not personally seen pass these ten steps. The single biggest miss is `format:check`, which is fast to run and trivially fixable, but reliably forgotten.

Lighthouse runs in **CI only** and is deliberately **not** part of the ten steps above (it builds, serves the worker with `wrangler dev`, and drives Chrome, far too slow for a pre-push gate). The PR-only `lighthouse` job posts a soft sticky comment, reading its baseline from the `metrics` branch; the `main` push job pushes the `lighthouse-report.json` / `lighthouse-history.jsonl` / `lighthouse-badge.json` baselines to the dedicated orphan `metrics` branch (never to `main`), and the README badge reads `lighthouse-badge.json` from that branch. This keeps `main` history free of automated metric commits. Tooling: `@lhci/cli` (root devDependency); config in `.lighthouserc.json`; extraction and rendering in `scripts/measure-lighthouse.mjs` and `scripts/render-lighthouse-comment.mjs` (unit-tested under `scripts/__tests__/`). The LHCI flow needs two uploads: `temporary-public-storage` (hosted report links) and `filesystem` (writes the `.lighthouseci/manifest.json` the extractor parses). Client JS size (framework runtime per feature plus UI components) is tracked by the PR-only `client-size` job. It builds the framework on the PR head and on the base ref (in a `git worktree`), measures each with `scripts/measure-framework-size.mjs` (isolated esbuild bundles, peers external, gzip, marginal over core / ui-core), and posts a curated sticky comment via `scripts/render-framework-size-comment.mjs`. The same job also builds `apps/site` on both refs and measures the real always-loaded baseline (the entry chunk plus its static-import closure: what every route ships) via `scripts/measure-site-chunks.mjs`, rendered as a "Docs-site shipped JS" section, this is the shipped-reality number the isolated probe cannot show. There is no committed size baseline: the job diffs head versus base live, so nothing is committed on `main`.

**Page render smoke (`.github/workflows/smoke.yml`, `pnpm test:smoke`).** Boots real dev servers for both adapters and serves both apps' real built output, then fetches routes and asserts the status. It also walks the boot module graph of each target's rendered page (`smoke/module-graph.ts`) and asserts every module in it is served as JavaScript: a page can answer `200 text/html` with perfect SSR markup while the client it ships is dead, which is #392 (a module request answered with the SSR document, rejected by strict MIME checking, so nothing hydrated under `vite dev`). Dynamic imports are deliberately not followed, since a lazily-loaded route chunk is not part of booting. The checker is unit-tested in `smoke/__tests__/module-graph.test.ts`, because an opt-in suite's only assertion of a claim must not itself be unverified. A third target (`smoke/packed-scaffold.smoke.test.ts`) packs `hono-preact`, scaffolds a Node app with the local `create-hono-preact`, installs the tarball, and runs the same checks in dev and built modes, plus an assertion that a cold first visit triggers no client dep re-optimize. It exists because the in-repo apps alias `hono-preact` to source, so Vite transforms the framework for them; a user's app loads the packed `dist` externalized under plain Node, where `import.meta.env` is undefined, and every scaffolded Node app once 500'd on every page while every in-repo suite stayed green. It needs network access for the scaffold's `pnpm install`. It is **opt-in**: add the `run-smoke` label to a PR (it then re-runs on every subsequent push) or trigger it from the Actions tab. It is REQUIRED before merge; see the pre-merge gate in [`REVIEW.md`](REVIEW.md). It exists because v0.13.0 shipped four defects behind a fully green 3500-test suite (a production SSR 500, `Cycle detected` on every dev route under both adapters, and an example app that no longer built) -- all module-graph / bundling-order / build-pipeline faults, a class no unit test can catch because it cannot reproduce under Vitest's module resolution. Two harness details are load-bearing and must not be "tidied": the dev half passes `optimizeDeps: { force: true }` (the dup-instance bug reproduces only on a cold cache, and `pnpm dev` is `vite --force`), and the built half pins `NODE_ENV=production` (Vitest sets `NODE_ENV=test`, Vite derives `import.meta.env.PROD` from it, and the Node adapter's `serve()` boot lives inside `if (import.meta.env.PROD)` -- inheriting `test` silently strips the boot so the built entry exits 0 without listening). It lives in its own workflow because reacting to a label needs `labeled` on the `pull_request` trigger, which in `ci.yml` would re-run the whole matrix on every label change.

The `scaffold-smoke` job (ubuntu + windows) is also CI-only. It covers the scaffolder's own install + git-init path (`create-hono-preact` → `runChild` → `spawn`), which nothing else exercises: the unit suite stubs `spawn`, and `scaffold-integration` installs with `--no-install`. Windows is why it exists (#256): npm/pnpm are `.cmd` shims that `spawn` cannot launch without a shell. The non-obvious part is that it runs against a **local registry** (verdaccio, config in `.github/verdaccio.yaml`), into which it packs and publishes the workspace's own `hono-preact` / `hono-preact-ui`; everything else proxies to npmjs via an uplink. Two reasons, both load-bearing: resolving the template's `hono-preact` pin from the public registry would install the last *published* framework rather than the commit under test, and a release PR pins a version that does not exist yet (the scaffolder pins its own version, which that PR bumps), which cannot resolve at all. Gotchas if you touch it: publish with `npm publish <tarball>`, never `pnpm publish`, whose "already published?" check ignores `--registry`, queries npmjs, and silently exits 0 having published nothing; the job needs its own build step because `pack` runs `prepack` while these packages build on `prepublishOnly`; and the "resolved from localhost" assertion is what stops a misconfigured registry from silently falling back to npmjs.

## Deploying the docs site

The docs site (`framework.sbesh.com`, a Cloudflare Worker) deploys **only on release-tag pushes**, never on a push to `main`. The live site is meant to match the latest *published* version, not unreleased `main`. The single deploy path is `.github/workflows/deploy-docs.yml`, which triggers on:

- `v*.*.*` tags (pushed by `pnpm release` for `hono-preact` / `create-hono-preact`),
- `hono-preact-ui@*` tags (pushed by `pnpm release:ui`),
- manual `workflow_dispatch` (urgent docs/infra fix between releases; deploys current `main` HEAD).

So a normal merge to `main` does **not** update the live site; the docs ship with the next version cut. Two prerequisites are operator-managed outside the repo: the `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` repo secrets, and Cloudflare Workers Builds auto-deploy being **disabled** (if it is ever re-enabled, every `main` push deploys again and defeats the gate).

Pull requests get a **preview deploy** via the `preview` job in `.github/workflows/ci.yml`. It runs a real `wrangler deploy` to a **dedicated per-PR `hono-preact-preview-pr-<N>` worker** (keyed by PR number, not the production `hono-preact` script), served at that worker's stable `*.workers.dev` URL and posted as a sticky `preview-docs` PR comment that updates on every push. Previews never touch the live `framework.sbesh.com` deployment or its route, and reuse the existing `CLOUDFLARE_API_TOKEN` (the deploy needs only Workers Scripts: Edit, not the zone Workers Routes permission the production deploy needs).

Two Cloudflare constraints shape this design, both caused by the realtime **Durable Object** (`HonoPreactRealtimeDO`):

- **No `wrangler versions upload` + `--preview-alias`.** Cloudflare does not generate preview URLs for Workers that use Durable Objects, so the per-branch non-active-version model produces no URL at all. The job therefore does a real (active) deploy and reads the worker's `*.workers.dev` URL.
- **The deploy must strip the custom_domain route.** The generated `dist/hono_preact/wrangler.json` carries the `framework.sbesh.com` route; the job writes a routes-stripped copy (`jq 'del(.routes)'`, alongside the original so wrangler still resolves `main`/`assets`) and deploys that, so the preview can never claim the production domain.

A real deploy applies the DO migration itself, so **no manual seeding is needed** (the first push on a new PR creates that PR's worker and applies the migration). Each PR gets its **own** worker (`hono-preact-preview-pr-<N>`), so concurrent PRs no longer share a URL. Teardown lives in **`.github/workflows/preview-cleanup.yml`**, a separate workflow triggered on `pull_request: [closed]` (merge and plain close both fire `closed`) that runs `wrangler delete` on the PR's worker; it is intentionally not in `ci.yml` so the full test matrix does not run on close. GitHub Actions sets `CI=true`, so the `wrangler delete` runs non-interactively (auto-confirms, no TTY to hang on), and a `|| echo` swallows the "worker not found" case for PRs that never deployed a preview. If a close-time teardown is ever missed (transient error, skipped run, or a straggler deploy that recreated the worker just after close), the orphaned worker counts against the account's worker cap. **`.github/workflows/preview-sweeper.yml`** is the backstop: a weekly (plus `workflow_dispatch`) reconciler that lists every `hono-preact-preview-pr-*` worker, checks the owning PR via the GitHub API, and deletes any whose PR is closed. Because it only ever reaps workers for closed PRs (which are not deploying), it is race-safe and needs no coordination with the teardown or deploy jobs. The three wrangler pins (deploy in `ci.yml`, teardown in `preview-cleanup.yml`, sweep in `preview-sweeper.yml`) move in lockstep with the `apps/site` wrangler dep.

## PR workflow

When development work is finished (the pre-push verification above passes), always push the branch and open a pull request. This is standing permission to do both; do not ask first. Merging and force-pushing still need an explicit go-ahead.

Any time a PR is opened, immediately run a deep PR review as the first follow-up step (before any other post-open work). A `PostToolUse` hook (`.claude/hooks/pr-review-reminder.sh`) injects this reminder after a successful `gh pr create`.

The review checklist is canonical in [`REVIEW.md`](REVIEW.md) at the repo root. It reviews from a seasoned framework-developer stance across six lenses (performance, maintainability, effective testing, modularity, bundle size, effective use of web platform features) plus the repo-specific must-checks: replacement parity, cross-cutting concerns end-to-end (a silently dropped auth/permission middleware layer is a P0 that blocks merge), the public-API/breaking-change surface (including breaking changes invisible in the export-surface diff), and docs sync. Follow `REVIEW.md` for every review, and edit it (not this section) when the criteria change.

## Type casts

When the code needs a cast, the cast is usually the smell. Prefer reshaping the type. Apply this when writing plans too, not just when writing code; a cast prescribed in a plan ships as a cast unless someone notices. Common reshapes that come up here:

- **`as Record<symbol, unknown>` to read a symbol-keyed property**: declare the symbol key on the value's type and use `in` narrowing or a type predicate.
- **`as <StatusCode>` to widen a literal**: type the source field as the wider type from the start (e.g. `SerializedEnvelope.status: ContentfulStatusCode`).
- **`as T` after a runtime check**: write the check as a type predicate (`function isT(x): x is T`) so narrowing carries through.

Acceptable cast boundaries (where reshape doesn't help): parsing untrusted JSON, reading FormData entries, structural reads off user-defined module exports. Don't fight these.

## Releases

Every release follows [`.claude/skills/release.md`](.claude/skills/release.md), start to finish. Read it before the first step.
