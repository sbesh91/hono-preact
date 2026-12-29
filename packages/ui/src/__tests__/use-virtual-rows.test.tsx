// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/preact';
import { renderToString } from 'preact-render-to-string';
import { useRef } from 'preact/hooks';
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  tableFeatures,
  useTable,
} from '@tanstack/preact-table';
import { Table } from '../table/index.js';
import * as uiTable from '../table/index.js';
import { useVirtualRows } from '../table/use-virtual-rows.js';
import * as ui from '../index.js';

afterEach(cleanup);

type Item = { n: number };
const ROW = 20;
const VIEWPORT = 100;
const OVERSCAN = 2;
const makeData = (count: number): Item[] =>
  Array.from({ length: count }, (_, n) => ({ n }));
const DATA = makeData(1000);

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});
const helper = createColumnHelper<typeof features, Item>();
const columns = helper.columns([helper.accessor('n', { header: 'N' })]);

function VirtualTable({
  data = DATA,
  initialHeight,
  measuredHeight,
}: {
  data?: Item[];
  initialHeight?: number;
  // When set, every row reports this height and is measured.
  measuredHeight?: number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const table = useTable({ features, columns, data });
  const { rows, before, after, virtualizer, measureElement } = useVirtualRows({
    rows: table.getRowModel().rows,
    scrollRef,
    estimateSize: ROW,
    overscan: OVERSCAN,
    initialHeight,
  });
  return (
    <div
      // happy-dom has no layout, so the viewport height is given by hand.
      ref={(el) => {
        if (el) Object.defineProperty(el, 'clientHeight', { value: VIEWPORT });
        scrollRef.current = el;
      }}
    >
      <Table.Root>
        <Table.Head>
          <Table.Row>
            {table.getHeaderGroups()[0].headers.map((header) => (
              <Table.HeaderCell key={header.id} header={header} />
            ))}
          </Table.Row>
        </Table.Head>
        <Table.Body
          data-before={before}
          data-after={after}
          data-first-key={virtualizer.getVirtualItems()[0]?.key}
        >
          {rows.map(({ row, index }) => (
            <Table.Row
              key={row.id}
              aria-rowindex={index + 2}
              render={
                measuredHeight === undefined ? undefined : (
                  <tr
                    data-index={index}
                    ref={(el: HTMLTableRowElement | null) => {
                      // happy-dom has no layout, so the height is given by hand.
                      if (el)
                        Object.defineProperty(el, 'offsetHeight', {
                          value: measuredHeight,
                          configurable: true,
                        });
                      measureElement(el);
                    }}
                  />
                )
              }
            >
              {row.getAllCells().map((cell) => (
                <Table.Cell key={cell.id} cell={cell} />
              ))}
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
    </div>
  );
}

const cells = (root: Element) =>
  [...root.querySelectorAll('tbody td')].map((td) => Number(td.textContent));
const spacers = (root: Element) => {
  const body = root.querySelector('tbody')!;
  return [
    Number(body.getAttribute('data-before')),
    Number(body.getAttribute('data-after')),
  ];
};
async function scrollTo(root: Element, top: number) {
  const scroller = root.firstElementChild!;
  await act(async () => {
    scroller.scrollTop = top;
    fireEvent.scroll(scroller);
  });
}

describe('useVirtualRows', () => {
  it('renders only the window of rows, with the rest as spacer height', () => {
    const { container } = render(<VirtualTable />);
    // 5 rows fill the 100px viewport; overscan adds 2 below.
    expect(cells(container)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(spacers(container)).toEqual([0, (1000 - 7) * ROW]);
  });

  it('moves the window on scroll', async () => {
    const { container } = render(<VirtualTable />);
    await scrollTo(container, 200 * ROW);
    expect(cells(container)).toEqual([
      198, 199, 200, 201, 202, 203, 204, 205, 206,
    ]);
    expect(spacers(container)).toEqual([198 * ROW, (1000 - 207) * ROW]);
    expect(
      container.querySelector('tbody tr')?.getAttribute('aria-rowindex')
    ).toBe('200');
  });

  it('follows the sorted row model', async () => {
    const { container } = render(<VirtualTable />);
    const sort = container.querySelector('th button')!;
    // Numbers sort descending first.
    await act(async () => void fireEvent.click(sort));
    expect(cells(container)).toEqual([999, 998, 997, 996, 995, 994, 993]);
    // Items are keyed by row id, not position, so a measured height follows
    // its row. Row ids are the data index, and row 999 is now first.
    expect(
      container.querySelector('tbody')?.getAttribute('data-first-key')
    ).toBe('999');
  });

  it('picks up a row model that shrinks under the window', async () => {
    const { container, rerender } = render(<VirtualTable />);
    await scrollTo(container, 200 * ROW);
    await act(async () => rerender(<VirtualTable data={makeData(3)} />));
    expect(cells(container)).toEqual([0, 1, 2]);
    expect(spacers(container)).toEqual([0, 0]);
  });

  it('places the window by measured row heights, not the estimate', async () => {
    const { container } = render(<VirtualTable measuredHeight={30} />);
    await scrollTo(container, 150);
    // At 30px a row, 150px down is row 5; the 20px estimate would say row 7.
    expect(cells(container)[0]).toBe(5 - OVERSCAN);
    expect(spacers(container)[0]).toBe(3 * 30);
  });

  it('renders the rows that fit initialHeight on the server, stably', () => {
    const html = renderToString(<VirtualTable initialHeight={VIEWPORT} />);
    expect(html).toBe(
      renderToString(<VirtualTable initialHeight={VIEWPORT} />)
    );
    expect(html.match(/<td>/g)).toHaveLength(7);
    expect(html).toContain(`data-after="${(1000 - 7) * ROW}"`);
    // With no assumed height there is no window to render.
    expect(renderToString(<VirtualTable />)).not.toContain('<td>');
  });

  it('stays out of the main and table entries, which must not need virtual-core', () => {
    expect('useVirtualRows' in ui).toBe(false);
    expect('useVirtualRows' in uiTable).toBe(false);
  });
});
