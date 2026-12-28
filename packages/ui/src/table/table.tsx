import { h, type ComponentChildren, type VNode } from 'preact';
import type { HTMLAttributes } from 'preact';
import {
  FlexRender,
  type Cell,
  type CellData,
  type Header,
  type RowData,
  type SortDirection,
  type TableFeatures,
} from '@tanstack/preact-table';
import { renderElement, type RenderProp } from '../render-element.js';

type PartProps<E extends HTMLElement, State = Record<never, never>> = {
  render?: RenderProp<State>;
  children?: ComponentChildren;
} & Omit<HTMLAttributes<E>, 'children'>;

export type TableRootProps = PartProps<HTMLTableElement>;
export function TableRoot({
  render,
  children,
  ...rest
}: TableRootProps): VNode {
  return renderElement({ render, defaultTag: 'table', props: rest, children });
}

export type TableHeadProps = PartProps<HTMLTableSectionElement>;
export function TableHead({
  render,
  children,
  ...rest
}: TableHeadProps): VNode {
  return renderElement({ render, defaultTag: 'thead', props: rest, children });
}

export type TableBodyProps = PartProps<HTMLTableSectionElement>;
export function TableBody({
  render,
  children,
  ...rest
}: TableBodyProps): VNode {
  return renderElement({ render, defaultTag: 'tbody', props: rest, children });
}

export type TableRowProps = PartProps<HTMLTableRowElement>;
export function TableRow({ render, children, ...rest }: TableRowProps): VNode {
  return renderElement({ render, defaultTag: 'tr', props: rest, children });
}

// The sorting members a column carries only when `rowSortingFeature` is
// registered. Without the feature they are absent at runtime too, so the
// header renders as a plain, non-interactive cell.
interface SortableColumn {
  getCanSort: () => boolean;
  getIsSorted: () => false | SortDirection;
  getToggleSortingHandler: () => undefined | ((event: unknown) => void);
}

function isSortableColumn(column: object): column is SortableColumn {
  return (
    'getCanSort' in column &&
    typeof column.getCanSort === 'function' &&
    column.getCanSort() === true
  );
}

const ARIA_SORT = { asc: 'ascending', desc: 'descending' } as const;

export interface TableHeaderCellState {
  sortable: boolean;
  direction: false | SortDirection;
}

export type TableHeaderCellProps<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
> = PartProps<HTMLTableCellElement, TableHeaderCellState> & {
  header: Header<TFeatures, TData, TValue>;
};

/**
 * A column header. Renders the column's `header` template unless given
 * children. For a sortable column it sets `aria-sort` and wraps its content in
 * a `<button>` that toggles the sort, so keyboard activation comes from the
 * button itself.
 */
export function TableHeaderCell<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>({
  header,
  render,
  children,
  ...rest
}: TableHeaderCellProps<TFeatures, TData, TValue>): VNode {
  const column = header.column;
  const sortable = !header.isPlaceholder && isSortableColumn(column);
  const direction = sortable ? column.getIsSorted() : false;
  const content = header.isPlaceholder
    ? null
    : (children ?? h(FlexRender<TFeatures, TData, TValue>, { header }));

  const inner = sortable
    ? h(
        'button',
        { type: 'button', onClick: column.getToggleSortingHandler() },
        content
      )
    : content;

  return renderElement({
    render,
    defaultTag: 'th',
    props: {
      scope: 'col',
      colSpan: header.colSpan > 1 ? header.colSpan : undefined,
      ...rest,
      'aria-sort': sortable
        ? direction
          ? ARIA_SORT[direction]
          : 'none'
        : undefined,
      'data-sortable': sortable ? '' : undefined,
      'data-sort-direction': direction || undefined,
      // Also handed over as a prop: a `render` function builds its own
      // element, and without this it would lose the sort button.
      children: inner,
    },
    state: { sortable, direction },
    children: inner,
  });
}

export type TableCellProps<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
> = PartProps<HTMLTableCellElement> & {
  cell: Cell<TFeatures, TData, TValue>;
};

/** A body cell. Renders the column's `cell` template unless given children. */
export function TableCell<
  TFeatures extends TableFeatures,
  TData extends RowData,
  TValue extends CellData = CellData,
>({
  cell,
  render,
  children,
  ...rest
}: TableCellProps<TFeatures, TData, TValue>): VNode {
  const content = children ?? h(FlexRender<TFeatures, TData, TValue>, { cell });
  return renderElement({
    render,
    defaultTag: 'td',
    // `children` as a prop too, so a `render` function gets the cell content.
    props: { ...rest, children: content },
    children: content,
  });
}
