// Served from the `hono-preact-ui/table` subpath, not the main entry: it is
// the only part of the package that needs `@tanstack/preact-table`, an
// optional peer. `useVirtualRows` has its own subpath,
// `hono-preact-ui/table/virtual`, so this entry does not need
// `@tanstack/virtual-core`.
export * as Table from './parts.js';
