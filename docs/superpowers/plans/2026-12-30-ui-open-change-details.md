# Open-Change Details Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every overlay root in `hono-preact-ui` reports why it wants to open or close, and a controlled root can reliably refuse.

**Architecture:** `useControllableState` forwards extra setter arguments to `onChange`, so each root's `setOpen(open, details)` reaches `onOpenChange` unchanged. Hooks that detect a request (`useDismiss`, `useSafeArea`) hand over the DOM event. Dialog and Combobox get the extra work that makes a refusal hold.

**Tech Stack:** TypeScript, Preact, Vitest with happy-dom and `@testing-library/preact`, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-30-ui-open-change-details-design.md`

## Global Constraints

- Branch `feat/ui-close-reasons-454`. Pushing, opening the PR and merging need the user's go-ahead.
- Public surface changes are exactly the spec's "Surface changes" table. No new dependency.
- `onOpenChange={setOpen}` keeps compiling on every root.
- Every `setOpen` in a component context has type `SetOpen`; no call omits `details`.
- No inline casts. No em-dashes in prose, comments or commit messages.
- Docs describe what is, with no "previously" or "replaces".
- No version bump here; the release PR does that.
- Run tests from the repo root: `pnpm exec vitest run <path>`. `pnpm --filter <pkg> test` runs nothing.
- Commit messages end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

**Task gate**, run before each commit:

`pnpm --filter hono-preact-ui build && pnpm api:report && pnpm format && pnpm typecheck && pnpm typecheck:tests && pnpm exec vitest run packages/ui`

Commit the `packages/ui/api.md` changes with the task that caused them.

## Review Focus

- Escape pressed to cancel an IME composition in a dialog field: the dialog gets no close request. (Task 2)
- Escape in a Dialog nested inside another Dialog: only the inner one is asked. (Task 2)
- The app refuses, awaits a confirmation, then sets `open` to false after a forced native close: the dialog ends closed. (Task 2)
- A focus-opened Tooltip that is already closed when its trigger blurs, or already open when the hover delay ends: no request. (Task 3)
- A Combobox refuses a Tab close, then the user picks an option: the input shows the picked label. (Task 6)

---

### Task 1: Types and hooks

**Files:**
- Create: `packages/ui/src/open-change.ts`, `packages/ui/src/__tests__/open-change-helpers.ts`, `packages/ui/src/__tests__/open-change.test-d.tsx`
- Modify: `packages/ui/src/{dismiss-stack,use-dismiss,use-safe-area,use-controllable-state,index}.ts`
- Modify: `apps/site/src/components/docs/UseDismissDemo.tsx`, `apps/site/src/pages/docs/components/{use-dismiss,use-safe-area,use-controllable-state}.mdx`
- Test: `packages/ui/src/__tests__/{dismiss-stack,dismiss-stack-tree}.test.ts`, `use-dismiss.test.tsx`, `use-controllable-state.test.ts`, `tooltip-safe-area.test.tsx`

**Interfaces, produces:**

```ts
// open-change.ts
export type OpenChangeReason = /* the ten literals, in the spec's order */;
export interface OpenChangeDetails { reason: OpenChangeReason; event: Event }
export type SetOpen = (open: boolean, details: OpenChangeDetails) => void; // internal

// use-controllable-state.ts
function useControllableState<T, Details extends unknown[] = []>(opts: {
  value?: T; defaultValue: T; onChange?: (value: T, ...details: Details) => void;
}): [T, (next: T, ...details: Details) => void];

// use-dismiss.ts and DismissLayer
onDismiss: (details: OpenChangeDetails) => void;
// use-safe-area.ts
onClose: (event: PointerEvent) => void;

// __tests__/open-change-helpers.ts
// Each onOpenChange call as [open, reason].
export function requests(fn: Mock): [boolean, OpenChangeReason][];
```

`index.ts` exports `OpenChangeReason` and `OpenChangeDetails`, and no longer exports `DismissReason`. `DismissReason` in `toast-store.ts` is unrelated and stays.

- [ ] **Step 1: Write failing tests**
  - `dismiss-stack.test.ts`: "marks the Escape it handles as handled": with one layer, dispatch a cancelable Escape `event`; `event.defaultPrevented` is `true` and `onDismiss` was called with `{ reason: 'escape', event }`. With only an `escape: false` layer, `defaultPrevented` is `false`.
  - Same file: an outside `pointerdown` calls `onDismiss` with `{ reason: 'outside-press', event }` and is not prevented.
  - `use-controllable-state.test.ts`: "forwards extra setter arguments to onChange": `useControllableState<boolean, [string]>`, then `setValue(true, 'why')`; `onChange` was called with `(true, 'why')`.
  - `open-change.test-d.tsx`: `declare const setOpen: (open: boolean) => void;` is assignable to `DialogRootProps['onOpenChange']`; `useControllableState<boolean>` returns a setter of type `(next: boolean) => void`.
- [ ] **Step 2:** Run the two test files. Expected: the new tests fail.
- [ ] **Step 3: Implement.** The stack calls `event.preventDefault()` only for the Escape it routes to a layer. In `useSafeArea`, the event passed to `onClose` is the `pointermove` or `pointerleave` that armed the grace timer.
- [ ] **Step 4:** Update existing assertions on `'escape'` and `'outside-press'` arguments to `expect.objectContaining({ reason })`.
- [ ] **Step 5:** `UseDismissDemo` stores `details.reason` in `OpenChangeReason | null` state. Update the signature and options table on the three hook pages. On `use-dismiss.mdx`, define `OpenChangeDetails` and list the two reasons the hook reports.
- [ ] **Step 6:** Task gate, plus `pnpm test:types`. Expected: pass.
- [ ] **Step 7:** Commit `feat(ui)!: carry open-change details through the overlay hooks (#454)`.

### Task 2: Dialog

**Files:**
- Modify: `packages/ui/src/dialog/{dialog.tsx,context.ts}`
- Test: `packages/ui/src/__tests__/{dialog-popup,dialog-close,dialog-trigger}.test.tsx`

**Interfaces:**
- Consumes: Task 1's types, `useControllableState<boolean, [OpenChangeDetails]>`, `requests`.
- Produces: `DialogRootProps.onOpenChange?: (open: boolean, details: OpenChangeDetails) => void`, written inline so `api.md` shows it. Every later root uses the same line. `closeOnBackdropClick` is gone.

- [ ] **Step 1: Write failing tests.** `Refusing` is a `DialogRoot open` whose `onOpenChange` is a spy that changes nothing.
  - Reasons, one test each: Trigger click gives `[[true, 'trigger']]`; Close click `[[false, 'close-button']]`; backdrop click `[[false, 'outside-press']]`; Escape keydown in the popup `[[false, 'escape']]` with the event prevented; a cancelable `cancel` event `[[false, 'escape']]` with the event prevented; a bare `close` event `[[false, 'native-close']]`.
  - "asks once and reopens after a forced close": on `Refusing`, remove the `open` attribute, dispatch `cancel` with `cancelable: false`, then `close`. Requests are `[[false, 'escape']]` and `showModal` was called twice.
  - "reopens after a refused form submit": the same with only `close`; `showModal` twice.
  - "closes when the app agrees later": after the forced close, rerender with `open={false}`; the dialog ends with `data-state="closed"` and no `open` attribute.
  - "leaves Escape to the IME": Escape keydown with `isComposing: true` gives no request.
  - "asks only the inner dialog": nested open Dialogs, Escape inside the inner popup; the outer spy is not called.
  - "lets onKeyDown on the Popup claim Escape": a passed `onKeyDown` that calls `preventDefault()` gives no request.
  - Delete the `closeOnBackdropClick={false}` test and drop the prop from the `Basic` fixture.
- [ ] **Step 2:** Run the three files. Expected: new tests fail.
- [ ] **Step 3: Implement in `DialogPopup`.**
  - Keydown is the element's `onKeyDown` prop: call the app's handler first, return if `defaultPrevented` or `isComposing`, then handle Escape.
  - `cancel`: if not cancelable, remember it in a ref and return. Otherwise prevent it and request `escape`.
  - `close`: return if `openRef.current` is false. Request with `escape` if a forced cancel was remembered, else `native-close`; clear the ref; bump a `useReducer` counter.
  - Add that counter to the deps of the `showModal` layout effect. Batching makes the effect see the app's answer: an accepted close arrives as `open === false`.
- [ ] **Step 4:** Update the existing `toHaveBeenCalledWith(false)` assertion to use `requests`.
- [ ] **Step 5:** Remove the `closeOnBackdropClick` row from `apps/site/src/pages/docs/components/dialog.mdx`.
- [ ] **Step 6:** Task gate. Expected: pass.
- [ ] **Step 7:** Commit `feat(ui)!: Dialog reports why it closes and stays open when refused (#454)`.

### Task 3: Popover and Tooltip

**Files:**
- Modify: `packages/ui/src/popover/{popover.tsx,context.ts}`, `packages/ui/src/tooltip/{tooltip.tsx,context.ts}`
- Test: `packages/ui/src/__tests__/{popover-popup,popover-parts,tooltip-trigger,tooltip-popup,tooltip-safe-area}.test.tsx`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces, in the Tooltip context: `setOpenImmediate: SetOpen`, `scheduleOpen: (event: Event) => void`.

- [ ] **Step 1: Write failing tests**
  - Popover: Trigger click opens and closes with `trigger`; Close gives `close-button`; Escape `escape`; outside press `outside-press`.
  - Tooltip: hover after the delay `[[true, 'hover']]`, with `details.event.type === 'pointerenter'`; focus `[[true, 'focus']]`; blur `[[false, 'focus']]`; Escape `[[false, 'escape']]`; leaving the safe area `[[false, 'hover']]`.
  - "makes no request when already in that state": focus, Escape, then blur gives `[[true, 'focus'], [false, 'escape']]`; focus, then hover past the delay gives `[[true, 'focus']]`.
  - `popover-popup.test.tsx`, "Escape asks only the popover inside a dialog": Popover open inside a Dialog, cancelable Escape keydown from inside the popover; the Popover gets `[[false, 'escape']]`, the Dialog spy is not called, and the event is prevented.
- [ ] **Step 2:** Run them. Expected: new tests fail.
- [ ] **Step 3: Implement.** In `TooltipRoot`, one function that both the timer and `setOpenImmediate` use skips a request equal to the current `open`, read from a ref.
- [ ] **Step 4:** Update the older `toHaveBeenCalledWith(true | false)` assertions to `requests`.
- [ ] **Step 5:** Task gate. Expected: pass.
- [ ] **Step 6:** Commit `feat(ui)!: Popover and Tooltip report open-change reasons (#454)`.

### Task 4: Menu, Submenu, ContextMenu

**Files:**
- Modify: `packages/ui/src/menu/{menu.tsx,submenu.tsx,use-menu-core.ts,context.ts}`, `packages/ui/src/context-menu/context-menu.tsx`
- Test: `packages/ui/src/__tests__/{menu-trigger,menu-item,menu-checkable,menu-navigation-dom,menu-submenu,menu-submenu-safe-area,context-menu}.test.tsx`

**Interfaces, produces in `MenuContextValue`:** `setOpen: SetOpen`, `closeAll: (details: OpenChangeDetails) => void`, `openAt?: (event: MouseEvent) => void` (reads `clientX` and `clientY` itself). `SubmenuContextValue.scheduleOpen: (event: Event) => void`.

- [ ] **Step 1: Write failing tests**
  - Menu: trigger click, and ArrowDown, ArrowUp, Enter and Space on the trigger, give `trigger`; choosing an Item, CheckboxItem or RadioItem gives `item-select` with the click event, not the synthetic `menu-select`; Tab `focus`; Escape `escape`; outside press `outside-press`.
  - Submenu: click and ArrowRight `trigger`; hover past the delay `[[true, 'hover']]`; leaving the safe area `[[false, 'hover']]`; ArrowLeft `[[false, 'arrow-key']]`.
  - Choosing an item in a Submenu asks the root Menu with `item-select`.
  - ContextMenu: the `contextmenu` event gives `[[true, 'trigger']]`.
- [ ] **Step 2:** Run them. Expected: new tests fail.
- [ ] **Step 3: Implement.** `activate` in the three item parts takes the click event. ArrowLeft keeps moving focus to the submenu trigger whatever the app decides.
- [ ] **Step 4:** Update the older call assertions to `requests`.
- [ ] **Step 5:** Task gate. Expected: pass.
- [ ] **Step 6:** Commit `feat(ui)!: menus report open-change reasons (#454)`.

### Task 5: Selection core and Select

**Files:**
- Modify: `packages/ui/src/listbox/selection.ts`, `packages/ui/src/select/{select.tsx,context.ts}`, `packages/ui/src/combobox/combobox.tsx`
- Modify: `apps/site/src/components/docs/UseListboxSelectionExample.tsx`, `apps/site/src/pages/docs/components/use-listbox-selection.mdx`
- Test: `packages/ui/src/__tests__/{listbox-selection,select-trigger,select-option,select-nav}.test.tsx`

**Interfaces, produces:** `UseListboxSelectionOptions` without `setOpen`; `toggle(optionValue: unknown): void` only changes values. `selectOption` and `createOption` in the Combobox context no longer close; `ComboboxOption` does, after committing, when `!ctx.multiple`.

- [ ] **Step 1: Write failing tests**
  - Select: trigger click and ArrowDown `trigger`; choosing an option in single mode `[[false, 'item-select']]` and in multiple mode no request; Tab `focus`; outside press `outside-press`.
  - "asks once on Escape": Escape on the open trigger gives exactly `[[false, 'escape']]`.
  - Remove `setOpen` and the `open` readout from the `listbox-selection.test.tsx` fixture, along with assertions on it.
- [ ] **Step 2:** Run them. Expected: new tests fail, with two calls on Escape.
- [ ] **Step 3: Implement.** Keep the Escape branch in `SelectTrigger`: it still runs when no `SelectPopup` has registered a layer.
- [ ] **Step 4:** Drop `setOpen` from the site example and the docs options table; the `toggle` row reads "Select or deselect a value."
- [ ] **Step 5:** Task gate. Expected: pass, including the existing Combobox tests.
- [ ] **Step 6:** Commit `feat(ui)!: Select reports open-change reasons; selection no longer closes the popup (#454)`.

### Task 6: Combobox

**Files:**
- Modify: `packages/ui/src/combobox/{combobox.tsx,context.ts}`
- Test: `packages/ui/src/__tests__/{combobox-input,combobox-controls,combobox-anchor-focus,combobox-option}.test.tsx`

**Interfaces, consumes:** Tasks 1 and 5.

- [ ] **Step 1: Write failing tests**
  - Reasons: typing `input`; focusing the input, and clicking it while focused and closed, `focus`; ArrowDown on the closed input `[[true, 'arrow-key']]`; Alt+ArrowUp `[[false, 'arrow-key']]`; Trigger `trigger`; option and create option `item-select`; Escape `escape`; Tab `focus`; outside press `outside-press`.
  - "keeps the typed text when a close is refused": controlled `open`, type `ap`, then an outside press, then Tab. The input still shows `ap` after each.
  - "shows the picked label after a refused close": refuse Tab, then accept the close from choosing Apple. The input shows `Apple`.
- [ ] **Step 2:** Run them. Expected: new tests fail.
- [ ] **Step 3: Implement.** `ComboboxRoot` wraps its setter in a stable `SetOpen` that records the reason of the latest close request in a ref. A layout effect on `[open]` calls `revertInput()` when `open` is false and that reason is `outside-press` or `focus`, and clears the ref either way. Remove both `revertInput()` calls that precede a close; `handleClosedEscape` keeps its own.
- [ ] **Step 4:** Task gate. Expected: pass, including "reverts a dangling query" on outside press and Tab.
- [ ] **Step 5:** Commit `feat(ui)!: Combobox reports open-change reasons and keeps text on refusal (#454)`.

### Task 7: Docs and full verification

**Files:**
- Modify: `apps/site/src/pages/docs/components/{dialog,popover,tooltip,menu,context-menu,select,combobox}.mdx`

- [ ] **Step 1:** Read `apps/site/BRAND.md`. Set the `onOpenChange` type to `(open: boolean, details: OpenChangeDetails) => void` in all nine root tables (Menu and ContextMenu pages each have a Submenu table too).
- [ ] **Step 2:** On `dialog.mdx`, add "Refusing a close" before "API reference": the spec's dirty-form example, the full reason table, and one sentence on the reopen after `native-close`. Each other page lists the reasons its roots report and links to that section.
- [ ] **Step 3: Check in Chrome.** Bundle a page from `packages/ui/dist` into the scratchpad with a Dialog that refuses every close and holds an input, a `<form method="dialog">` button and a Popover. Drive it with real key presses.
  - Open, then press Escape six times with no script evaluation in between. Expected: dialog open, focus in the input, six `escape` requests.
  - Submit the form. Expected: one `native-close` request, dialog open.
  - Open the Popover, press Escape. Expected: one request, to the Popover.
- [ ] **Step 4:** Run the ten pre-push steps from `CLAUDE.md` in order. Expected: all pass.
- [ ] **Step 5:** Commit `docs(ui): document open-change reasons and refusing a close (#454)`.
- [ ] **Step 6:** Ask the user before pushing. The PR gets the `run-smoke` label, a justification for each added `api.md` line, and a review against `REVIEW.md`.
