# Placement on the Positioner Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `side`, `align` and `offset` are props of each overlay's Positioner and of no Root.

**Architecture:** Each Positioner destructures the three props with its own defaults and hands them to the shared `Positioner` in `positioner.tsx`. The component contexts and `useMenuCore` stop carrying placement. `ContextMenuPositioner` and `SubmenuPositioner` wrap `MenuPositioner` and supply their own defaults.

**Tech Stack:** TypeScript, Preact, Vitest, @floating-ui/dom.

**Spec:** docs/superpowers/specs/2026-12-30-ui-positioner-placement-design.md

## Global Constraints

- Defaults (`side`, `align`, `offset`): Popover `bottom center 8`; Tooltip `top center 8`; Menu, Select, Combobox `bottom start 8`; ContextMenu `bottom start 0`; both SubmenuPositioners `right start 0`.
- `PositioningProps` stays public. `usePosition` and `usePositioner` do not change.
- No version bump. No casts. No em-dashes in prose or comments. Docs describe what is, never what changed.
- The commit passes the ten pre-push steps of `CLAUDE.md`.

## Review Focus

- A prop passed as `undefined` (a wrapper forwarding its own optional `side`): the part's default applies, for ContextMenu and the submenu too, not Menu's.
- `side` changes while the overlay is open: it moves without closing.
- Select and Combobox positioners stay mounted while closed: a `side` changed while closed applies at the next open.
- A submenu inside a `ContextMenu`: it opens at `right start 0`, unaffected by its parent's placement.
- `side`, `align` or `offset` leaking onto the DOM element as attributes: they must not.

---

### Task 1: Move the props

**Files:**
- Modify: `packages/ui/src/{popover,tooltip,menu,context-menu,select,combobox}/*.tsx`, their `context.ts` files, `packages/ui/src/menu/{submenu.tsx,use-menu-core.ts}`, `packages/ui/src/context-menu/index.ts`, `packages/ui/src/use-position.ts` (comment on `PositioningProps`), `packages/ui/api.md`
- Modify: `apps/site/src/components/docs/PopoverDemo.tsx`, `apps/site/src/components/demo/BoardInfoPopover.tsx`
- Modify: `apps/site/src/pages/docs/components/{popover,tooltip,menu,context-menu,select,combobox}.mdx`
- Test: new `packages/ui/src/__tests__/positioner-placement.test.tsx`, new `packages/ui/src/__tests__/positioner-placement.test-d.tsx`; `packages/ui/src/__tests__/use-menu-core.test.tsx` drops the three options

**Interfaces:**
- Produces: `XPositionerProps = PositioningProps & { render?, children? } & Omit<HTMLAttributes<HTMLDivElement>, 'children'>` for Popover, Tooltip, Menu, Submenu, Select, Combobox; `ContextMenuPositioner(props: MenuPositionerProps)`.

- [ ] **Step 1: Write the failing type test.** For each of the eight Positioners through `../index.js`: `expectTypeOf<Popover.PositionerProps>().toExtend<PositioningProps>()` and `expectTypeOf<Popover.PositionerProps>().toHaveProperty('side')`. For each of the eight Roots: `expectTypeOf<Popover.RootProps>().not.toHaveProperty('side')`, and the same for `align` and `offset`. `expectTypeOf<ContextMenu.PositionerProps>().toEqualTypeOf<Menu.PositionerProps>()`.
- [ ] **Step 2: Run it.** `pnpm test:types`. Expected: FAIL for every Positioner and every Root.
- [ ] **Step 3: Write the behavior test.** Mock `@floating-ui/dom` with the real module plus spies on `computePosition` and `offset`. A table of the eight parts, each rendered open, asserts:
  - with no props, `computePosition` receives the placement of its default row, and `offset` the default number;
  - with `side="left" align="end" offset={3}`, it receives `left-end` and 3;
  - with all three `undefined`, the defaults again;
  - the element has no `side`, `align` or `offset` attribute.

  Three more cases: rerendering an open Popover from `side="bottom"` to `side="top"` calls `computePosition` with `top` and `onOpenChange` is not called; a Select whose `side` changes while closed opens with the new one; a submenu in an open `ContextMenu.Positioner side="top"` gets `right-start`.
- [ ] **Step 4: Run it.** `pnpm exec vitest run packages/ui/src/__tests__/positioner-placement.test.tsx`. Expected: the `undefined` row FAILS for every part (the shared `usePosition` defaults apply instead). Rows that already pass are guards; mutation-check the ContextMenu and submenu defaults after Step 5 by changing each to 8 and seeing its row fail.
- [ ] **Step 5: Implement.** As in the architecture above.
- [ ] **Step 6: Run both tests.** Expected: PASS.
- [ ] **Step 7: Update docs and demos.** Move the three table rows from each Root to its Positioner, remove "placement" from each Root's description, and move the props in the two demos.
- [ ] **Step 8: Run everything.** Build, `pnpm api:report`, `pnpm format`, the ten pre-push steps and `pnpm test:smoke`. Expected: all pass; `api.md` shows `PositioningProps` on the Positioners only.
- [ ] **Step 9: Check in Chrome** that the Popover demo on the built site moves live as `side` and `align` change, that Menu's submenu opens to the right, and that the context menu opens at the pointer. Expected: no console errors.
- [ ] **Step 10: Commit** `feat(ui)!: placement props belong to the Positioner (#454)`.
