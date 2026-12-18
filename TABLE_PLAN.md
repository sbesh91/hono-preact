# Plan: reusable Table component in `packages/ui`

Based on `@tanstack/table-core` 9.3.1 via the official Preact adapter **`@tanstack/preact-table@9.3.1`**, which you have already added to `packages/ui` as a **peerDependency** (`>=9.3.1`) and installed (lockfile resolves it; `packages/ui/node_modules/@tanstack/preact-table` is linked).

## What changed after the adapter landed (v1 of this plan, corrected)

1. **Dependency posture is settled: peerDependency, not `dependencies`.** The v1 plan proposed a regular dep on `@tanstack/table-core`; the repo now carries `@tanstack/preact-table` as a peer instead. Keep that posture — do not add a second entry for table-core.
2. **Do not wrap the hook.** `@tanstack/preact-table` ships a Preact-native `useTable(tableOptions, selector?)` returning a `PreactTable` (with `.Subscribe`, `.FlexRender`, `.store`, `table.atoms`). Its own reactivity (`@tanstack/preact-store`) replaces the "wrap table-core's `useTable` with our `useControllableState`" idea from v1 — the adapter already owns controlled state (`state` + `onSortingChange`-style callbacks) and render subscriptions. Our job shrinks to presentational parts + re-exports.
3. **Import surface must go through `@tanstack/preact-table`, not `@tanstack/table-core` directly.** Verified: from `packages/ui`, `import('@tanstack/preact-table')` resolves, but `@tanstack/table-core` does **not** (it is a transitive dep of the adapter, not linked into `packages/ui/node_modules`). The adapter's `index.d.ts` does `export * from "@tanstack/table-core"`, so every core type (`RowData`, `ColumnDef`, `Table`, `SortingState`, `PaginationState`, `tableFeatures`, `createSortedRowModel`, `rowSortingFeature`, …) is reachable through the adapter. All source and test imports should use `@tanstack/preact-table` as the single specifier.
4. **Open question #1 from v1 (does 9.3.1 exist?) is resolved** — it is installed and resolves. **Open question #4 (dep posture) is resolved** by your peer entry. **Open question #2 (hook name collision) is resolved** — we use the adapter's `useTable`, no wrapper of ours.

## v9 API shape (verified from installed d.ts + bundled skills docs)

The adapter bundles agent skills (`node_modules/@tanstack/preact-table/skills/`) documenting the intended pattern:

```tsx
import { rowSortingFeature, createSortedRowModel, sortFns, tableFeatures, useTable } from '@tanstack/preact-table';

const features = tableFeatures({ rowSortingFeature });
const table = useTable({ features, columns, data, state: { sorting }, onSortingChange: setSorting });
// table.getHeaderGroups(), table.getRowModel().rows, table.FlexRender, table.Subscribe
```

Constraints the docs call out and our tests should pin: features/columns/data must be stable across renders; feature-owned APIs (sorting, pagination, selection) require the matching feature registered; row-model slot order matters (prereqs first).

## Files to create

| File | Purpose |
| --- | --- |
| `packages/ui/src/table/context.ts` | `TableContext` + `useTableContext(part)` throwing a named error, following `select/context.ts`. Carries the `PreactTable` instance so parts can read state without prop-drilling. Note: with the adapter this may end up thinner than v1 planned — the `PreactTable` object already carries `FlexRender`/`Subscribe`; context exists mainly for the `useTableContext(part)` error ergonomics and for parts that need the instance without a prop. Keep it only if parts genuinely need it; otherwise drop this file (see Open Q1). |
| `packages/ui/src/table/table.tsx` | Presentational parts: `TableRoot` (provides context / renders `<table>`), `TableHead`, `TableHeaderCell` (emits `aria-sort`, `data-sort-direction`, handles sort click/keyboard via the table instance), `TableBody`, `TableRow`, `TableCell`. Parts use `renderElement` for `render`-prop support and `data-*` hooks, matching Select conventions. Cells delegate content to `table.FlexRender` / the column's `cell` template rather than inventing a render system. |
| `packages/ui/src/table/index.ts` | Namespace object (`export const Table = { Root, Head, Body, Row, HeaderCell, Cell }`) + named re-exports of every part and prop type, mirroring `select/index.ts`. Also re-exports the pieces consumers need to build a table: `useTable`, `tableFeatures`, `flexRender`, and the core state types (`SortingState`, `PaginationState`, `ColumnDef`, `RowData`) — re-exported *through* the adapter specifier, never importing `@tanstack/table-core` directly (see correction 3). |
| `packages/ui/src/__tests__/table-parts.test.tsx` | happy-dom behavior tests (below). |
| `packages/ui/src/__tests__/table-ssr.test.tsx` | `preact-render-to-string` smoke, mirroring `select-ssr.test.tsx`. |
| `packages/ui/src/__tests__/table.test-d.tsx` | Type-level assertions via `pnpm test:types`: generic row type flows `useTable<TData>` → `getRowModel().rows` → cell accessors; unregistered feature APIs are type errors (e.g. `table.setSorting` without `rowSortingFeature`). |

## Files to change

| File | Change |
| --- | --- |
| `packages/ui/src/index.ts` | Export the `Table` namespace plus the re-exported `useTable`/`tableFeatures`/`flexRender` and state types. **Naming:** since the adapter's hook is also `useTable`, exporting it under that name from the barrel is fine (consumers import one source); no `useDataTable` rename needed. |
| `packages/ui/src/__tests__/exports.test.ts` | Add `describe('Table exports')` asserting namespace parts are functions and the hook/features are exported. |
| `packages/ui/package.json` | Only if Open Q2 (barrel vs subpath) lands on subpath: add an `./table` export entry. Otherwise no change — the peer entry already exists. |
| Scaffold template `packages/create-hono-preact/templates/feature/ui/package.json` | **Only if** the table parts land in the main barrel (Open Q2): scaffolded apps would hit a pnpm missing-peer warning on install because the barrel's import graph pulls `@tanstack/preact-table`. If that happens, add `@tanstack/preact-table` to the template's deps (lockstep with the peer range). |

No changes to tsconfig, the smoke workflows, or the root vitest alias map (the adapter resolves as a normal node_modules dep; tests run happy-dom via the per-file `@vitest-environment` pragma like the other part tests).

## Public API (proposal, revised)

Headless and unstyled, consistent with the package contract. Two layers:

**State layer (re-exported, not reinvented):** consumers call the adapter's `useTable({ features, columns, data, state?, on*Change? })` directly. Controlled sorting is the consumer's `useState` + `onSortingChange` — no `useControllableState` wrapper of ours; the adapter's Preact reactivity handles re-render boundaries (`table.Subscribe` for fine-grained updates).

**Presentational layer (ours):**

```tsx
const table = useTable({ features, columns, data });
<Table.Root table={table}>
  <Table.Head>
    {table.getHeaderGroups().map(g => g.headers.map(h => (
      <Table.HeaderCell header={h} />   // emits aria-sort; onClick sorts via table
    )))}
  </Table.Head>
  <Table.Body>
    {table.getRowModel().rows.map(row => (
      <Table.Row row={row}>
        {row.getAllCells().map(cell => <Table.Cell cell={cell} />)}
      </Table.Row>
    ))}
  </Table.Body>
</Table.Root>
```

- `Table.HeaderCell` owns the one behavior beyond passthrough: sortable columns emit `aria-sort` on the `<th>` and toggle asc → desc → none on click/Enter/Space through the table's own sort setters (so consumer-provided `sorting`/`onSortingChange` stays the source of truth).
- `Table.Row`/`Table.Cell` are thin passthroughs emitting `data-*` hooks; visibility/ordering is table-core's job (already computed).
- Everything imports from `@tanstack/preact-table` only.

## Tests

1. **`exports.test.ts`** — `Table.Root/Head/Body/Row/HeaderCell/Cell` are functions; `useTable`, `tableFeatures`, `flexRender` re-exported.
2. **`table-parts.test.tsx`** (happy-dom, `@testing-library/preact`, structured like `listbox-parts.test.tsx`):
   - correct `<thead>`/`<tbody>` row/cell counts from a static dataset;
   - click on a sortable header cycles sorting and row order updates; `aria-sort` reflects ascending/descending/none;
   - keyboard sort activation (Enter/Space) on the header;
   - controlled sorting (`state.sorting` + `onSortingChange`) drives order; uncontrolled default works;
   - cell render templates receive the right `row.original` (generic preserved);
   - **stable-inputs pin:** unstable `columns`/`data` identities are the adapter's documented footgun — one test asserting our parts don't mask it (or at least documenting behavior) keeps us honest.
3. **`table-ssr.test.tsx`** — full markup to string with `preact-render-to-string`; table-core is pure logic so this should be trivially safe; the test pins it.
4. **`table.test-d.tsx`** — row-type inference through to accessors; missing-feature API is a type error.
5. Full pre-push checklist from CLAUDE.md once implementation lands (`format:check` included — the commonly-forgotten one). Note the `client-size` CI job measures `packages/ui/dist`; peers are external in that probe, so the adapter itself won't inflate the measured marginal size, but a site demo page would (Open Q3).

## Open questions

1. **How much context to keep.** v1 assumed a Select-style context carrying sorting state. With the adapter owning state, `context.ts` may be nearly empty. Options: (a) keep a thin `TableContext` for the `useTableContext(part)` error message + parts reading the instance without props; (b) pass `table` as an explicit prop on every part and skip the context file. I lean (a) for consistency with the package's part-error ergonomics, but it's the smallest possible file. Your call.
2. **Barrel export vs subpath.** Putting table parts in the main barrel means every `hono-preact-ui` consumer's bundler must resolve `@tanstack/preact-table` (peer warning in scaffolded apps; tree-shaking should keep it out of bundles that don't use it, but the peer still needs to be installed to avoid the warning). Alternative: a `hono-preact-ui/table` subpath export keeps the core barrel peer-free. Subpath diverges from how every other component is exposed (all in `.`), so I default to barrel + updating the scaffold template's deps if warnings appear. Your call.
3. **Docs-site demo page** — still open from v1. A site table page exercises the `client-size` job and gives users an example; per project rules it needs a `BRAND.md` read first. In scope or follow-up?
4. **Feature scope for first cut** — v1 asked this; still open. Sorting is the natural first slice (it's also what makes `Table.HeaderCell`'s behavior meaningful). Pagination/selection can follow without API churn since the state layer is the adapter's. Confirm sorting-only for now.

Stopping here for your review.
