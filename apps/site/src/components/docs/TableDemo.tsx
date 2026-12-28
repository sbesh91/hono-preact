import {
  columnFilteringFeature,
  createColumnHelper,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
} from '@tanstack/preact-table';
import { Table } from 'hono-preact-ui/table';

type Route = { path: string; kind: string; loaders: number; size: number };

const ROUTES: Route[] = [
  { path: '/', kind: 'Page', loaders: 0, size: 4.1 },
  { path: '/docs/*', kind: 'Content', loaders: 0, size: 9.6 },
  { path: '/demo/projects', kind: 'Page', loaders: 2, size: 12.2 },
  { path: '/demo/projects/:id', kind: 'Page', loaders: 3, size: 17.6 },
  { path: '/demo/login', kind: 'Page', loaders: 1, size: 6.3 },
  { path: '/demo/insights', kind: 'Page', loaders: 2, size: 14.8 },
  { path: '/demo/tasks/:id', kind: 'Page', loaders: 1, size: 8.9 },
  { path: '/docs/components/*', kind: 'Content', loaders: 0, size: 11.4 },
  { path: '/api/health', kind: 'API', loaders: 0, size: 0.4 },
  { path: '/api/realtime', kind: 'API', loaders: 0, size: 1.7 },
  { path: '/changelog', kind: 'Content', loaders: 1, size: 5.2 },
];
const PAGE_SIZE = 4;

// Defined once, outside the component: TanStack Table rebuilds its models
// whenever `features`, `columns`, or `data` change identity. Each feature
// pairs with the row model that does its work.
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
  // The global filter is built on column filtering, so both register.
  columnFilteringFeature,
  globalFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
});
const helper = createColumnHelper<typeof features, Route>();
const columns = helper.columns([
  helper.accessor('path', {
    header: 'Route',
    cell: (ctx) => <code>{ctx.getValue()}</code>,
  }),
  // Not sortable: its header renders as plain text, with no button.
  helper.accessor('kind', { header: 'Kind', enableSorting: false }),
  helper.accessor('loaders', { header: 'Loaders' }),
  helper.accessor('size', {
    header: 'Size',
    cell: (ctx) => `${ctx.getValue().toFixed(1)} kB`,
  }),
]);

// The parts keep no state: sorting, the filter, and the page all live in the
// table instance. The filter box and the pager are plain elements that call
// it. Styling is in root.css (.docs-table*).
export function TableDemo() {
  const table = useTable({
    features,
    columns,
    data: ROUTES,
    initialState: { pagination: { pageIndex: 0, pageSize: PAGE_SIZE } },
  });
  const rows = table.getRowModel().rows;
  const matches = table.getRowCount();
  return (
    <div class="docs-table-demo">
      <input
        type="search"
        class="docs-table__search"
        aria-label="Filter routes"
        placeholder="Filter routes"
        value={table.state.globalFilter ?? ''}
        onInput={(e) => table.setGlobalFilter(e.currentTarget.value)}
      />
      {/* Scrolls sideways on a narrow screen; focusable so the keyboard can too. */}
      <div
        class="docs-table-wrap"
        role="region"
        aria-label="Routes in this app"
        tabIndex={0}
      >
        <Table.Root class="docs-table">
          <caption class="docs-table__caption">Routes in this app</caption>
          <Table.Head>
            {table.getHeaderGroups().map((group) => (
              <Table.Row key={group.id}>
                {group.headers.map((header) => (
                  <Table.HeaderCell
                    key={header.id}
                    header={header}
                    class="docs-table__head"
                  />
                ))}
              </Table.Row>
            ))}
          </Table.Head>
          <Table.Body>
            {rows.map((row) => (
              <Table.Row key={row.id} class="docs-table__row">
                {row.getAllCells().map((cell) => (
                  <Table.Cell
                    key={cell.id}
                    cell={cell}
                    class="docs-table__cell"
                  />
                ))}
              </Table.Row>
            ))}
            {rows.length === 0 && (
              <Table.Row class="docs-table__row">
                <td class="docs-table__cell" colSpan={columns.length}>
                  No routes match.
                </td>
              </Table.Row>
            )}
          </Table.Body>
        </Table.Root>
      </div>
      <div class="docs-table__pager">
        {/* Polite live region: a filter or page change is announced. */}
        <span role="status">
          {matches === 0
            ? 'No routes'
            : `Page ${table.state.pagination.pageIndex + 1} of ${table.getPageCount()}, ${matches} routes`}
        </span>
        <button
          type="button"
          disabled={!table.getCanPreviousPage()}
          onClick={() => table.previousPage()}
        >
          Previous
        </button>
        <button
          type="button"
          disabled={!table.getCanNextPage()}
          onClick={() => table.nextPage()}
        >
          Next
        </button>
      </div>
    </div>
  );
}
