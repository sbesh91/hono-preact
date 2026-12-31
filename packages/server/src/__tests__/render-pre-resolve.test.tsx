import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import type { ComponentChildren } from 'preact';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import {
  defineRoutes,
  defineServerMiddleware,
  deny,
  redirect,
  Routes,
  type LoaderRef,
  type RoutesManifest,
} from '@hono-preact/iso';
import {
  _defineRouteLoader,
  type preResolveRoute,
} from '@hono-preact/iso/internal';
import { preloadRoutes } from '@hono-preact/iso/internal/runtime';
import { renderPage } from '../render.js';

// The comparison render: with `settle.on` false the request records that
// nothing was settled, so every guard host and loader takes the path it takes
// without this feature and suspends in the render.
const settle = vi.hoisted(() => ({ on: true }));
// Reached by path because the server package's tests typecheck against the
// built iso package, which does not export these two modules.
vi.mock('../../../iso/src/internal/pre-resolve-route.js', async (original) => {
  const actual = await original<{ preResolveRoute: typeof preResolveRoute }>();
  const { writePreResolved } = await vi.importActual<{
    writePreResolved: (record: {
      routes: RoutesManifest;
      guards: [];
      loaders: [];
    }) => void;
  }>('../../../iso/src/internal/pre-resolved.js');
  return {
    ...actual,
    preResolveRoute: async (args: Parameters<typeof preResolveRoute>[0]) => {
      if (settle.on) return actual.preResolveRoute(args);
      writePreResolved({ routes: args.routes, guards: [], loaders: [] });
    },
  };
});

// Every loader and guard invocation, with the location it ran against. The
// suite's central claim is that settling a route before the render changes
// WHEN these run, not WHAT they run with or how often.
type Call = {
  name: string;
  path: string;
  pathParams: unknown;
  searchParams?: unknown;
};
let calls: Call[] = [];
beforeEach(() => {
  calls = [];
});

function loader(name: string, key: string, routeId: string) {
  return _defineRouteLoader(
    routeId,
    async ({ location }) => {
      // A macrotask, so an unsettled loader really does suspend the render.
      await new Promise((r) => setImmediate(r));
      calls.push({
        name,
        path: location.path,
        pathParams: location.pathParams,
        searchParams: location.searchParams,
      });
      return { name };
    },
    { __moduleKey: key, __loaderName: 'default' }
  );
}

function guard(name: string, decide?: () => void) {
  return defineServerMiddleware(async (ctx, next) => {
    calls.push({
      name,
      path: ctx.location?.path ?? '',
      pathParams: ctx.location?.pathParams ?? {},
    });
    decide?.();
    await next();
  });
}

const home = loader('home', 'home', '/');
const org = loader('org', 'org', '/org/:orgId/*');
const orgIndex = loader('orgIndex', 'orgIndex', '/org/:orgId');
const project = loader('project', 'project', '/org/:orgId/:projectId');
const secret = loader('secret', 'secret', '/secret');
const unread = loader('unread', 'home', '/');
const adminUsers = loader('adminUsers', 'adminUsers', '/admin/users/:userId?');
const teamDocs = loader('teamDocs', 'teamDocs', '/team/:teamId/docs/*');
const teamFile = loader('teamFile', 'teamFile', '/team/:teamId/docs/files/*');
const denied = _defineRouteLoader(
  '/denied',
  async (): Promise<{ name: string }> => {
    calls.push({ name: 'denied', path: '', pathParams: {} });
    throw deny(404, 'No such thing.');
  },
  { __moduleKey: 'denied', __loaderName: 'default' }
);
const streaming = _defineRouteLoader(
  '/stream',
  async function* (): AsyncGenerator<{ n: number }, void, unknown> {
    calls.push({ name: 'streaming', path: '', pathParams: {} });
    yield { n: 1 };
    yield { n: 2 };
  },
  { __moduleKey: 'streaming', __loaderName: 'default' }
);

const view = (ref: LoaderRef<{ name: string }, false>, label: string) => {
  const V = ref.View((state) => <p>{`${label}:${state.data?.name}`}</p>);
  return () => Promise.resolve({ default: () => <V /> });
};
const server = (key: string, serverLoaders: Record<string, unknown>) => () =>
  Promise.resolve({ __moduleKey: key, serverLoaders });

const OrgShell = org.View((state) => (
  <header>{`shell:${state.data?.name}`}</header>
));
const DeniedView = denied.View(() => <p>never</p>, {
  errorFallback: (e: Error) => <p class="fb">{e.message}</p>,
});
const StreamingView = streaming.View((state) => <p>{`n:${state.data}`}</p>, {
  initial: 0,
  reduce: (_acc: number, chunk: { n: number }) => chunk.n,
});

const TeamDocsShell = teamDocs.View((state) => (
  <header>{`docs:${state.data?.name}`}</header>
));
const passThroughLayout = () =>
  Promise.resolve({
    default: ({ children }: { children: ComponentChildren }) => (
      <section>{children}</section>
    ),
  });
const docsLayout = () =>
  Promise.resolve({
    default: ({ children }: { children: ComponentChildren }) => (
      <section>
        <TeamDocsShell />
        {children}
      </section>
    ),
  });

const routes = defineRoutes([
  {
    path: '/',
    view: view(home, 'home'),
    // `unread` is declared by the route but the page never reads it.
    server: server('home', { default: home, unread }),
  },
  {
    path: '/org/:orgId',
    layout: () =>
      Promise.resolve({
        default: ({ children }: { children: ComponentChildren }) => (
          <div>
            <OrgShell />
            {children}
          </div>
        ),
      }),
    server: server('org', { default: org }),
    use: [guard('orgGuard')],
    children: [
      {
        path: '',
        view: view(orgIndex, 'index'),
        server: server('orgIndex', { default: orgIndex }),
      },
      {
        path: ':projectId',
        view: view(project, 'project'),
        server: server('project', { default: project }),
        use: [guard('projectGuard')],
      },
    ],
  },
  // A bare grouping: no component of its own, its `use` rides to the leaf.
  {
    path: '/admin',
    use: [guard('adminGuard')],
    children: [
      {
        path: 'users/:userId?',
        view: view(adminUsers, 'users'),
        server: server('adminUsers', { default: adminUsers }),
      },
    ],
  },
  // A layout inside a layout, ending in a wildcard view.
  {
    path: '/team/:teamId',
    layout: passThroughLayout,
    children: [
      {
        path: 'docs',
        layout: docsLayout,
        server: server('teamDocs', { default: teamDocs }),
        use: [guard('docsGuard')],
        children: [
          {
            path: 'files/*',
            view: view(teamFile, 'file'),
            server: server('teamFile', { default: teamFile }),
          },
        ],
      },
    ],
  },
  {
    path: '/secret',
    view: view(secret, 'secret'),
    server: server('secret', { default: secret }),
    use: [
      guard('denyGuard', () => {
        throw deny(403, 'Forbidden.');
      }),
    ],
  },
  {
    path: '/go',
    view: view(secret, 'go'),
    server: server('secret', { default: secret }),
    use: [
      guard('redirectGuard', () => {
        throw redirect('/login');
      }),
    ],
  },
  {
    path: '/denied',
    view: () => Promise.resolve({ default: () => <DeniedView /> }),
    server: server('denied', { default: denied }),
  },
  {
    path: '/stream',
    view: () => Promise.resolve({ default: () => <StreamingView /> }),
    server: server('streaming', { default: streaming }),
  },
]);

const Document = () => (
  <html>
    <body>
      <LocationProvider>
        <Routes routes={routes} />
      </LocationProvider>
    </body>
  </html>
);
const app = new Hono().get('*', (c) => renderPage(c, <Document />));

async function get(preResolve: boolean, path: string) {
  calls = [];
  settle.on = preResolve;
  const res = await app.request(`http://localhost${path}`);
  const body = await res.text();
  const sorted = [...calls].sort((a, b) => a.name.localeCompare(b.name));
  return { status: res.status, body, calls: sorted, order: [...calls], res };
}

// Suspense markers are the only thing a suspended render adds to the markup.
const withoutMarkers = (html: string) => html.replace(/<!--\/?\$s-->/g, '');
const markers = (html: string) => html.split('<!--$s-->').length - 1;

// Warm every lazy view once, so a marker below can only come from a loader or
// a guard and never from a first-load `lazy()` suspension.
async function warm(path: string) {
  await get(false, path);
  await get(true, path);
}

describe('settling a route before the render', () => {
  const urls = [
    '/',
    '/?q=1',
    '/org/acme',
    '/org/acme/',
    '/org/acme/p-1?tab=open',
    '/admin/users',
    '/admin/users/u%201',
    '/team/t1/docs/files/a/b.txt?v=2',
  ];

  for (const url of urls) {
    it(`renders ${url} without suspending, with the same calls and markup`, async () => {
      await warm(url);
      const suspended = await get(false, url);
      const settled = await get(true, url);

      expect(markers(suspended.body)).toBeGreaterThan(0);
      expect(markers(settled.body)).toBe(0);
      expect(withoutMarkers(settled.body)).toBe(withoutMarkers(suspended.body));
      expect(settled.status).toBe(suspended.status);

      // The loaders the page reads ran once each, against the same locations.
      const read = (c: Call) => c.name !== 'unread';
      expect(settled.calls.filter(read)).toEqual(suspended.calls.filter(read));
    });
  }

  it('gives a nested view its params and the full path', async () => {
    const { calls, body } = await get(true, '/org/acme/p-1?tab=open');
    expect(body).toContain('shell:org');
    expect(body).toContain('project:project');
    expect(calls.find((c) => c.name === 'project')).toEqual({
      name: 'project',
      path: '/org/acme/p-1',
      pathParams: { orgId: 'acme', projectId: 'p-1' },
      searchParams: { tab: 'open' },
    });
    expect(calls.find((c) => c.name === 'org')).toMatchObject({
      path: '/org/acme',
      pathParams: { orgId: 'acme' },
    });
  });

  it('runs every guard on the branch before any loader', async () => {
    const { order } = await get(true, '/org/acme/p-1');
    expect(order.map((c) => c.name)).toEqual([
      'orgGuard',
      'projectGuard',
      // Loaders run in parallel; both are after both guards.
      ...order.slice(2).map((c) => c.name),
    ]);
    expect(
      order
        .slice(2)
        .map((c) => c.name)
        .sort()
    ).toEqual(['org', 'project']);
  });

  it('runs a loader the route declares even when the page does not read it', async () => {
    const { calls } = await get(true, '/');
    expect(calls.map((c) => c.name)).toEqual(['home', 'unread']);
  });

  it('runs no loader when a guard denies', async () => {
    const settled = await get(true, '/secret');
    const suspended = await get(false, '/secret');
    expect(settled.calls.map((c) => c.name)).toEqual(['denyGuard']);
    expect(settled.status).toBe(403);
    expect(settled.status).toBe(suspended.status);
    expect(settled.body).toBe(suspended.body);
  });

  it('runs no loader when a guard redirects', async () => {
    const settled = await get(true, '/go');
    expect(settled.calls.map((c) => c.name)).toEqual(['redirectGuard']);
    expect(settled.status).toBe(302);
    expect(settled.res.headers.get('location')).toBe('/login');
  });

  it('renders a denied loader through its errorFallback at the deny status', async () => {
    await warm('/denied');
    const settled = await get(true, '/denied');
    const suspended = await get(false, '/denied');
    expect(settled.calls.map((c) => c.name)).toEqual(['denied']);
    expect(settled.status).toBe(404);
    expect(settled.body).toContain('class="fb"');
    expect(withoutMarkers(settled.body)).toBe(withoutMarkers(suspended.body));
  });

  it('runs a streaming loader without starting its stream', async () => {
    await warm('/stream');
    const settled = await get(true, '/stream');
    const suspended = await get(false, '/stream');
    expect(settled.calls).toEqual([]);
    expect(settled.status).toBe(200);
    expect(settled.body).toContain('data-loader="stream"');
    expect(markers(settled.body)).toBe(0);
    expect(withoutMarkers(settled.body)).toBe(withoutMarkers(suspended.body));
  });

  it('renders a URL no route matches the way it does unsettled', async () => {
    const settled = await get(true, '/nowhere');
    const suspended = await get(false, '/nowhere');
    expect(settled.calls).toEqual([]);
    expect(settled.body).toBe(suspended.body);
  });
});

// The client loads the matched route's modules and then hydrates in one pass,
// so it numbers `useId` in document order. Loader data is handed over under
// those ids, so the server has to number them in document order too, on a
// first request (nothing loaded yet) as much as on a warm one.
describe('a route nothing has loaded yet', () => {
  const page = loader('coldPage', 'coldPage', '/cold/page');
  const before = loader('coldBefore', 'coldShell', '/cold/*');
  const after = loader('coldAfter', 'coldShell', '/cold/*');
  const Before = before.View((s) => <i>{s.data?.name}</i>);
  const After = after.View((s) => <i>{s.data?.name}</i>);
  const loaded: string[] = [];
  const cold = defineRoutes([
    {
      path: '/cold',
      layout: async () => {
        loaded.push('layout');
        return {
          default: ({ children }: { children: ComponentChildren }) => (
            <section>
              <Before />
              {children}
              <After />
            </section>
          ),
        };
      },
      server: server('coldShell', { before, after }),
      use: [guard('coldGuard')],
      children: [
        {
          path: 'page',
          view: async () => {
            loaded.push('page');
            return await view(page, 'page')();
          },
          server: server('coldPage', { default: page }),
          use: [guard('coldPageGuard')],
        },
        {
          path: 'other',
          view: async () => {
            loaded.push('other');
            return { default: () => <p>other</p> };
          },
        },
      ],
    },
  ]);

  it('loads only the matched branch, outermost first', async () => {
    await preloadRoutes(cold, '/cold/page/');
    expect(loaded).toEqual(['layout', 'page']);
  });

  it('renders in one pass with ids in document order', async () => {
    const fresh = defineRoutes(cold.tree);
    settle.on = true;
    const ColdDocument = () => (
      <LocationProvider>
        <Routes routes={fresh} />
      </LocationProvider>
    );
    const coldApp = new Hono().get('*', (c) => renderPage(c, <ColdDocument />));
    const first = await coldApp.request('http://localhost/cold/page');
    const body = await first.text();
    expect(body).toContain('page:coldPage');
    // `renderPage` has not rendered this root yet, so the route settles at
    // `<Routes>`: one suspension, and nothing under it suspends.
    expect(markers(body)).toBe(1);
    // From then on it settles before the render and nothing suspends.
    const second = await coldApp.request('http://localhost/cold/page');
    expect(await second.text()).toBe(withoutMarkers(body));
    const ids = [...body.matchAll(/ id="P0-(\d+)"/g)].map((m) => Number(m[1]));
    expect(ids.length).toBeGreaterThanOrEqual(3);
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
  });

  it('settles at <Routes> on every dev request', async () => {
    const fresh = defineRoutes(cold.tree);
    settle.on = true;
    const DevDocument = () => (
      <LocationProvider>
        <Routes routes={fresh} />
      </LocationProvider>
    );
    const devApp = new Hono().get('*', (c) =>
      renderPage(c, <DevDocument />, { dev: true })
    );
    await devApp.request('http://localhost/cold/page');
    // A manifest learned from the first render is not trusted in dev, where
    // the routes module can hot-reload under the same root.
    const second = await devApp.request('http://localhost/cold/page');
    expect(markers(await second.text())).toBe(1);
  });
});
