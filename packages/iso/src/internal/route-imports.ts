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
    // Head only: the server writes its hints there, and markup injected into
    // the body must not be able to name a module for this code to import.
    for (const link of document.head.querySelectorAll<HTMLLinkElement>(
      `link[rel="modulepreload"][${ROUTE_MODULE_ATTR}]`
    )) {
      const hintKey = link.getAttribute(ROUTE_MODULE_ATTR);
      if (hintKey) hinted.set(hintKey, link.href);
    }
  }
  return hinted.get(key);
}

/**
 * A glob key as a route import key. Vite keys a glob entry relative to the
 * module that declares it (`./a.mdx`, `../content/a.mdx`), or from the project
 * root (`/src/a.mdx`) when the pattern is absolute or aliased.
 */
function globRouteKey(dir: string, globKey: string): string {
  if (globKey.startsWith('/')) return globKey.slice(1);
  const out = dir.split('/').filter(Boolean);
  for (const segment of globKey.split('/')) {
    if (segment === '..') out.pop();
    else if (segment !== '.') out.push(segment);
  }
  return out.join('/');
}

/**
 * The client-side loader for one route table module's lazy imports.
 *
 * A route module the server hinted (a route the served page matched) is
 * imported straight from its chunk URL, so hydration never waits on the import
 * table. Every other route module resolves through the table, which loads when
 * the browser is idle or on the first navigation that needs it, whichever
 * comes first.
 *
 * `dir` is the table module's root-relative directory with a trailing slash,
 * which {@link globRouteKey} resolves a glob key against.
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

  // `requestIdleCallback` is not Baseline; a timer keeps the first navigation
  // from paying for the table where it is missing.
  const whenIdle =
    typeof requestIdleCallback === 'function'
      ? requestIdleCallback
      : setTimeout;
  whenIdle(() => void load());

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
            resolve(globRouteKey(dir, k), (table) => table.globs[pattern]?.[k]),
        ])
      ),
  };
}

export function __resetRouteImportHintsForTesting(): void {
  hinted = undefined;
}
