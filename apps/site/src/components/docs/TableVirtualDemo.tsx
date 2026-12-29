import { useRef } from 'preact/hooks';
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  sortFns,
  tableFeatures,
  useTable,
} from '@tanstack/preact-table';
import { Table } from 'hono-preact-ui/table';
import { useVirtualRows } from 'hono-preact-ui/table/virtual';

type Request = { id: number; route: string; status: number; ms: number };

const ROUTES = ['/', '/docs/*', '/demo/projects', '/demo/tasks/:id', '/api'];
const STATUSES = [200, 200, 200, 304, 404, 500];
// Derived from the index, so the server and the browser build the same rows.
const REQUESTS: Request[] = Array.from({ length: 5000 }, (_, i) => ({
  id: i + 1,
  route: ROUTES[i % ROUTES.length],
  status: STATUSES[(i * 7) % STATUSES.length],
  ms: 4 + ((i * 37) % 240),
}));

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns,
});
const helper = createColumnHelper<typeof features, Request>();
const columns = helper.columns([
  helper.accessor('id', { header: 'Request' }),
  helper.accessor('route', {
    header: 'Route',
    cell: (ctx) => <code>{ctx.getValue()}</code>,
  }),
  helper.accessor('status', { header: 'Status' }),
  helper.accessor('ms', {
    header: 'Time',
    cell: (ctx) => `${ctx.getValue()} ms`,
  }),
]);

// A spacer stands in for the rows outside the window, so the scrollbar
// reflects the full list. Hidden from assistive tech: it is not data.
function Spacer({ height }: { height: number }) {
  if (height === 0) return null;
  return (
    <tr aria-hidden="true">
      <td colSpan={columns.length} style={{ height, padding: 0, border: 0 }} />
    </tr>
  );
}

// Styling is in root.css (.docs-table*): the wrap has a fixed height and
// scrolls, and the header cells are sticky.
export function TableVirtualDemo() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const table = useTable({ features, columns, data: REQUESTS });
  const allRows = table.getRowModel().rows;
  const { rows, before, after, measureElement } = useVirtualRows({
    rows: allRows,
    scrollRef,
    estimateSize: 39,
    // The wrap's height, so the server sends the first screen of rows.
    initialHeight: 352,
  });
  return (
    <div
      ref={scrollRef}
      class="docs-table-wrap docs-table-wrap--virtual"
      role="region"
      aria-label="Recent requests"
      tabIndex={0}
    >
      {/* The header is row 1, so the count and each index include it. */}
      <Table.Root class="docs-table" aria-rowcount={allRows.length + 1}>
        <Table.Head>
          {table.getHeaderGroups().map((group) => (
            <Table.Row key={group.id} aria-rowindex={1}>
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
          <Spacer height={before} />
          {rows.map(({ row, index }) => (
            <Table.Row
              key={row.id}
              class="docs-table__row"
              aria-rowindex={index + 2}
              // Measures the row, so the estimate only has to be close.
              render={<tr ref={measureElement} data-index={index} />}
            >
              {row.getAllCells().map((cell) => (
                <Table.Cell
                  key={cell.id}
                  cell={cell}
                  class="docs-table__cell"
                />
              ))}
            </Table.Row>
          ))}
          <Spacer height={after} />
        </Table.Body>
      </Table.Root>
    </div>
  );
}
