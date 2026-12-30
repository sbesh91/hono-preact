# One Spelling per Part Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reach every `hono-preact-ui` part through its component (`Dialog.Root`, `Dialog.RootProps`) and stop exporting the flat names and the two floating-ui converters.

**Architecture:** Each `packages/ui/src/<component>/index.ts` re-exports its parts under their short names, and the entry files export it with `export * as Dialog`. The implementation files keep their flat names, so nothing inside a component changes. The API report and docs gate learn to read namespaces.

**Tech Stack:** TypeScript, Preact, Vitest, Vite 8, pnpm workspace.

**Spec:** docs/superpowers/specs/2026-12-30-ui-one-spelling-design.md

## Global Constraints

- Components: `Dialog`, `Popover`, `Tooltip`, `Menu`, `ContextMenu`, `Select`, `Combobox`, `Listbox`, `Toast` from `hono-preact-ui`; `Table` from `hono-preact-ui/table`.
- Unchanged public names: every hook with its option and result types, `mergeRefs`, `renderElement`, `RenderProp`, `Side`, `Align`, `PositioningProps`, `ClientRectGetter`, `OpenChangeReason`, `OpenChangeDetails`, the selection types, `normalizeSelectionProps`, `matchSubstring`, `toast`, `Toaster`, `ToasterProps`, `ToastRecord`, `ToastOptions`, `ToastType`, `ToastPosition`, `ToastActionData`.
- No version bump. No casts. No em-dashes in prose or comments. Docs describe what is, never what changed.
- Every commit passes `pnpm format:check`, `pnpm typecheck`, `pnpm typecheck:tests`, `pnpm test:types`, `pnpm api:check` and `pnpm test`.

## Review Focus

- An internal name leaks into a namespace (`Select.OPTION_SELECTOR` is re-exported by `select/index.ts` today): it must not be public. (Task 2)
- A page renders on the server under plain Node with the packed `dist`: `Dialog.Root` resolves. (Task 3, `pnpm test:smoke`)
- An app wraps a part and needs its props type: every part has a matching `<Part>Props` in its namespace. (Task 2)
- An app uses a generic part with an explicit type argument through the namespace: `<Select.Root<number>>` infers `number | null`. (Task 2)
- A part is added to a component later and left undocumented: the docs gate names it. (Task 2)

---

### Task 1: The API report prints namespaces

**Files:**
- Modify: `scripts/api-report.mjs`
- Test: `scripts/__tests__/api-report.test.mjs`

**Interfaces:**
- Produces: for `export * as Box from './box.js'`, one `### Box.<member>` section per member, in name order, and no section for `Box` itself.

- [ ] **Step 1: Write the failing test** in `scripts/__tests__/api-report.test.mjs`, using `reportWith` with an extra fixture file `dist/box.d.ts`:

```js
'dist/box.d.ts': `
import type { Deep } from './deep.js';
export interface BoxRootProps { deep: Deep }
export declare function BoxRoot(props: BoxRootProps): void;
`,
'dist/box-parts.d.ts': `export { BoxRoot as Root, type BoxRootProps as RootProps } from './box.js';`,

it('lists the members of a namespace export under dotted names', () => {
  const report = reportWith(`export * as Box from './box-parts.js';`);
  const [entry, tail] = report.split('## Reachable, not exported');
  expect(entry.match(/^### .*/gm)).toEqual(['### Box.Root', '### Box.RootProps']);
  expect(entry).toContain('function BoxRoot(props: BoxRootProps): void');
  expect(tail).toContain('### Deep');
  expect(tail).not.toContain('### BoxRootProps');
});
```

- [ ] **Step 2: Run it.** `pnpm exec vitest run scripts/__tests__/api-report.test.mjs`. Expected: FAIL, the headings are `['### Box']`.
- [ ] **Step 3: Implement.** In `generateReport`, move the per-export mapping into `describeExports(module, prefix)`, returning blocks. When the resolved symbol has `ts.SymbolFlags.ValueModule` and its declaration is a source file inside `dist`, return `describeExports(symbol, `${prefix}${exported.name}.`)` in its place; otherwise the block as today, headed `### ${prefix}${exported.name}`.
- [ ] **Step 4: Run it again.** Expected: PASS. Then `pnpm api:check`. Expected: no output, exit 0.
- [ ] **Step 5: Commit** `chore: list namespace members in the API report (#454)`.

### Task 2: Components are namespaces

**Files:**
- Modify: `packages/ui/src/{dialog,popover,tooltip,menu,context-menu,select,combobox,listbox,toast,table}/index.ts`, `packages/ui/src/dialog/dialog.tsx` (drop the `Dialog` object), `packages/ui/src/index.ts`, `packages/ui/api.md`
- Create: `packages/ui/src/table/parts.ts` (the `Table` members; `table/index.ts` exports them as `Table`)
- Modify: `apps/site/src/pages/docs/__tests__/exports-coverage.test.ts`; `apps/site/src/pages/docs/components/{table,combobox,use-position,context-menu}.mdx`
- Test: `packages/ui/src/__tests__/exports.test.ts`, new `packages/ui/src/__tests__/namespaces.test-d.tsx`, new `scripts/__tests__/ui-tree-shaking.test.mjs`; imports in `packages/ui/src/__tests__/{open-change.test-d,selection-props.test-d,table-parts.test,use-virtual-rows.test}.tsx` and any test that reads a flat name from an `index.js`

**Interfaces:**
- Consumes: Task 1's report format.
- Produces: `import { Dialog } from 'hono-preact-ui'` with `Dialog.Root`, `Dialog.RootProps`, and so on for every component. No export of the main entry starts with a component name except `Toaster`, `ToasterProps`, `ToastRecord`, `ToastOptions`, `ToastType`, `ToastPosition`, `ToastActionData`.

- [ ] **Step 1: Write the failing tests.**

`exports.test.ts` replaces its per-component cases with one exact table and pins the rest:

```ts
const PARTS = {
  Dialog: ['Close', 'Description', 'Popup', 'Root', 'Title', 'Trigger'],
  Popover: ['Anchor', 'Arrow', 'Close', 'Description', 'Popup', 'Positioner', 'Root', 'Title', 'Trigger'],
  Tooltip: ['Arrow', 'Popup', 'Positioner', 'Root', 'Trigger'],
  Menu: ['Arrow', 'CheckboxItem', 'Group', 'GroupLabel', 'Item', 'Popup', 'Positioner', 'RadioGroup', 'RadioItem', 'Root', 'Separator', 'SubmenuPopup', 'SubmenuPositioner', 'SubmenuRoot', 'SubmenuTrigger', 'Trigger'],
  Select: ['Arrow', 'Option', 'OptionGroup', 'OptionGroupLabel', 'Popup', 'Positioner', 'Root', 'Trigger', 'Value'],
  Combobox: ['Anchor', 'Arrow', 'Clear', 'Empty', 'Input', 'Option', 'OptionGroup', 'OptionGroupLabel', 'Popup', 'Positioner', 'Root', 'Status', 'Trigger', 'Value'],
  Listbox: ['Empty', 'Input', 'List', 'Option', 'Root', 'Status'],
  Toast: ['Action', 'Close', 'Description', 'Root', 'Title'],
};
it.each(Object.entries(PARTS))('%s exposes exactly its parts', (name, parts) => {
  expect(Object.keys(Reflect.get(ui, name)).sort()).toEqual(parts);
});
it('ContextMenu exposes the same parts as Menu', () => {
  expect(Object.keys(ui.ContextMenu).sort()).toEqual(PARTS.Menu);
});
it('exports nothing else', () => {
  expect(Object.keys(ui).sort()).toEqual([
    'Combobox', 'ContextMenu', 'Dialog', 'Listbox', 'Menu', 'Popover', 'Select',
    'Toast', 'Toaster', 'Tooltip', 'matchSubstring', 'mergeRefs',
    'normalizeSelectionProps', 'renderElement', 'toast', 'useControllableState',
    'useDismiss', 'useFocusReturn', 'useListNavigation', 'useListboxSelection',
    'usePosition', 'usePositioner', 'usePresence', 'useSafeArea', 'useTypeahead',
  ]);
});
```

`namespaces.test-d.tsx`, importing only from `../index.js`: `Dialog.RootProps['onOpenChange']` accepts `(open: boolean) => void`; `Select.Root<number>`'s `onValueChange` parameter is `number | null`; `ContextMenu.ItemProps` equals `Menu.ItemProps`; `Combobox.Filter` equals `((label: string, query: string) => boolean) | null`; and every key `K` of `typeof Dialog` has a `Dialog.<K>Props`, written out as one `expectTypeOf(Dialog.<K>).parameter(0).toEqualTypeOf<Dialog.<K>Props>()` per part.

`ui-tree-shaking.test.mjs` builds, with Vite in memory, an entry that imports `{ Menu }` from `packages/ui/src/index.ts`, logs `Menu.Root`, and asserts the output does not contain `menuitemcheckbox` or `menuitemradio`.

- [ ] **Step 2: Run them.** `pnpm exec vitest run packages/ui/src/__tests__/exports.test.ts scripts/__tests__/ui-tree-shaking.test.mjs` and `pnpm test:types`. Expected: FAIL on the exact export list, on `menuitemcheckbox` in the bundle, and on the missing `Dialog.RootProps`.
- [ ] **Step 3: Implement.** Each component `index.ts` becomes `export { DialogRoot as Root, ..., type DialogRootProps as RootProps, ... } from './dialog.js'`; `context-menu/index.ts` re-exports the Menu and Submenu parts and their props types. `toast/index.ts` holds the five parts; `src/index.ts` takes `toast`, `Toaster` and the record types from their own files. `src/index.ts` uses `export * as Dialog from './dialog/index.js'` for each component and drops `placementFor` and `sideAlignFromPlacement`. `select/index.ts` drops `OPTION_SELECTOR`.
- [ ] **Step 4: Write the failing docs gate.** In `exports-coverage.test.ts`, UI names are the runtime names with each namespace replaced by its `Component.Part` members. A dotted name must appear in dotted form on the component's page. Remove `namespaceRoots` and the four `Submenu*` and two converter entries of `UI_SHARED_PAGE`. Retarget the `DialogClose` and `SubmenuRoot` cases to `Dialog.Close` and `Menu.SubmenuRoot`. Run `pnpm exec vitest run apps/site/src/pages/docs`. Expected: every existing case passes; any part it names as undocumented gets its section in Step 5.
- [ ] **Step 5: Update the docs.** Remove "Helpers" from `use-position.mdx` and "Flat exports" from `table.mdx`; write `Table.HeaderCellState` and `Combobox.ValueState` where the flat types are named; document any part Step 4 reported. On `components/index.mdx`, under Conventions, state that parts and props types are reached through the component, with the `Dialog.RootProps` example from the spec.
- [ ] **Step 6: Run everything.** Build, `pnpm api:report`, `pnpm format`, then the Global Constraints checks. Expected: all pass, and `api.md` shows only dotted part names.
- [ ] **Step 7: Commit** `feat(ui)!: reach every part through its component (#454)`.

### Task 3: Scaffolder template and end-to-end checks

**Files:**
- Modify: `packages/create-hono-preact/templates/feature/ui/src/pages/home.tsx`
- Test: `packages/create-hono-preact/__tests__/scaffold.test.ts`

- [ ] **Step 1: Write the failing test.** Change `toContain('DialogRoot')` to `toContain('<Dialog.Root>')`. Run `pnpm exec vitest run packages/create-hono-preact/__tests__/scaffold.test.ts`. Expected: FAIL.
- [ ] **Step 2: Implement.** The template imports `{ Dialog }` and uses `Dialog.Root`, `.Trigger`, `.Popup`, `.Title` and `.Close`.
- [ ] **Step 3: Run it again.** Expected: PASS.
- [ ] **Step 4: Run the ten pre-push steps from `CLAUDE.md`, and `pnpm test:smoke`.** Expected: all pass.
- [ ] **Step 5: Check in Chrome** that the site's Dialog, Menu with a submenu, ContextMenu, Select and Combobox demos open and close against the built site. Expected: no console errors.
- [ ] **Step 6: Commit** `feat(create): use Dialog.Root in the ui template (#454)`.
