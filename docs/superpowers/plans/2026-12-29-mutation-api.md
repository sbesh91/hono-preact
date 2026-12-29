# Mutation API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Configure a mutation once, on `useAction`, and have `<Form>` and `useOptimistic` build on the value it returns.

**Architecture:** `useAction` owns one submission pipeline and registers its internals in a `WeakMap` keyed by its stable `mutate` function. `<Form>` submits through those internals, and `useOptimistic` subscribes to the submissions they announce. PR 1 changes the mutation API; PR 2 takes the private fields off `ActionRef`.

**Tech Stack:** TypeScript 6, Preact, `@preact/signals`, Vitest 4, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-29-mutation-api-design.md`

## Global Constraints

- No new dependency and no new public export.
- The Vite plugin's action stub and the wire format do not change.
- `action.ts` must not import from `optimistic.ts` or `form.tsx`, and must not reference view transitions.
- No inline casts where a type predicate or reshaped type works. One cast is allowed, in the `WeakMap` accessor.
- No em-dashes in prose, comments or commit messages.
- Docs describe what is, with no "previously" or "replaces". The release notes are the exception.
- PR 1 branch: `feat/mutation-design-451`. PR 2 branch: `feat/action-ref-private-451`, from `origin/main` after PR 1 merges.
- Pushing, opening PRs and merging need the user's go-ahead.

## Verification

"Static checks" means these, started together once the framework build finishes:

`pnpm api:check` · `pnpm format:check` · `pnpm typecheck` · `pnpm typecheck:tests` · `pnpm test:types`

Each task ends with the static checks and `pnpm test` green. Run `pnpm api:report` in any task that changes a public type and commit the result with it. When a docs code fence stops compiling, fix that fence in the same task; prose waits for Task 5.

Before a mutation check edits source, copy the file aside and restore from the copy.

## Review Focus

- Submitting an invalid form: the focused field keeps focus, because the fieldset never locks. (Task 2)
- Pressing Enter twice while an async schema is validating: one request. (Task 2)
- `<Form action={editing ? update : create}>`: the submission goes to the action shown now, and the other action's field errors are gone. (Task 2)
- `onSuccess` closes the dialog that holds the form, and the form also has `reset`: no error is thrown. (Task 2)
- A callback that throws: the optimistic entry has already settled or reverted, and the form unlocks. (Task 4)

---

## PR 1: the mutation API

### Task 1: One submission pipeline inside `useAction`

**Files:**
- Create: `packages/iso/src/internal/action-internals.ts`
- Modify: `packages/iso/src/action.ts`
- Test: `packages/iso/src/__tests__/action-internals.test.tsx`

**Interfaces:**
- Produces, from `action-internals.ts`:

```ts
export type Submission<TPayload> = {
  readonly id: number;
  readonly payload: TPayload;
};
export type SubmissionListener<TPayload> = {
  begin(submission: Submission<TPayload>): void;
  end(id: number, outcome: 'settled' | 'reverted'): void;
  /** Runs the whole group of `end` calls, e.g. inside a view transition. */
  wrapEnd?(run: () => void): void;
};
export type ActionInternals<TPayload, TResult, TDenyData> = {
  readonly module: string;
  readonly action: string;
  readonly schema: StandardSchemaV1<unknown, TPayload> | undefined;
  inFlight(): readonly Submission<TPayload>[];
  subscribe(listener: SubmissionListener<TPayload>): () => void;
  submit(
    payload: TPayload,
    opts?: { signal?: AbortSignal; body?: FormData; onStart?: () => void }
  ): Promise<MutateResult<TResult, TDenyData>>;
};
export function registerActionInternals(mutate, internals): void;
export function getActionInternals(mutate): ActionInternals; // throws if absent
```

The getters read the current stub and options, so a hook whose stub changes reports the new one. The internals object is stable for the life of the hook.

- [ ] **Step 1: Write the failing tests** in `action-internals.test.tsx`:
  - `mutate and submit announce the same submission`: a listener sees `begin` with the payload, then `end(id, 'settled')` on success.
  - One case each for deny, error, timeout, malformed and unmount abort: `end(id, 'reverted')`. A same-origin redirect and a stream that closes without a result: `'settled'`.
  - `a schema rejection announces nothing and does not call onStart`.
  - `inFlight lists running submissions only`.
  - `end calls are grouped`: two listeners, the first with `wrapEnd`; it is called once and both `end` calls run inside it.
  - `submit sends the given FormData unchanged`: two files under one name arrive as two entries, with `__module` and `__action` set.
  - `pending stays true until the last overlapping submission finishes`.
  - `getActionInternals(() => {})` throws a message containing `useAction`.
- [ ] **Step 2: Run** `pnpm exec vitest run action-internals`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement.** Move the body of `mutate` into `submit`; `mutate(payload, opts)` calls it. `begin` runs before the user's `onMutate`. Derive `pending` from the in-flight count. On success record the result, end the submission, run `onSuccess`, then invalidate; on failure record, end, set `error` unless aborted, run `onError`. A listener's `wrapEnd` wraps the grouped `end` calls; without one they run directly.
- [ ] **Step 4: Run** `pnpm exec vitest run action`. Expected: PASS, with existing action tests unchanged except any that assert `pending` clears after the first of two submissions.
- [ ] **Step 5: Static checks, `pnpm test`, commit** `feat: give useAction one submission pipeline (#451)`.

### Task 2: `<Form>` submits through the action

**Files:**
- Modify: `packages/iso/src/form.tsx`, `packages/iso/src/optimistic-action.ts`
- Delete: `packages/iso/src/internal/optimistic-brand.ts` and `packages/iso/src/internal/__tests__/optimistic-brand-leaf.test.ts`
- Modify: `apps/site/src/components/demo/NewTaskDialog.tsx`, `apps/site/src/pages/demo/task.tsx`
- Test: `form.test.tsx`, `form-validation.test.tsx`, `form-schema.test-d.ts`, `field-errors-granularity.test.tsx`, `sync-unmount-teardown.test.tsx`, `use-form-status.test-d.ts`, `element-props.test-d.ts`; `packages/server/src/__tests__/pe-form-no-js.integration.test.ts`
- Create: `packages/iso/src/__tests__/submission-parity.test.tsx`

**Interfaces:**
- Consumes: `getActionInternals`, `submit` with `body` and `onStart`.
- Produces: `FormProps.action: ActionRef<TPayload, TResult, never> | UseActionResult<TPayload, TResult, TDenyData>` and `FormProps.reset?: boolean | (keyof TPayload & string)[]`. `onSuccess`, `onError`, `invalidate` and `schema` are not props.

- [ ] **Step 1: Write the parity table** in `submission-parity.test.tsx`: outcomes `success`, `redirect`, `cross-origin redirect`, `deny`, `error`, `timeout`, `malformed`, `aborted`, each run through `mutate` and through `<Form action={hookValue}>`. For each outcome assert that both routes give the same `onSuccess` and `onError` call counts, `invalidate` calls, `error?.message`, `data`, `pending` and `useActionResult` value.
- [ ] **Step 2: Write the form tests:**
  - `a stub submits with no options`.
  - `reset={['title']} resets only title`, including a checkbox and a select; `reset` resets all; a denied submission resets nothing.
  - `only the submitting form locks` and `only the submitting form shows field errors`, with two forms on one hook value and again with two forms on one stub.
  - `a parent-owned submission survives the form unmounting`; `a stub form aborts on unmount`.
  - `a malformed response keeps the typed values`, with `location.reload` never called.
  - `the server render of a hook value has the module and action inputs`, and the no-JS deny re-render shows the field error.
  - `an invalid submit never disables the fieldset`.
  - `submitting twice during async validation sends one request`.
  - `switching the action submits to the new one and drops the old field errors`.
  - `closing in onSuccess with reset set does not throw`.
  - Type tests: `reset={['nope']}` and `<Form onSuccess>` are errors; a streaming stub is an error; a hook value for a streaming action is accepted.
- [ ] **Step 3: Run** `pnpm exec vitest run form submission-parity`. Expected: FAIL.
- [ ] **Step 4: Implement.** `Form` chooses between two inner components on `'mutate' in action`: the stub one calls `useAction(stub)` and renders the other with the result. The shared one keeps field errors, live revalidation (using `internals.schema`) and locking, and submits with `{ body: fd, onStart }`. Field errors come from this form's last result, seeded from `ActionResultContext` for the no-JS render. Remove the brand from `useOptimisticAction`'s result; its `mutate` already identifies it.
- [ ] **Step 5: Migrate the demo.** `NewTaskDialog` and the comment form move `schema`, `invalidate` and callbacks onto their hook; `reset` stays on the form. `login.tsx` keeps its stub.
- [ ] **Step 6: Run** the same vitest command, then `pnpm test:integration`. Expected: PASS.
- [ ] **Step 7: Static checks, `pnpm test`, commit** `feat!: submit forms through useAction (#451)`.

### Task 3: `useOptimistic` follows an action

**Files:**
- Modify: `packages/iso/src/optimistic.ts`, `packages/iso/src/index.ts`, `packages/iso/src/internal.ts`, `packages/iso/src/internal/loader-data-provider.tsx` (comments naming the overlay)
- Delete: `packages/iso/src/optimistic-action.ts`, `packages/iso/src/internal/optimistic-overlay.tsx`, and the tests that cover only them: `optimistic-action-transition.test.ts`, `optimistic-overlay.test.tsx`, `optimistic-overlay-usedata.mutcheck.test.tsx`, `overlay-reprovision-identity.test.tsx`
- Modify: `Board.tsx`, `task.tsx`, the comment in `project-board.server.ts`
- Test: every `optimistic*.test*` in `packages/iso/src/__tests__`, `use-optimistic.test-d.ts`, `reactive-capture.test.tsx`, `loader-data-provider-dedupe.test.tsx`, `internal-surface.test.ts`, `internal.test.ts`, `packages/hono-preact/__tests__/exports.test.ts`

**Interfaces:**
- Consumes: `subscribe`, `inFlight`, `wrapEnd`.
- Produces: `useOptimistic(action, base, apply, options?)` as in the spec, returning `ReadonlySignal<TBase>`.

- [ ] **Step 1: Port the existing behavior tests** to the new signature before deleting anything. Keep every assertion about unstable `base`, inline `apply`, queue tracking, settle races, host re-renders and server rendering. For each deleted file, list its assertions and confirm each is covered elsewhere or was only about the deleted feature.
- [ ] **Step 2: Add the new tests:**
  - `the first of two overlapping submissions fails`: `['x','a','b']` becomes `['x','b']`.
  - `a base change keeps an active entry and drops a settled one`.
  - `two projections in different components both update`.
  - `a projection mounted mid-flight includes the running submission`, and one that unmounts and remounts mid-flight shows the entry once.
  - `a projection can be the base of another`.
  - `one outcome starts one view transition` with two `transition: true` projections.
  - `a changed action drops the old action's entries`.
  - Type tests: `apply`'s payload is inferred from the action with no annotation, and the result is `ReadonlySignal<TBase>`.
- [ ] **Step 3: Run** `pnpm exec vitest run optimistic`. Expected: FAIL.
- [ ] **Step 4: Implement.** Keep the queue, `shallowEqual` base check and `retainEquivalent` output as they are. Replace `addOptimistic` with a layout-effect subscription that seeds from `inFlight()`. `runWithTransition` becomes the listener's `wrapEnd`, present only when `transition` is on.
- [ ] **Step 5: Migrate the demo.** In `Board.tsx`, `visibleTasks = useOptimistic(del, patched.value, (current, p) => current.filter((t) => t.id !== p.taskId), { transition: true })`, and `doRemove` keeps only its toasts. In `task.tsx`, status and comments each use `useAction` plus `useOptimistic`.
- [ ] **Step 6: Run** the same vitest command. Expected: PASS. Mutation check: drop the `inFlight()` seed and confirm the mid-flight test fails.
- [ ] **Step 7: Static checks, `pnpm test`, commit** `feat!: drive optimistic state from the action (#451)`.

### Task 4: One options shape

**Files:**
- Modify: `packages/iso/src/action.ts`, `packages/iso/src/index.ts`
- Modify: `apps/site/src/pages/demo/projects-shell.tsx`, `task.tsx`, `apps/site/src/components/demo/mutate-failure-message.ts` if its parameter type needs it
- Test: `action.test.tsx`, `action-cancellation.test.tsx`, `use-action-callbacks.test-d.ts`, `submission-parity.test.tsx`

**Interfaces:**
- Produces: `UseActionOptions<TPayload, TResult, TChunk = never, TDenyData = unknown>` exactly as in the spec; one signature for `useAction` and one for `ActionRef.useAction`.

- [ ] **Step 1: Write the failing tests:**
  - `onSuccess and onError receive their own payload` with two overlapping submissions that finish out of order.
  - `onError receives the arm mutate resolves to`, by reference, for `deny`, `error` and `aborted`.
  - `onMutate runs after validation and before fetch`, and its return value is ignored.
  - `a throwing onSuccess leaves the entry settled and the form unlocked`; the same for `onError` with a reverted entry.
  - Type tests: `(err) => err.kind` infers with no annotation; `deny.data` has the action's deny type; a wrapper hook can forward `UseActionOptions`.
- [ ] **Step 2: Run** `pnpm exec vitest run action submission-parity`. Expected: FAIL.
- [ ] **Step 3: Implement**, deleting `UseActionWithMutate`, `UseActionWithoutMutate`, the overloads and the `Callbacks` union.
- [ ] **Step 4: Migrate the demo.** `task.tsx` and `projects-shell.tsx` show `mutateFailureMessage(failure)`; both ignore `aborted`.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Static checks, `pnpm test`, commit** `feat!: give mutation callbacks the payload and failure (#451)`.

### Task 5: Docs, templates and release notes

**Files:**
- Modify in `apps/site/src/pages/docs/`: `actions.mdx`, `optimistic-ui.mdx`, `validation.mdx`, `streaming.mdx`, `reloading.mdx`, `view-transitions.mdx`, `signals.mdx`, `structure.mdx`, `quick-start.mdx`, `loaders.mdx`, `middleware.mdx`, `csrf.mdx`, `index.mdx`, `rooms.mdx` where they show the changed API; `__tests__/type-members-known-gaps.json`
- Modify: `apps/site/src/components/home/chapters/ChapterMutations.tsx`, `packages/create-hono-preact/templates/agents/AGENTS.md`, `templates/agents/skills/add-an-action.md`, `docs/superpowers/specs/2026-12-28-v0.16-release-notes.md`

- [ ] **Step 1: Read** `apps/site/BRAND.md`, then rewrite `optimistic-ui.mdx` around `useAction` plus `useOptimistic`. Include the three patterns the spec names: one action for opposing updates, app-owned state for an undo window, and keeping a failed item for retry.
- [ ] **Step 2: Update the other pages,** the snippet and the scaffolder files. State in `validation.mdx` that a schema passed to `useAction` ships to the browser.
- [ ] **Step 3: Write the release notes:** a "Breaking" section with before and after code for `useOptimisticAction`, the `useOptimistic` handle, `<Form>` props, `onError` and `onMutate`, and `OptimisticOverlay`; and the five behavior changes from the spec.
- [ ] **Step 4: Check** that `grep -rnE "useOptimisticAction|OptimisticOverlay|OptimisticHandle|hono-preact/internal"` over `apps/site/src/pages/docs` and `packages/create-hono-preact/templates` returns nothing that teaches a removed API or an internal import.
- [ ] **Step 5: Run** `pnpm gen:agents-corpus`, `pnpm --filter site build`, static checks and `pnpm test`. Commit `docs: describe the mutation API (#451)`.

### Task 6: Whole-branch checks

- [ ] **Step 1: Size.** Run `scripts/measure-framework-size.mjs` on `origin/main` and on the branch. The `useAction` probe must not contain optimistic or form code; explain any growth.
- [ ] **Step 2: Browser.** Against the built site: move a card, delete with undo, change a status as a user who may not, post a comment, and create a task with an empty title and then a valid one. Repeat login with JavaScript disabled. No console errors.
- [ ] **Step 3: Run all ten pre-push steps and `pnpm test:smoke`.**
- [ ] **Step 4: Final whole-branch review,** then ask before pushing.

## PR 2: `ActionRef` private fields

### Task 7: Take the private fields off `ActionRef`

**Files:**
- Create: `packages/iso/src/internal/action-ref.ts`
- Modify: `packages/iso/src/action.ts`, `infer.ts`, `form.tsx`, `use-action-result.ts`, `use-form-status.ts`, `server-caller.ts`, `internal/use-stub-key.ts`, `internal/action-result-store.ts`, `internal/form-submit-store.ts`
- Test: `packages/iso/src/__tests__/internal-action-ref.test.ts`, the existing inference and `deny-typing` type tests

**Interfaces:**
- Produces: `InternalActionRef<TPayload, TResult, TChunk, TDenyData>` (`ActionRef` plus `__module: string` and `__action: string`) and `toInternalActionRef(ref)`, following `internal/loader-ref.ts`.

- [ ] **Step 1: Write the failing tests:** `'__module'`, `'__action'` and `'__phantom'` are not `keyof ActionRef`; `InferActionPayload`, `InferActionResult` and `InferActionChunk` resolve the authored types, including a `Date` result; `useAction(notAnAction)` from untyped code throws an error naming `defineAction`; a stub the plugin never processed still reads as "no match" in `useFormStatus` and `useActionResult`.
- [ ] **Step 2: Run** `pnpm exec vitest run internal-action-ref` and `pnpm test:types`. Expected: FAIL.
- [ ] **Step 3: Implement.** Key the inference tuple by a `declare const` unique symbol that is not exported. Convert once, where a ref enters a hook. `toInternalActionRef` accepts both runtime shapes: the client's stub object and the server's function.
- [ ] **Step 4: Run** all ten pre-push steps and smoke, `pnpm api:report`, and add the removal to the release notes. Commit `feat!: hide ActionRef's private fields (#451)`.
