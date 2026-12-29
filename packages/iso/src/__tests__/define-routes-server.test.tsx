// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import { h } from 'preact';
import { useContext } from 'preact/hooks';
import { render, waitFor } from '@testing-library/preact';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import { defineRoutes, Routes } from '../define-routes.js';
import { RouteLocationsContext } from '../internal/route-locations.js';
import { defineServerMiddleware } from '../define-middleware.js';
import { createRouteCapture } from './route-test-helpers.js';

const noopView = () => Promise.resolve({ default: () => null });
const noopLayout = () =>
  Promise.resolve({
    default: ({ children }: { children: unknown }) => children as never,
  });
const noopServer = () => Promise.resolve({});

const a = defineServerMiddleware(async (_c, next) => {
  await next();
});
const b = defineServerMiddleware(async (_c, next) => {
  await next();
});

describe('defineRoutes: per-route location plumbing', () => {
  it('installs RouteLocationsProvider for a page-level server module', async () => {
    let observed: any = null;
    const Probe = () => {
      observed = useContext(RouteLocationsContext);
      return null;
    };

    const manifest = defineRoutes([
      {
        path: '/foo/:id',
        view: () => Promise.resolve({ default: Probe }),
        server: () => Promise.resolve({ __moduleKey: 'pages/foo' }),
      },
    ]);

    history.replaceState(null, '', '/foo/123');
    render(h(LocationProvider, null, h(Routes, { routes: manifest })));

    await waitFor(() => expect(observed).toBeInstanceOf(Map));
    const loc = observed.get('pages/foo');
    expect(loc).toBeDefined();
    expect(loc.path).toBe('/foo/123');
    expect(loc.pathParams).toEqual({ id: '123' });
  });
});

describe('defineRoutes: the outgoing route during a pending navigation', () => {
  // preact-iso keeps the outgoing route mounted while the incoming one loads,
  // and `useLocation()` reports the incoming URL from the moment of the push.
  // A page that followed it re-ran its own loaders against the URL it was
  // leaving (a wasted request, and its view dropped to the loading state), and
  // re-diffed its whole tree inside the click.
  function setup() {
    const seen: string[] = [];
    const ListView = () => {
      const loc = useContext(RouteLocationsContext).get('pages/list');
      seen.push(`${loc?.path}?${new URLSearchParams(loc?.searchParams)}`);
      return h('p', null, 'list');
    };
    let releaseDetail!: () => void;
    const detailLoaded = new Promise<void>((resolve) => {
      releaseDetail = resolve;
    });
    const manifest = defineRoutes([
      {
        path: '/list',
        view: () => Promise.resolve({ default: ListView }),
        server: () => Promise.resolve({ __moduleKey: 'pages/list' }),
      },
      {
        path: '/list/:id',
        view: () =>
          detailLoaded.then(() => ({ default: () => h('p', null, 'detail') })),
        server: () => Promise.resolve({ __moduleKey: 'pages/detail' }),
      },
    ]);
    const { Capture, nav } = createRouteCapture();
    history.replaceState(null, '', '/list');
    const view = render(
      h(
        LocationProvider,
        null,
        h(Capture, null),
        h(Routes, { routes: manifest })
      )
    );
    return { seen, nav, releaseDetail, view };
  }

  it('keeps its own location and does not re-render while the next route loads', async () => {
    const { seen, nav, releaseDetail, view } = setup();
    await waitFor(() => expect(seen).toEqual(['/list?']));

    nav('/list/7');
    // Let the navigation render flush and the incoming route suspend.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(location.pathname).toBe('/list/7');
    expect(view.container.textContent).toBe('list');
    expect(seen).toEqual(['/list?']);

    releaseDetail();
    await waitFor(() => expect(view.container.textContent).toBe('detail'));
    expect(seen).toEqual(['/list?']);
  });

  it('still follows a search-only change on the same route', async () => {
    const { seen, nav } = setup();
    await waitFor(() => expect(seen).toEqual(['/list?']));

    nav('/list?page=2');
    await waitFor(() => expect(seen.at(-1)).toBe('/list?page=2'));
  });
});

describe('routeUse', () => {
  it('a server-bearing leaf under a guarded grouping is gated with no pageUse export', () => {
    const gate = defineServerMiddleware(async (_c, next) => {
      await next();
    });
    const m = defineRoutes([
      {
        path: '/admin',
        use: [gate],
        children: [{ path: 'data', view: noopView, server: noopServer }],
      },
    ]);
    const byPath = new Map(m.routeUse.map((r) => [r.path, r.use]));
    // The loader RPC for /admin/data resolves to the gate purely from the tree,
    // with no `pageUse` export anywhere.
    expect(byPath.get('/admin/data')).toEqual([gate]);
  });

  it('composes routeUse outer-to-inner down the tree', () => {
    const m = defineRoutes([
      {
        path: '/app',
        layout: noopLayout,
        children: [
          { path: 'open', view: noopView, server: noopServer },
          {
            path: 'area',
            use: [a],
            children: [
              { path: '', view: noopView, server: noopServer },
              {
                path: ':id',
                layout: noopLayout,
                use: [b],
                children: [{ path: '', view: noopView, server: noopServer }],
              },
            ],
          },
        ],
      },
    ]);
    const byPath = new Map(m.routeUse.map((r) => [r.path, r.use]));
    // server-bearing leaf with no guard in its ancestry.
    expect(byPath.get('/app/open')).toEqual([]);
    // '' child of the guarded `area` grouping inherits [a].
    expect(byPath.get('/app/area')).toEqual([a]);
    // '' child of the guarded `:id` layout inherits [a, b] outer-first.
    expect(byPath.get('/app/area/:id')).toEqual([a, b]);
    // Each matchable pattern appears exactly once (no duplicate entries).
    expect(m.routeUse.filter((r) => r.path === '/app/area/:id')).toHaveLength(
      1
    );
  });

  it('emits an entry for a view-only leaf (no server module)', () => {
    // Route-bound registry units can bind to a route whose logic is not
    // colocated, so routeUse must cover every matchable route, not just
    // server-bearing ones.
    const m = defineRoutes([
      { path: '/plain', view: noopView },
      {
        path: '/guarded',
        use: [a],
        children: [{ path: 'leaf', view: noopView }],
      },
    ]);
    const byPath = new Map(m.routeUse.map((r) => [r.path, r.use]));
    expect(byPath.has('/plain')).toBe(true);
    expect(byPath.get('/plain')).toEqual([]);
    // The view-only leaf still inherits its ancestor's composed gate chain.
    expect(byPath.get('/guarded/leaf')).toEqual([a]);
  });

  it('emits a subtree entry per children-bearing node carrying its own composed chain', () => {
    const m = defineRoutes([
      {
        path: '/app',
        layout: noopLayout,
        use: [a],
        children: [
          { path: '', view: noopView, use: [b] },
          { path: 'leaf', view: noopView },
        ],
      },
    ]);
    const byPath = new Map(m.routeUse.map((r) => [r.path, r.use]));
    // Subtree key: the layout node's own composed chain, WITHOUT the index
    // child's additions.
    expect(byPath.get('/app/*')).toEqual([a]);
    // Exact key: unchanged deepest-wins semantics (index child's chain).
    expect(byPath.get('/app')).toEqual([a, b]);
  });

  it('emits a subtree entry for a guard-only grouping node', () => {
    const m = defineRoutes([
      {
        path: '/admin',
        use: [a],
        children: [{ path: 'data', view: noopView }],
      },
    ]);
    const byPath = new Map(m.routeUse.map((r) => [r.path, r.use]));
    expect(byPath.get('/admin/*')).toEqual([a]);
    // The grouping node still has no exact entry of its own (no view/server).
    expect(byPath.has('/admin')).toBe(false);
  });

  it('a literal `*` child deepest-wins over the parent subtree key', () => {
    const m = defineRoutes([
      {
        path: '/docs',
        layout: noopLayout,
        use: [a],
        children: [
          { path: 'guide', view: noopView },
          { path: '*', view: noopView, use: [b] },
        ],
      },
    ]);
    const byPath = new Map(m.routeUse.map((r) => [r.path, r.use]));
    // The catch-all child and the layout subtree share the string '/docs/*';
    // the child's chain (a superset: inherited + own) wins the dedup, so the
    // collision's failure direction stays over-guarding.
    expect(byPath.get('/docs/*')).toEqual([a, b]);
  });

  it('a root layout subtree keys as /*', () => {
    const m = defineRoutes([
      {
        path: '/',
        layout: noopLayout,
        use: [a],
        children: [{ path: 'x', view: noopView }],
      },
    ]);
    const byPath = new Map(m.routeUse.map((r) => [r.path, r.use]));
    expect(byPath.get('/*')).toEqual([a]);
  });

  it('root-layout children key as top-level absolute paths (root reset)', () => {
    const m = defineRoutes([
      {
        path: '/',
        layout: noopLayout,
        use: [a],
        children: [
          { path: '', view: noopView },
          { path: 'x', view: noopView, server: noopServer },
          {
            path: '/y',
            use: [b],
            children: [{ path: 'z', view: noopView }],
          },
        ],
      },
    ]);
    const byPath = new Map(m.routeUse.map((r) => [r.path, r.use]));
    // Bare ('x') and slashed ('/y') child spellings both normalize to the
    // '/x' absolute form the type-level walker derives; never '//x'.
    expect(byPath.get('/x')).toEqual([a]);
    expect(byPath.get('/y/z')).toEqual([a, b]);
    expect(byPath.get('/y/*')).toEqual([a, b]);
    expect(byPath.get('/*')).toEqual([a]);
    // The empty-path index child shares the root's '/' key.
    expect(byPath.get('/')).toEqual([a]);
    // No doubled-slash spelling survives anywhere in the key set.
    expect([...byPath.keys()].filter((k) => k.includes('//'))).toEqual([]);
  });

  it('root-grouping children key as top-level absolute paths (root reset)', () => {
    const m = defineRoutes([
      {
        path: '/',
        use: [a],
        children: [{ path: 'x', view: noopView }],
      },
    ]);
    const byPath = new Map(m.routeUse.map((r) => [r.path, r.use]));
    expect(byPath.get('/x')).toEqual([a]);
    expect(byPath.get('/*')).toEqual([a]);
    expect(byPath.has('//x')).toBe(false);
  });
});

describe('defineRoutes: layout-level server plumbing', () => {
  it('allows a layout to declare server and installs a stable layout location', async () => {
    let observed: any = null;
    const Probe = () => {
      observed = useContext(RouteLocationsContext);
      return null;
    };

    // Layout component that renders the inner Router output as <main>.
    const Layout = ({ children }: { children: any }) =>
      h('main', null, children);

    const manifest = defineRoutes([
      {
        path: '/movies',
        layout: () => Promise.resolve({ default: Layout as any }),
        server: () => Promise.resolve({ __moduleKey: 'pages/movies-layout' }),
        children: [
          {
            path: ':id',
            view: () => Promise.resolve({ default: Probe }),
            server: () => Promise.resolve({ __moduleKey: 'pages/movie' }),
          },
        ],
      },
    ]);

    // Set the URL via history because LocationProvider in this preact-iso
    // version reads from window.location, not from a `url` prop.
    history.replaceState(null, '', '/movies/123');
    render(h(LocationProvider, null, h(Routes, { routes: manifest })));

    await waitFor(() => expect(observed?.get('pages/movie')).toBeDefined());
    const layoutLoc = observed.get('pages/movies-layout');
    const pageLoc = observed.get('pages/movie');
    expect(layoutLoc).toBeDefined();
    expect(layoutLoc.path).toBe('/movies');
    expect(pageLoc.path).toBe('/movies/123');
    expect(pageLoc.pathParams).toEqual({ id: '123' });
  });

  // ---------------------------------------------------------------------------
  // A layout's location must expose exactly the params the layout's OWN pattern
  // declares (#326). The wildcard capture that spans the child subtree is not
  // the layout's to see, and neither are the leaf's params.
  //
  // The old implementation stripped the wildcard by NAME, dropping any key
  // called `rest` or `0`. Those are preact-iso's two conventional names for a
  // catch-all capture, but nothing reserves them: a route that legitimately
  // declares `:rest` had its value silently deleted, so a layout `use` guard
  // read `undefined` for a param the URL really bound. That is a fail-open
  // shape, which is exactly what guardReadableParamSlots exists to prevent
  // elsewhere in the framework.
  // ---------------------------------------------------------------------------

  async function layoutParamsFor(
    layoutPath: string,
    childPath: string,
    url: string
  ): Promise<Record<string, string>> {
    let observed: any = null;
    const Probe = () => {
      observed = useContext(RouteLocationsContext);
      return null;
    };
    const Layout = ({ children }: { children: any }) =>
      h('main', null, children);

    const manifest = defineRoutes([
      {
        path: layoutPath,
        layout: () => Promise.resolve({ default: Layout as any }),
        server: () => Promise.resolve({ __moduleKey: 'pages/probe-layout' }),
        children: [
          {
            path: childPath,
            view: () => Promise.resolve({ default: Probe }),
            server: () => Promise.resolve({ __moduleKey: 'pages/probe-leaf' }),
          },
        ],
      },
    ]);

    history.replaceState(null, '', url);
    render(h(LocationProvider, null, h(Routes, { routes: manifest })));
    await waitFor(() =>
      expect(observed?.get('pages/probe-leaf')).toBeDefined()
    );
    return observed.get('pages/probe-layout').pathParams;
  }

  it('keeps a param the layout itself declares, even when it is named `rest`', async () => {
    // `/docs/:rest` is an ordinary user param that happens to collide with the
    // conventional catch-all name. The layout declares it, so the layout must
    // see its bound value rather than undefined.
    const params = await layoutParamsFor('/docs/:rest', 'x', '/docs/intro/x');
    expect(params).toEqual({ rest: 'intro' });
  });

  it('drops the wildcard capture spanning the child subtree', async () => {
    const params = await layoutParamsFor('/movies', ':id', '/movies/123');
    expect(params).toEqual({});
    expect(params).not.toHaveProperty('rest');
    expect(params).not.toHaveProperty('0');
  });

  it("keeps the layout's own params while dropping the leaf's", async () => {
    const params = await layoutParamsFor(
      '/org/:orgId',
      ':projectId',
      '/org/acme/p1'
    );
    expect(params).toEqual({ orgId: 'acme' });
  });
  it("a NESTED layout still sees its ancestor layout's params", async () => {
    // The load-bearing case for how the catch-all is identified. A layout's own
    // `layoutPathPattern` is RELATIVE to the enclosing layout group, because
    // walkRouteTree restarts `parentPath` for each inner Router. So the inner
    // layout's pattern here is `team/:teamId`, which knows nothing about
    // `:orgId`. Filtering the inner layout's params against that pattern would
    // strip `orgId` and leave an inner-layout `use` guard reading `undefined`
    // for a param the URL really bound: the same fail-open shape this filter
    // exists to avoid, one level up.
    let observed: any = null;
    const Probe = () => {
      observed = useContext(RouteLocationsContext);
      return null;
    };
    const L = ({ children }: any) => h('main', null, children);

    const manifest = defineRoutes([
      {
        path: '/org/:orgId',
        layout: () => Promise.resolve({ default: L as any }),
        server: () => Promise.resolve({ __moduleKey: 'outer' }),
        children: [
          {
            path: 'team/:teamId',
            layout: () => Promise.resolve({ default: L as any }),
            server: () => Promise.resolve({ __moduleKey: 'inner' }),
            children: [
              {
                path: ':taskId',
                view: () => Promise.resolve({ default: Probe }),
                server: () => Promise.resolve({ __moduleKey: 'leaf' }),
              },
            ],
          },
        ],
      },
    ]);

    history.replaceState(null, '', '/org/acme/team/t9/task1');
    render(h(LocationProvider, null, h(Routes, { routes: manifest })));
    await waitFor(() => expect(observed?.get('leaf')).toBeDefined());

    expect(observed.get('outer').pathParams).toEqual({ orgId: 'acme' });
    expect(observed.get('inner').pathParams).toEqual({
      orgId: 'acme',
      teamId: 't9',
    });
    // A nested layout's own path is the real absolute URL prefix it matched,
    // not the fragment its inner Router matched. Deriving it from the relative
    // pattern produced '/team/t9', a path that is not a URL and disagrees with
    // the params alongside it.
    expect(observed.get('outer').path).toBe('/org/acme');
    expect(observed.get('inner').path).toBe('/org/acme/team/t9');
    expect(observed.get('leaf').pathParams).toEqual({
      orgId: 'acme',
      teamId: 't9',
      taskId: 'task1',
    });
  });
  it('a descendant layout keeps an ANCESTOR-declared param named `rest`', async () => {
    // The catch-all name is only special when it is genuinely the catch-all.
    // Here `/docs/:rest` declares it at the OUTER layout, so every layout in
    // the subtree owns that value and must keep reading it.
    let observed: any = null;
    const Probe = () => {
      observed = useContext(RouteLocationsContext);
      return null;
    };
    const L = ({ children }: any) => h('main', null, children);

    const manifest = defineRoutes([
      {
        path: '/docs/:rest',
        layout: () => Promise.resolve({ default: L as any }),
        server: () => Promise.resolve({ __moduleKey: 'outer' }),
        children: [
          {
            path: 'sec/:secId',
            layout: () => Promise.resolve({ default: L as any }),
            server: () => Promise.resolve({ __moduleKey: 'inner' }),
            children: [
              {
                path: ':leafId',
                view: () => Promise.resolve({ default: Probe }),
                server: () => Promise.resolve({ __moduleKey: 'leaf' }),
              },
            ],
          },
        ],
      },
    ]);

    history.replaceState(null, '', '/docs/intro/sec/s1/x');
    render(h(LocationProvider, null, h(Routes, { routes: manifest })));
    await waitFor(() => expect(observed?.get('leaf')).toBeDefined());

    expect(observed.get('outer').pathParams).toEqual({ rest: 'intro' });
    expect(observed.get('inner').pathParams).toEqual({
      rest: 'intro',
      secId: 's1',
    });
  });
});
