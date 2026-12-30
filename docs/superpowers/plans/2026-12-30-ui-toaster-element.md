# Toaster Element Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `Toaster` takes `render` and native attributes like every other part, and toast layout lives in the app's CSS.

**Architecture:** `Toaster` renders its region through `renderElement`, merging the app's handlers, and the `ref` of a `render` element, with its own. `ToasterContext` loses `gap` and `visibleToasts`. `Toast.Root` sets `--toasts-height-before`, the plain sum of the heights in front, in both states.

**Tech Stack:** TypeScript, Preact, Vitest.

**Spec:** docs/superpowers/specs/2026-12-30-ui-toaster-element-design.md

## Global Constraints

- `ToasterProps = { position?: ToastPosition; render?: RenderProp<{ position: ToastPosition }>; children: (toast: ToastRecord) => VNode } & Omit<HTMLAttributes<HTMLElement>, 'children' | 'ref'>`.
- Always set by the component: `popover="manual"`, `role="region"`, `tabIndex={-1}`, `data-position`. `aria-label` defaults to `Notifications`. `position` defaults to `bottom-right`.
- CSS values: 16px collapsed step, 14px expanded gap.
- No new public names, no version bump, no new casts. No em-dashes in prose or comments. Docs describe what is, never what changed.
- The commit passes the ten pre-push steps of `CLAUDE.md`.

## Review Focus

- An app passes `onPointerEnter`, `onPointerLeave`, `onFocusIn` or `onFocusOut`: its handler runs, and the stack still expands and pauses.
- An app puts a `ref` (object or function) on its `render` element: it receives the region, and `showPopover()` still runs once.
- A wrapper passes `aria-label={undefined}` or `position={undefined}`: the defaults apply.
- A front toast grows (`toast.promise` with a longer message): the toasts behind it move by the difference.
- An app passes `popover`, `role` or `tabIndex`: the component's values win.

---

### Task 1: Rebuild the region

**Files:**
- Modify: `packages/ui/src/toast/{toaster.tsx,toast-parts.tsx,context.ts}`, `packages/ui/api.md`
- Modify: `apps/site/src/components/docs/ToastDemo.tsx`, `apps/site/src/pages/demo/demo-layout.tsx`, `apps/site/src/styles/root.css` (`.docs-toast` rules), `apps/site/src/pages/docs/components/toast.mdx`
- Test: `packages/ui/src/__tests__/{toaster-region,toast-stacking}.test.tsx`, new `packages/ui/src/__tests__/toaster-props.test-d.tsx`; delete `toast-hotkey.test.tsx`; `toaster-ssr.test.tsx` uses `aria-label`

**Interfaces:**
- Produces: `ToasterProps` as above; `Toaster(props: ToasterProps): VNode`; `ToasterContextValue` without `gap` and `visibleToasts`.

- [x] **Step 1: Write the failing type test.** `Extract<keyof ToasterProps, 'gap' | 'visibleToasts' | 'expand' | 'hotkey' | 'label' | 'ref'>` is `never`; `ToasterProps` has `render`, `aria-label` and `style`.
- [x] **Step 2: Write the failing behavior tests.** In `toaster-region.test.tsx`:
  - `aria-label="Alerts"` names the region; with `aria-label={undefined}` it is `Notifications`.
  - `id`, `style` and `class` reach the region.
  - A `ref` on the `render` element receives the region as an object and as a function, and focusing it sets `data-expanded` on the toasts.
  - `render={<aside />}` and the function form produce the region, with the announcer and the list inside; the function receives `{ position: 'top-center' }`.
  - `popover="auto"`, `role="log"` and `tabIndex={0}` are overridden.
  - Each of the four handlers in Review Focus is called, and hover and focus still toggle `data-expanded`.
  - `showPopover` (stubbed on the prototype) runs once across a rerender.

  In `toast-stacking.test.tsx`, with `offsetHeight` stubbed to 40, 50 and 60: the third toast has `--toasts-height-before: 90px` when collapsed and when expanded; the front toast has `0px`; with a stubbed `ResizeObserver`, a front toast that grows by 20 moves the ones behind to 20 more; `--toast-offset` and `--toasts-visible` are not set.
- [x] **Step 3: Run them.** `pnpm test:types` and `pnpm exec vitest run packages/ui/src/__tests__/toaster-region.test.tsx packages/ui/src/__tests__/toast-stacking.test.tsx`. Expected: FAIL on the new attributes, `render`, `ref`, handlers and `--toasts-height-before`.
- [x] **Step 4: Implement** the three source files. Delete `COLLAPSED_PEEK`, `DEFAULT_HOTKEY`, the keydown effect and `toast-hotkey.test.tsx`.
- [x] **Step 5: Run the ui suite.** `pnpm exec vitest run packages/ui`. Expected: PASS. Mutation-check the handler and height tests: drop the app's `onFocusIn`, then add the toast's own height to the sum. Each must fail its test.
- [x] **Step 6: Update the site.** Add the two `--toast-offset` rules to `root.css` and to both tabs of `toast.mdx`. Add the shortcut from the spec to `ToastDemo.tsx` and `demo-layout.tsx`, and change `label` there to `aria-label`. In `toast.mdx`: the new `Toaster` table, a table of the variables, a "Focusing the region" section with the shortcut, and `data-position` listed on `Toaster` only.
- [x] **Step 7: Run everything.** Build, `pnpm api:report`, `pnpm format`, the ten pre-push steps and `pnpm test:smoke`. Expected: all pass; the `api.md` changes are `ToasterProps`, `Toaster` and the internal context.
- [x] **Step 8: Check in Chrome** on the built docs site. With three toasts: 16px between the bottom edges when collapsed, 14px between neighbors when hovered, Alt+T focuses the region and expands the stack, a drag to the right dismisses. On `/demo/projects`, the delete toast appears in its corner and Alt+T focuses it. Expected: no new console errors.
- [x] **Step 9: Commit** `feat(ui)!: Toaster takes render and native attributes (#454)`.
