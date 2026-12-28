// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/preact';
import { renderToString } from 'preact-render-to-string';
import { useState } from 'preact/hooks';
import {
  createColumnHelper,
  createSortedRowModel,
  rowSortingFeature,
  tableFeatures,
  useTable,
  type SortingState,
} from '@tanstack/preact-table';
import { Table } from '../table/index.js';
import * as ui from '../index.js';

afterEach(cleanup);

type Person = { name: string; age: number };
const DATA: Person[] = [
  { name: 'Grace', age: 45 },
  { name: 'Ada', age: 36 },
  { name: 'Linus', age: 28 },
];

const sorting = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
});
const sortHelper = createColumnHelper<typeof sorting, Person>();
const sortColumns = sortHelper.columns([
  sortHelper.accessor('name', { header: 'Name' }),
  sortHelper.accessor('age', {
    header: 'Age',
    cell: (ctx) => `${ctx.row.original.age} years`,
    enableSorting: false,
  }),
]);

function SortTable({
  sorting: controlled,
  onSortingChange,
}: {
  sorting?: SortingState;
  onSortingChange?: (next: SortingState) => void;
}) {
  const table = useTable({
    features: sorting,
    columns: sortColumns,
    data: DATA,
    ...(controlled && {
      state: { sorting: controlled },
      onSortingChange: (updater) =>
        onSortingChange?.(
          typeof updater === 'function' ? updater(controlled) : updater
        ),
    }),
  });
  return (
    <Table.Root>
      <Table.Head>
        {table.getHeaderGroups().map((group) => (
          <Table.Row key={group.id}>
            {group.headers.map((header) => (
              <Table.HeaderCell key={header.id} header={header} />
            ))}
          </Table.Row>
        ))}
      </Table.Head>
      <Table.Body>
        {table.getRowModel().rows.map((row) => (
          <Table.Row key={row.id}>
            {row.getAllCells().map((cell) => (
              <Table.Cell key={cell.id} cell={cell} />
            ))}
          </Table.Row>
        ))}
      </Table.Body>
    </Table.Root>
  );
}

const names = (root: Element) =>
  [...root.querySelectorAll('tbody tr')].map(
    (tr) => tr.querySelector('td')?.textContent
  );
const header = (root: Element, text: string) => {
  const th = [...root.querySelectorAll('th')].find(
    (el) => el.textContent === text
  );
  if (!th) throw new Error(`no header "${text}"`);
  return th;
};

describe('Table parts', () => {
  it('renders header and body cells from the column templates', () => {
    const { container } = render(<SortTable />);
    expect(container.querySelectorAll('thead th')).toHaveLength(2);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(container.querySelector('tbody td:nth-child(2)')?.textContent).toBe(
      '45 years'
    );
    expect(header(container, 'Name').getAttribute('scope')).toBe('col');
  });

  it('cycles ascending, descending, none from the header button', () => {
    const { container } = render(<SortTable />);
    const th = header(container, 'Name');
    const button = th.querySelector('button');
    if (!button) throw new Error('sortable header has no button');
    expect(button.getAttribute('type')).toBe('button');
    expect(th.getAttribute('aria-sort')).toBe('none');
    expect(names(container)).toEqual(['Grace', 'Ada', 'Linus']);

    fireEvent.click(button);
    expect(th.getAttribute('aria-sort')).toBe('ascending');
    expect(th.getAttribute('data-sort-direction')).toBe('asc');
    expect(names(container)).toEqual(['Ada', 'Grace', 'Linus']);

    fireEvent.click(button);
    expect(th.getAttribute('aria-sort')).toBe('descending');
    expect(names(container)).toEqual(['Linus', 'Grace', 'Ada']);

    fireEvent.click(button);
    expect(th.getAttribute('aria-sort')).toBe('none');
    expect(th.hasAttribute('data-sort-direction')).toBe(false);
    expect(names(container)).toEqual(['Grace', 'Ada', 'Linus']);
  });

  it('leaves a column with sorting disabled as a plain header', () => {
    const { container } = render(<SortTable />);
    const th = header(container, 'Age');
    expect(th.querySelector('button')).toBeNull();
    expect(th.hasAttribute('aria-sort')).toBe(false);
    expect(th.hasAttribute('data-sortable')).toBe(false);
  });

  it('reports the change and follows controlled sorting state', () => {
    const onSortingChange = vi.fn();
    function Controlled() {
      const [state, setState] = useState<SortingState>([
        { id: 'name', desc: true },
      ]);
      return (
        <SortTable
          sorting={state}
          onSortingChange={(next) => {
            onSortingChange(next);
            setState(next);
          }}
        />
      );
    }
    const { container } = render(<Controlled />);
    const th = header(container, 'Name');
    expect(th.getAttribute('aria-sort')).toBe('descending');
    expect(names(container)).toEqual(['Linus', 'Grace', 'Ada']);

    fireEvent.click(th.querySelector('button')!);
    expect(onSortingChange).toHaveBeenCalledWith([]);
    expect(th.getAttribute('aria-sort')).toBe('none');
  });

  it('renders a non-interactive header when the sorting feature is absent', () => {
    const plain = tableFeatures({});
    const helper = createColumnHelper<typeof plain, Person>();
    const columns = helper.columns([
      helper.accessor('name', { header: 'Name' }),
    ]);
    function Plain() {
      const table = useTable({ features: plain, columns, data: DATA });
      return (
        <Table.Root>
          <Table.Head>
            <Table.Row>
              {table.getHeaderGroups()[0].headers.map((h) => (
                <Table.HeaderCell key={h.id} header={h} />
              ))}
            </Table.Row>
          </Table.Head>
        </Table.Root>
      );
    }
    const { container } = render(<Plain />);
    const th = header(container, 'Name');
    expect(th.querySelector('button')).toBeNull();
    expect(th.hasAttribute('aria-sort')).toBe(false);
  });

  it('passes sort state to a render function and keeps caller children', () => {
    const plain = tableFeatures({ rowSortingFeature });
    const helper = createColumnHelper<typeof plain, Person>();
    const columns = helper.columns([
      helper.accessor('name', { header: 'Name' }),
    ]);
    const seen = vi.fn();
    function Custom() {
      const table = useTable({ features: plain, columns, data: DATA });
      const [h] = table.getHeaderGroups()[0].headers;
      const [cell] = table.getRowModel().rows[0].getAllCells();
      return (
        <table>
          <tbody>
            <tr>
              <Table.HeaderCell
                header={h}
                class="mine"
                render={(props, state) => {
                  seen(state);
                  return <th {...props} />;
                }}
              >
                Full name
              </Table.HeaderCell>
              <Table.Cell cell={cell}>override</Table.Cell>
            </tr>
          </tbody>
        </table>
      );
    }
    const { container } = render(<Custom />);
    expect(seen).toHaveBeenCalledWith({ sortable: true, direction: false });
    const th = container.querySelector('th');
    expect(th?.className).toBe('mine');
    expect(th?.querySelector('button')?.textContent).toBe('Full name');
    expect(container.querySelector('td')?.textContent).toBe('override');
  });

  it('renders to a string on the server', () => {
    const html = renderToString(<SortTable />);
    expect(html).toContain('<th scope="col" aria-sort="none" data-sortable');
    expect(html).toContain('<td>Grace</td>');
  });
});

describe('Table exports', () => {
  it('exposes every part on the namespace', () => {
    for (const part of [
      'Root',
      'Head',
      'Body',
      'Row',
      'HeaderCell',
      'Cell',
    ] as const) {
      expect(typeof Table[part]).toBe('function');
    }
  });

  it('stays out of the main entry, which must not need the table peer', () => {
    expect('Table' in ui).toBe(false);
  });
});
