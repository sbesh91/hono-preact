// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROUTE_MODULE_ATTR } from '../contract.js';
import {
  __resetRouteImportHintsForTesting,
  routeImports,
  type RouteImportTable,
} from '../route-imports.js';

const table: RouteImportTable = {
  imports: { 'src/pages/home.tsx': async () => ({ default: 'home' }) },
  globs: {
    './docs/*.mdx': { './docs/a.mdx': async () => ({ default: 'a' }) },
  },
};

function hint(key: string, value: string): void {
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.href = `data:text/javascript,export default ${JSON.stringify(value)}`;
  link.setAttribute(ROUTE_MODULE_ATTR, key);
  document.head.append(link);
}

afterEach(() => {
  document.head.innerHTML = '';
  __resetRouteImportHintsForTesting();
});

describe('routeImports', () => {
  it('resolves an unhinted import and glob entry through the table', async () => {
    const load = vi.fn(async () => ({ default: table }));
    const routes = routeImports(load, 'src/');
    expect(await routes.import('src/pages/home.tsx')).toEqual({
      default: 'home',
    });
    const glob = routes.glob('./docs/*.mdx', { './docs/a.mdx': 0 });
    expect(Object.keys(glob)).toEqual(['./docs/a.mdx']);
    expect(await glob['./docs/a.mdx']()).toEqual({ default: 'a' });
  });

  it('imports a hinted module from its chunk URL without loading the table', async () => {
    hint('src/pages/home.tsx', 'hinted-home');
    hint('src/docs/a.mdx', 'hinted-a');
    const load = vi.fn(async () => ({ default: table }));
    const routes = routeImports(load, 'src/');
    expect(await routes.import('src/pages/home.tsx')).toHaveProperty(
      'default',
      'hinted-home'
    );
    // A glob key is relative to the table module; `dir` makes it a route key.
    const glob = routes.glob('./docs/*.mdx', { './docs/a.mdx': 0 });
    expect(await glob['./docs/a.mdx']()).toHaveProperty('default', 'hinted-a');
    expect(load).not.toHaveBeenCalled();
  });

  it('rejects with the key when the table does not hold it', async () => {
    const routes = routeImports(async () => ({ default: table }), '');
    await expect(routes.import('src/missing.tsx')).rejects.toThrow(
      "route import 'src/missing.tsx' is missing from its import table"
    );
  });
});
