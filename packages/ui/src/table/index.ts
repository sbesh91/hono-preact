// Served from the `hono-preact-ui/table` subpath, not the main entry: it is
// the only part of the package that needs `@tanstack/preact-table`, an
// optional peer.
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
export type {
  TableRootProps,
  TableHeadProps,
  TableBodyProps,
  TableRowProps,
  TableHeaderCellProps,
  TableHeaderCellState,
  TableCellProps,
} from './table.js';
