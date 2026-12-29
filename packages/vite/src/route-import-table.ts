// Route registration without the import cost in the client entry (#356).
//
// A route table module declares every route's lazy import next to its path, so
// the bundler puts each hashed chunk name, and its preload dependency list, in
// whichever chunk holds the table: the always-loaded client entry. That cost
// grows with route count, and a visitor pays it for routes they never open.
//
// On the client this plugin splits each route table module in two:
//   - the module itself keeps the route paths, with every lazy import replaced
//     by a call into the `routeImports` runtime (iso `route-imports.ts`);
//   - a second module derived from the same file (`<file>?hp-route-table`)
//     holds the imports, and becomes a lazy chunk of its own.
//
// Both halves are a pure function of the file's source, so there is no state
// to keep in step between them, in a build or across dev-server edits. The
// server environment is untouched: it needs the whole table to render.

import * as path from 'node:path';
import { normalizePath, type Plugin } from 'vite';
import { parse } from '@babel/parser';
import _traverse from '@babel/traverse';
import MagicString from 'magic-string';
import {
  ROUTE_TABLE_QUERY,
  type RouteImportKeys,
} from '@hono-preact/iso/internal/contract';
import { BABEL_PARSER_PLUGINS } from './parser-options.js';
import {
  contentRoutesCall,
  getProperty,
  importThunk,
  propKeyName,
} from './route-node-ast.js';

// @babel/traverse ships CJS; under ESM interop the callable sits on `.default`.
const traverse =
  typeof _traverse === 'function'
    ? _traverse
    : (_traverse as { default: typeof _traverse }).default;

// Glob query that resolves every matched file to one empty module. Asking Vite
// for a glob's eager map under this query yields its key set alone, so Vite
// stays the only thing that expands a route glob.
const ROUTE_KEY_QUERY = '?hp-route-key';
const ROUTE_KEY_MODULE = '\0hono-preact:route-key';

const RUNTIME = 'hono-preact/internal/runtime';

interface Span {
  start: number;
  end: number;
}

export interface RouteImportSites {
  /** `import('spec')` expressions of route nodes' `view` / `layout` thunks. */
  imports: Array<Span & { specifier: string }>;
  /** `import.meta.glob('pattern')` calls passed to `contentRoutes`. */
  globs: Array<Span & { pattern: string }>;
}

/**
 * Find the lazy imports a module declares as route registration. A route node
 * is an object literal with a `path`; its `view` / `layout` count when written
 * as a bare `() => import('spec')` thunk without import options. A glob counts when it is the sole,
 * literal argument of `import.meta.glob` passed to `contentRoutes`. Any other
 * spelling is left as written and stays in the module that declares it.
 */
export function findRouteImportSites(code: string): RouteImportSites | null {
  let ast;
  try {
    ast = parse(code, {
      sourceType: 'module',
      plugins: BABEL_PARSER_PLUGINS,
      errorRecovery: true,
    });
  } catch {
    return null;
  }
  const sites: RouteImportSites = { imports: [], globs: [] };
  traverse(ast, {
    ObjectExpression(p) {
      const node = p.node;
      if (!node.properties.some((prop) => propKeyName(prop) === 'path')) return;
      for (const key of ['view', 'layout']) {
        const thunk = importThunk(getProperty(node, key));
        if (thunk?.start == null || thunk.end == null || thunk.options)
          continue;
        sites.imports.push({
          start: thunk.start,
          end: thunk.end,
          specifier: thunk.source.value,
        });
      }
    },
    CallExpression(p) {
      const call = contentRoutesCall(p.node);
      if (!call || call.glob.arguments.length !== 1) return;
      const { start, end } = call.glob;
      if (start == null || end == null) return;
      sites.globs.push({ start, end, pattern: call.globPattern });
    },
  });
  return sites.imports.length + sites.globs.length > 0 ? sites : null;
}

/** A route import site paired with its key, or left out when it has none. */
export type KeyOf = (specifier: string) => string | undefined;

/** The route table module with its lazy imports routed through the runtime. */
export function renderRouteModule(
  code: string,
  sites: RouteImportSites,
  keyOf: KeyOf,
  tableSpecifier: string,
  dir: string
): MagicString {
  const out = new MagicString(code);
  for (const site of sites.imports) {
    const key = keyOf(site.specifier);
    if (key === undefined) continue;
    out.overwrite(
      site.start,
      site.end,
      `__hpRoutes.import(${JSON.stringify(key)})`
    );
  }
  for (const site of sites.globs) {
    const pattern = JSON.stringify(site.pattern);
    out.overwrite(
      site.start,
      site.end,
      `__hpRoutes.glob(${pattern}, import.meta.glob(${pattern}, ` +
        `{ query: ${JSON.stringify(ROUTE_KEY_QUERY)}, import: 'default', eager: true }))`
    );
  }
  out.prepend(
    `import { routeImports as __hpRouteImports } from ${JSON.stringify(RUNTIME)};\n` +
      `const __hpRoutes = __hpRouteImports(() => import(${JSON.stringify(tableSpecifier)}), ${JSON.stringify(dir)});\n`
  );
  return out;
}

/** The import table module: every lazy import the route module gave up. */
export function renderRouteTable(
  sites: RouteImportSites,
  keyOf: KeyOf
): string {
  const imports = new Map<string, string>();
  for (const site of sites.imports) {
    const key = keyOf(site.specifier);
    if (key !== undefined) imports.set(key, site.specifier);
  }
  const globs = new Set(sites.globs.map((site) => site.pattern));
  const entry = (key: string, value: string): string =>
    `    ${JSON.stringify(key)}: ${value},\n`;
  return (
    `export default {\n  imports: {\n` +
    [...imports]
      .map(([key, spec]) => entry(key, `() => import(${JSON.stringify(spec)})`))
      .join('') +
    `  },\n  globs: {\n` +
    [...globs]
      .map((p) => entry(p, `import.meta.glob(${JSON.stringify(p)})`))
      .join('') +
    `  },\n};\n`
  );
}

/** The subset of a Rollup output chunk {@link collectRouteImportKeys} reads. */
export interface RouteImportChunkLike {
  type?: 'chunk' | 'asset';
  fileName: string;
  isDynamicEntry?: boolean;
  facadeModuleId?: string | null;
}

/**
 * Map each route chunk's URL to its route import key, for the server to stamp
 * on that chunk's preload hint. A chunk qualifies only as the dynamic-entry
 * facade of a module an import table imports: importing it by URL then yields
 * that module's own exports.
 */
export function collectRouteImportKeys(
  bundle: Record<string, RouteImportChunkLike>,
  root: string,
  dynamicImportersOf: (id: string) => readonly string[]
): RouteImportKeys {
  const keys: RouteImportKeys = {};
  for (const chunk of Object.values(bundle)) {
    const id = chunk.facadeModuleId;
    if (chunk.type === 'asset' || !chunk.isDynamicEntry || !id) continue;
    if (!dynamicImportersOf(id).some((i) => i.endsWith(ROUTE_TABLE_QUERY))) {
      continue;
    }
    keys['/' + chunk.fileName] = routeImportKey(root, id);
  }
  return keys;
}

/** The URL of every import table chunk in the bundle. */
export function routeTableUrls(
  bundle: Record<string, RouteImportChunkLike>
): string[] {
  return Object.values(bundle)
    .filter((chunk) => chunk.facadeModuleId?.endsWith(ROUTE_TABLE_QUERY))
    .map((chunk) => '/' + chunk.fileName);
}

/** A module's route import key: its path relative to the project root. */
export function routeImportKey(root: string, id: string): string {
  return normalizePath(path.relative(root, id));
}

export function routeImportTablePlugin(): Plugin {
  let root = '';
  return {
    name: 'hono-preact:route-import-table',
    enforce: 'pre',
    configResolved(config) {
      root = config.root;
    },
    resolveId(source) {
      if (source.endsWith(ROUTE_KEY_QUERY)) return ROUTE_KEY_MODULE;
    },
    load(id) {
      if (id === ROUTE_KEY_MODULE) return 'export default 0;';
    },
    async transform(code, id) {
      if (this.environment?.name !== 'client') return;
      const isTable = id.endsWith(ROUTE_TABLE_QUERY);
      const file = isTable ? id.slice(0, -ROUTE_TABLE_QUERY.length) : id;
      if (!/\.[jt]sx?$/.test(file) || file.includes('/node_modules/')) return;
      // Cheap pre-filter ahead of the parse: most modules declare no routes.
      // A table request skips it, since only a module that had sites asks.
      if (
        !isTable &&
        ((!code.includes('import(') && !code.includes('import.meta.glob')) ||
          !/\b(?:view|layout|contentRoutes)\b/.test(code))
      ) {
        return;
      }

      const sites = findRouteImportSites(code);
      if (!sites) return;

      // A route import's key is the root-relative path of the module the
      // bundler resolves it to: the one name the build output can be matched
      // back to. An import that resolves outside the project's own modules
      // has no such name and is left where it was written.
      const keys = new Map<string, string>();
      for (const { specifier } of sites.imports) {
        if (keys.has(specifier)) continue;
        const resolved = await this.resolve(specifier, file);
        if (!resolved || resolved.external) continue;
        if (resolved.id.includes('\0') || resolved.id.includes('?')) continue;
        keys.set(specifier, routeImportKey(root, resolved.id));
      }
      const keyOf: KeyOf = (specifier) => keys.get(specifier);

      if (isTable) return { code: renderRouteTable(sites, keyOf), map: null };
      if (keys.size === 0 && sites.globs.length === 0) return;

      const dir = routeImportKey(root, path.dirname(file));
      const out = renderRouteModule(
        code,
        sites,
        keyOf,
        normalizePath(file) + ROUTE_TABLE_QUERY,
        dir === '' ? '' : dir + '/'
      );
      return { code: out.toString(), map: out.generateMap({ hires: true }) };
    },
  };
}
