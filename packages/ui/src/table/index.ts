// Served from the `hono-preact-ui/table` subpath, not the main entry: it is
// the only part of the package that needs `@tanstack/preact-table` and
// `@tanstack/virtual-core`, both optional peers.
import {
  TableRoot,
  TableHead,
  TableBody,
  TableRow,
  TableHeaderCell,
  TableCell,
} from './table.js';

export const Table = {
  Root: TableRoot,
  Head: TableHead,
  Body: TableBody,
  Row: TableRow,
  HeaderCell: TableHeaderCell,
  Cell: TableCell,
};

export {
  TableRoot,
  TableHead,
  TableBody,
  TableRow,
  TableHeaderCell,
  TableCell,
};
export { useVirtualRows } from './use-virtual-rows.js';
export type {
  UseVirtualRowsOptions,
  VirtualRow,
  VirtualRows,
} from './use-virtual-rows.js';
export type {
  TableRootProps,
  TableHeadProps,
  TableBodyProps,
  TableRowProps,
  TableHeaderCellProps,
  TableHeaderCellState,
  TableCellProps,
} from './table.js';
