import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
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
];

// Defined once, outside the component: TanStack Table rebuilds its models
// whenever `features`, `columns`, or `data` change identity.
const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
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

// The parts keep no state: sorting lives in the table instance, and the
// header button drives it. Styling is in root.css (.docs-table*).
export function TableDemo() {
  const table = useTable({ features, columns, data: ROUTES });
  return (
    // Scrolls sideways on a narrow screen; focusable so the keyboard can too.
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
          {table.getRowModel().rows.map((row) => (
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
        </Table.Body>
      </Table.Root>
    </div>
  );
}
