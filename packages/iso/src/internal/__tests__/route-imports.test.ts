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
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.head.innerHTML = '';
  document.body.innerHTML = '';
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

  it('resolves parent-relative and root-relative glob keys to route keys', async () => {
    hint('src/content/a.mdx', 'parent');
    hint('lib/b.mdx', 'root');
    const load = vi.fn(async () => ({ default: table }));
    const glob = routeImports(load, 'src/pages/').glob('x', {
      '../content/a.mdx': 0,
      '/lib/b.mdx': 0,
    });
    expect(await glob['../content/a.mdx']()).toHaveProperty(
      'default',
      'parent'
    );
    expect(await glob['/lib/b.mdx']()).toHaveProperty('default', 'root');
    expect(load).not.toHaveBeenCalled();
  });

  it('ignores a hint outside the document head', async () => {
    hint('src/pages/home.tsx', 'injected');
    document.body.append(document.head.firstChild!);
    const routes = routeImports(async () => ({ default: table }), 'src/');
    expect(await routes.import('src/pages/home.tsx')).toEqual({
      default: 'home',
    });
  });

  it('ignores a hint for a chunk on another origin', async () => {
    hint('src/pages/home.tsx', 'unused');
    document.head.querySelector('link')!.href = 'https://other.example/x.js';
    const routes = routeImports(async () => ({ default: table }), 'src/');
    expect(await routes.import('src/pages/home.tsx')).toEqual({
      default: 'home',
    });
  });

  it('waits for the page to load before warming the table', () => {
    vi.stubGlobal('requestIdleCallback', (run: () => void) => run());
    const state = vi.spyOn(document, 'readyState', 'get');
    state.mockReturnValue('loading');
    const load = vi.fn(async () => ({ default: table }));
    routeImports(load, 'src/');
    expect(load).not.toHaveBeenCalled();
    dispatchEvent(new Event('load'));
    expect(load).toHaveBeenCalledOnce();
    state.mockRestore();
  });

  it('warms the table on a timer where requestIdleCallback is missing', () => {
    vi.stubGlobal('requestIdleCallback', undefined);
    vi.useFakeTimers();
    const load = vi.fn(async () => ({ default: table }));
    routeImports(load, 'src/');
    expect(load).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(load).toHaveBeenCalledOnce();
  });

  it('rejects with the key when the table does not hold it', async () => {
    const routes = routeImports(async () => ({ default: table }), '');
    await expect(routes.import('src/missing.tsx')).rejects.toThrow(
      "route import 'src/missing.tsx' is missing from its import table"
    );
  });
});
