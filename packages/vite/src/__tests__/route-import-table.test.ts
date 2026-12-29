import { describe, it, expect } from 'vitest';
import {
  collectRouteImportKeys,
  routeTableUrls,
  findRouteImportSites,
  renderRouteModule,
  renderRouteTable,
  routeImportTablePlugin,
  type KeyOf,
} from '../route-import-table.js';
import { parseExpression } from '@babel/parser';
import { importThunkSpecifier } from '../route-node-ast.js';
import { preloadImportTables } from '../route-preload.js';

const SOURCE = `
import { defineRoutes, contentRoutes } from 'hono-preact';
const helper = () => import('./not-a-route.js');
export default defineRoutes([
  { path: '/', view: () => import('./pages/home.js') },
  {
    path: '/docs',
    layout: () => import('./components/DocsLayout.js'),
    children: [
      ...contentRoutes(import.meta.glob('./pages/docs/**/*.mdx'), {}),
      { path: 'wrapped', view: () => import('./pages/wrapped.js').then(wrap) },
      { path: 'alias', view: () => import('@/pages/alias.js') },
    ],
  },
]);
`;

const keyOf: KeyOf = (specifier) =>
  specifier.startsWith('./')
    ? 'src/' + specifier.slice(2).replace(/\.js$/, '.tsx')
    : undefined;

describe('findRouteImportSites', () => {
  it('finds bare view/layout thunks of route nodes and contentRoutes globs', () => {
    const sites = findRouteImportSites(SOURCE)!;
    expect(sites.imports.map((s) => s.specifier)).toEqual([
      './pages/home.js',
      './components/DocsLayout.js',
      '@/pages/alias.js',
    ]);
    expect(sites.globs.map((s) => s.pattern)).toEqual([
      './pages/docs/**/*.mdx',
    ]);
  });

  it('spans exactly the import expression and the glob call', () => {
    const sites = findRouteImportSites(SOURCE)!;
    const text = (s: { start: number; end: number }) =>
      SOURCE.slice(s.start, s.end);
    expect(text(sites.imports[0])).toBe(`import('./pages/home.js')`);
    expect(text(sites.globs[0])).toBe(
      `import.meta.glob('./pages/docs/**/*.mdx')`
    );
  });

  it('leaves a glob with options, and a module with no route imports, alone', () => {
    expect(
      findRouteImportSites(
        `contentRoutes(import.meta.glob('./a/*.mdx', { eager: true }))`
      )
    ).toBeNull();
    expect(
      findRouteImportSites(`const x = { view: () => import('./a.js') };`)
    ).toBeNull();
  });

  it('leaves an import with options in the module that declares it', () => {
    const withOptions = `[{ path: '/', view: () => import('./a.js', { with: {} }) }]`;
    expect(findRouteImportSites(withOptions)).toBeNull();
    // Still a route import to the consumers that only read its specifier.
    const view = parseExpression(`() => import('./a.js', { with: {} })`);
    expect(importThunkSpecifier(view)).toBe('./a.js');
  });
});

describe('renderRouteModule / renderRouteTable', () => {
  const sites = findRouteImportSites(SOURCE)!;
  const moduleCode = renderRouteModule(
    SOURCE,
    sites,
    keyOf,
    '/app/src/routes.ts?hp-route-table',
    'src/'
  ).toString();
  const tableCode = renderRouteTable(sites, keyOf);

  it('routes keyed imports through the runtime and keeps the rest as written', () => {
    expect(moduleCode).toContain(
      `view: () => __hpRoutes.import("src/pages/home.tsx")`
    );
    expect(moduleCode).toContain(
      `layout: () => __hpRoutes.import("src/components/DocsLayout.tsx")`
    );
    // No key (unresolvable to a project module), a non-bare thunk, and a
    // dynamic import that is not route registration all stay put.
    expect(moduleCode).toContain(`import('@/pages/alias.js')`);
    expect(moduleCode).toContain(`import('./pages/wrapped.js').then(wrap)`);
    expect(moduleCode).toContain(`import('./not-a-route.js')`);
    expect(moduleCode).not.toContain(`import('./pages/home.js')`);
  });

  it('asks Vite for the glob key set and hands the pattern to the runtime', () => {
    expect(moduleCode).toContain(
      `contentRoutes(__hpRoutes.glob("./pages/docs/**/*.mdx", ` +
        `import.meta.glob("./pages/docs/**/*.mdx", ` +
        `{ query: "?hp-route-key", import: 'default', eager: true })), {})`
    );
  });

  it('binds the runtime to this module`s table and directory', () => {
    expect(moduleCode).toContain(
      `__hpRouteImports(() => import("/app/src/routes.ts?hp-route-table"), "src/")`
    );
  });

  it('holds in the table exactly the imports the module gave up', () => {
    expect(tableCode).toContain(
      `"src/pages/home.tsx": () => import("./pages/home.js")`
    );
    expect(tableCode).toContain(
      `"src/components/DocsLayout.tsx": () => import("./components/DocsLayout.js")`
    );
    expect(tableCode).toContain(
      `"./pages/docs/**/*.mdx": import.meta.glob("./pages/docs/**/*.mdx")`
    );
    expect(tableCode).not.toContain('alias');
    expect(tableCode).not.toContain('wrapped');
  });
});

describe('routeImportTablePlugin', () => {
  const plugin = routeImportTablePlugin();
  const transform = (envName: string, id: string) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (plugin.transform as any).call(
      {
        environment: { name: envName },
        resolve: async (spec: string) =>
          spec.startsWith('./')
            ? { id: '/app/src/' + spec.slice(2).replace(/\.js$/, '.tsx') }
            : null,
      },
      SOURCE,
      id
    );
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (plugin.configResolved as any)({ root: '/app' });

  it('derives both halves from the same source, keyed by resolved module path', async () => {
    const mod = await transform('client', '/app/src/routes.ts');
    const table = await transform(
      'client',
      '/app/src/routes.ts?hp-route-table'
    );
    expect(mod.code).toContain(`__hpRoutes.import("src/pages/home.tsx")`);
    expect(mod.code).toContain(`import("/app/src/routes.ts?hp-route-table")`);
    expect(table.code).toContain(
      `"src/pages/home.tsx": () => import("./pages/home.js")`
    );
  });

  it('leaves the server environment and non-table queries untouched', async () => {
    expect(await transform('ssr', '/app/src/routes.ts')).toBeUndefined();
    expect(await transform('client', '/app/src/routes.ts?raw')).toBeUndefined();
  });
});

describe('collectRouteImportKeys', () => {
  const table = '/app/src/routes.ts?hp-route-table';
  const importers: Record<string, string[]> = {
    '/app/src/pages/home.tsx': [table],
    '/app/src/pages/merged.tsx': [table],
    '/app/src/widget.tsx': ['/app/src/pages/home.tsx'],
  };
  const keys = collectRouteImportKeys(
    {
      home: {
        fileName: 'static/home-1.js',
        isDynamicEntry: true,
        facadeModuleId: '/app/src/pages/home.tsx',
      },
      // Lazily imported, but not by an import table.
      widget: {
        fileName: 'static/widget-1.js',
        isDynamicEntry: true,
        facadeModuleId: '/app/src/widget.tsx',
      },
      // A route module merged into a shared chunk has no facade: the chunk's
      // exports are not the module's, so it must not be hinted.
      shared: { fileName: 'static/shared-1.js', facadeModuleId: null },
      css: { type: 'asset', fileName: 'static/a.css' },
    },
    '/app',
    (id) => importers[id] ?? []
  );

  it('keys only dynamic-entry facades an import table imports', () => {
    expect(keys).toEqual({ '/static/home-1.js': 'src/pages/home.tsx' });
  });
});

describe('preloadImportTables', () => {
  const tables = routeTableUrls({
    table: {
      fileName: 'static/routes-1.js',
      facadeModuleId: '/app/src/routes.ts?hp-route-table',
    },
    home: { fileName: 'static/home-1.js', facadeModuleId: '/app/src/home.tsx' },
  });

  it('adds the table to exactly the routes with an unhinted module', () => {
    const map = { '/': ['/static/home-1.js'], '/merged': [] };
    preloadImportTables(
      map,
      [
        // Sources carry the extension as written; ids the resolved one.
        { pattern: '/', sources: ['/app/src/home.js'] },
        { pattern: '/merged', sources: ['/app/src/home.js', '/app/src/m.js'] },
      ],
      ['/app/src/home.tsx'],
      tables
    );
    expect(map).toEqual({
      '/': ['/static/home-1.js'],
      '/merged': ['/static/routes-1.js'],
    });
  });
});
