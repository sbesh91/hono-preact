import { ROUTE_MODULE_ATTR } from './contract.js';

type LazyModule = () => Promise<unknown>;

/**
 * A route table module's lazy imports, held in a chunk of their own (emitted
 * by vite `route-import-table.ts`). `imports` is keyed by each module's
 * root-relative path; `globs` holds each `import.meta.glob` map under its
 * pattern.
 */
export interface RouteImportTable {
  imports: Record<string, LazyModule>;
  globs: Record<string, Record<string, LazyModule>>;
}

type LoadTable = () => Promise<{ default: RouteImportTable }>;

// Route import key -> chunk URL, read once from the hints the server stamped
// on the served document. The document belongs to one build, so a hint stays
// valid for as long as the page lives.
let hinted: Map<string, string> | undefined;

function hintedUrl(key: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  if (!hinted) {
    hinted = new Map();
    for (const link of document.querySelectorAll<HTMLLinkElement>(
      `link[${ROUTE_MODULE_ATTR}]`
    )) {
      const hintKey = link.getAttribute(ROUTE_MODULE_ATTR);
      if (hintKey) hinted.set(hintKey, link.href);
    }
  }
  return hinted.get(key);
}

/**
 * The client-side loader for one route table module's lazy imports.
 *
 * A route module the server hinted (a route the served page matched) is
 * imported straight from its chunk URL, so hydration never waits on the import
 * table. Every other route module resolves through the table, which loads when
 * the browser is idle or on the first navigation that needs it.
 *
 * `dir` is the table module's root-relative directory with a trailing slash,
 * which turns a glob key (`./docs/a.mdx`) into a route import key.
 */
export function routeImports(load: LoadTable, dir: string) {
  const resolve = (
    key: string,
    pick: (table: RouteImportTable) => LazyModule | undefined
  ): Promise<unknown> => {
    const url = hintedUrl(key);
    if (url) return import(/* @vite-ignore */ url);
    return load().then(({ default: table }) => {
      const lazy = pick(table);
      if (!lazy) {
        throw new Error(
          `hono-preact: route import '${key}' is missing from its import table.`
        );
      }
      return lazy();
    });
  };

  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(() => void load());
  }

  return {
    /** A route node's `view` / `layout` import. */
    import: (key: string): Promise<unknown> =>
      resolve(key, (table) => table.imports[key]),
    /**
     * An `import.meta.glob` map. `keys` is the same glob's key set, expanded
     * by Vite, so the route paths are known without loading the table.
     */
    glob: (
      pattern: string,
      keys: Record<string, unknown>
    ): Record<string, LazyModule> =>
      Object.fromEntries(
        Object.keys(keys).map((k) => [
          k,
          () =>
            resolve(
              k.startsWith('./') ? dir + k.slice(2) : k,
              (table) => table.globs[pattern]?.[k]
            ),
        ])
      ),
  };
}

export function __resetRouteImportHintsForTesting(): void {
  hinted = undefined;
}
