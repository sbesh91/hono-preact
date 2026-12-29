# Mutation API design

Covers items 1.1, 1.2, 1.6 and 2.4 of #451, and the `ActionRef` private fields
left over from section 2. Ships in v0.16.0.

## Intent

An app configures a mutation in one place, the `useAction` call. `<Form>` and
optimistic state both build on the value that call returns, so a submission
behaves the same however it starts.

Goals:

- One submission pipeline for `mutate()` and `<Form>`.
- Optimistic state that settles and reverts without wiring by the author.
- Fewer exports and fewer overloads.

Non-goals: a queue or retry policy, optimistic state for work that is not an
action, and any change to how the server runs actions.

## Public API

### `useAction`

```ts
type UseActionOptions<
  TPayload,
  TResult,
  TChunk = never,
  TDenyData = unknown,
> = {
  schema?: StandardSchemaV1<unknown, TPayload>;
  invalidate?: InvalidateInput;
  onChunk?: (chunk: Serialize<TChunk>) => void;
  onMutate?: (payload: TPayload) => void;
  onSuccess?: (data: Serialize<TResult>, payload: TPayload) => void;
  onError?: (
    failure: Extract<MutateResult<TResult, TDenyData>, { ok: false }>,
    payload: TPayload
  ) => void;
};
```

`useAction(stub, options?)` and `stub.useAction(options?)` have one signature
each. `UseActionResult` keeps `mutate`, `pending`, `error` and `data`.

- `onMutate` runs once per submission, after client validation passes and before
  the request.
- `onError` receives the failing arm that `mutate` resolves to: `deny`, `error`
  or `aborted`. It does not run when the client `schema` rejects the payload,
  because nothing was submitted.
- With a `schema`, callbacks and projections receive its output. The request
  carries the raw payload, which the server validates itself.
- A submission keeps the action and options it started with, even if a render
  changes them during validation. Unmounting during validation cancels it.
- `pending` is true while any submission from this hook is in flight.
- `error` and `data` describe the submission that finished last. `error` clears
  when a new submission starts, and a cancelled submission sets neither.

### `useOptimistic`

```ts
function useOptimistic<TPayload, TResult, TDenyData, TBase>(
  action: UseActionResult<TPayload, TResult, TDenyData>,
  base: TBase,
  apply: (current: TBase, payload: TPayload) => TBase,
  options?: { transition?: boolean }
): ReadonlySignal<TBase>;
```

The signal is `base` with `apply` folded over the action's submissions, oldest
first. `apply`'s payload type comes from the action.

| Submission outcome | Projection |
|---|---|
| success or same-origin redirect | the entry stays until the contents of `base` change |
| deny, error, aborted | the entry is removed |

- A streaming action's entry settles when `mutate` resolves successfully,
  including when the stream closes without a result.
- Several projections can follow one action, from any component that holds the
  hook value. One that mounts mid-flight includes the submissions still running.
- Projections compose: the signal's value can be the `base` of another. They
  apply in nesting order, not submission order. Actions that set opposite values
  on one field should be one action with the value in its payload. A new
  submission in the inner projection counts as a `base` change for the outer
  one, so it also drops the outer one's successful entries.
- `transition: true` wraps reverting in a view transition. The optimistic paint
  is never wrapped, and settling changes nothing on screen. One outcome starts at
  most one view transition, however many projections it updates.
- On the server the signal holds `base`.

### `<Form>`

```ts
action: ActionRef<TPayload, TResult, never> | UseActionResult<TPayload, TResult>;
reset?: boolean | (keyof TPayload & string)[];
```

`onSuccess`, `onError`, `invalidate` and `schema` are not props of `<Form>`.
Passing a stub is the same as passing `useAction(stub)`.

- `reset` runs after a successful submission, also when `onSuccess` switched the
  form to another action. `true` resets the whole form; an
  array resets the named fields.
- A form locks its fieldset while its own submission runs. Other forms using the
  same action stay enabled.
- A form shows the field errors of its own last submission. Live revalidation
  after the first submit uses the action's `schema`.
- A submission belongs to the component that called `useAction`. If that is the
  form's parent, unmounting the form does not cancel the request. A form given a
  stub owns its submissions and cancels them on unmount.

Without JavaScript the form posts as a normal multipart form and the server
validates it. The re-rendered page shows the field errors in every form for that
action, because the post does not identify which form sent it. An action that
streams needs JavaScript: the server answers a plain form post to it with 405.

### Schema

The author writes the schema once in a shared, non-`.server` module, and passes
it as `input` to `defineAction` and as `schema` to `useAction`. Naming it on the
client is the author's decision to ship the validator to the browser.

### Removed exports

`useOptimisticAction`, `UseOptimisticActionOptions`,
`UseOptimisticActionResult`, `OptimisticHandle`, `UseActionWithMutate`,
`UseActionWithoutMutate`, and `OptimisticOverlay` from `hono-preact/internal`.

`ActionRef` no longer declares `__module`, `__action` or `__phantom`. An
internal type carries the first two, following `InternalLoaderRef`. The
`InferActionPayload`, `InferActionResult` and `InferActionChunk` helpers keep working through a type-only key that is
not exported.

## Pipeline

`useAction` owns every submission. `<Form>` collects its `FormData`, derives the
payload with `collectFormData`, and hands both to the hook's internal submit,
which sends the `FormData` unchanged so repeated fields and multiple files
survive. `mutate(payload)` uses the same submit and picks JSON or multipart from
the payload.

On success, in order: record the result for `useActionResult`, settle the
projections, run `onSuccess`, apply `invalidate`, reset the form. On failure:
record the result unless the submission was cancelled, revert the projections,
set `error` unless cancelled, run `onError`. An error thrown by `onMutate` is a
failure too, because nothing was sent. An error thrown by `onSuccess` or
`onError` rejects `mutate`; the server has saved by the time `onSuccess` runs, so
`invalidate` still applies and no failure is reported. In every case `pending` clears and the form unlocks.

A response that is not an action envelope is an `error` for both callers. The
form keeps what the user typed.

`<Form>` and `useOptimistic` reach the hook's internals through a module-private
`WeakMap` keyed by the stable `mutate` function. The public type therefore has
no private fields, and a copied or spread hook value still works. An unknown
`mutate` throws an error naming `useAction`.

`useFormStatus` and `useActionResult` keep taking a stub and keep reporting on
every submission of that action.

## Behavior changes for existing apps

- `<Form>`: `onError` now runs for a deny and a cross-origin redirect.
- `<Form>`: a client schema failure is also visible through `useActionResult`
  and the hook's `error`.
- `<Form>`: a malformed response is reported as an error; the page does not
  reload.
- Sibling forms on one action no longer share field errors.
- `pending` stays true until the last overlapping submission finishes.

## Testing

- Each outcome (success, redirect, deny, error, timeout, malformed, aborted)
  runs through both `mutate` and `<Form>` in one table-driven test that expects
  the same callbacks, state and projection.
- Overlapping submissions where the first fails; two projections in different
  components; a projection mounted mid-flight; a base that changes while another
  submission is active.
- Two forms on one action: only the submitting form locks and shows errors.
- A dialog that closes in `onMutate` while its parent's request continues.
- Partial `reset`, repeated fields and multi-file inputs.
- Server render and no-JS post with a stub and with a hook value.
- Type tests: `apply` and callback payload inference, `reset` field names, and
  the inference helpers.
- In a real browser: the demo board, task page and new-task dialog.

The client-size report must not show growth in the `useAction` bundle from
optimistic or form code.

## Docs

Update the actions, optimistic UI, validation, streaming, reloading, view
transitions, signals and structure pages; the home page mutation snippet; the
scaffolder's `add-an-action` skill; and the v0.16 release notes with a migration
section. The optimistic UI page covers the shared-action pattern for opposing
updates, app-owned state for an undo window, and keeping a failed item for
retry. No user doc imports from `hono-preact/internal`.

## Out of scope

- 4.4: where the `transition` option lives across the API.
- 1.3: a single definition form for loaders and actions.
