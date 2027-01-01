import { beforeEach, describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import {
  defineRoutes,
  defineServerMiddleware,
  deny,
  Routes,
  type RouteDef,
  type RoutesManifest,
} from '@hono-preact/iso';
import {
  _defineRouteLoader,
  type preResolveRoute,
} from '@hono-preact/iso/internal';
import { env } from '@hono-preact/iso/internal/runtime';
import { renderPage } from '../render.js';

// Loaders normally settle before the render; with `settle.on` false they run
// inside it. Both have to report what they read. (Reached by path for the
// reason given in render-pre-resolve.test.tsx.)
const settle = vi.hoisted(() => ({ on: true }));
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

// As the generated server entry does at startup, so overlapping renders agree.
env.current = 'server';

const reading = (name: string) =>
  defineServerMiddleware(async (ctx, next) => {
    void ctx.location?.searchParams[name];
    await next();
  });

const list = _defineRouteLoader(
  '/list',
  async ({ location }) => `p${location.searchParams.page}`,
  { __moduleKey: 'list', __loaderName: 'default' }
);
const all = _defineRouteLoader(
  '/all',
  async ({ location }) => ({ ...location.searchParams }),
  { __moduleKey: 'all', __loaderName: 'default' }
);
const denied = _defineRouteLoader(
  '/denied',
  async ({ location }): Promise<string> => {
    throw deny(404, `no ${location.searchParams.id}`);
  },
  { __moduleKey: 'denied', __loaderName: 'default' }
);
const stream = _defineRouteLoader(
  '/stream',
  async function* ({ location }) {
    yield location.searchParams.room;
  },
  { __moduleKey: 'stream', __loaderName: 'default' }
);

const page = (
  path: string,
  loader: unknown,
  View: () => preact.JSX.Element,
  use: RouteDef['use'] = []
) => ({
  path,
  view: async () => ({ default: View }),
  server: async () => ({
    __moduleKey: path.slice(1),
    serverLoaders: { default: loader },
  }),
  use,
});
const ListView = list.View((s) => <p>{s.data}</p>);
const AllView = all.View((s) => <p>{JSON.stringify(s.data)}</p>);
const DeniedView = denied.View((s) => <p>{s.data}</p>, {
  errorFallback: (e: Error) => <p>{e.message}</p>,
});
const StreamView = stream.View((s) => <p>{s.data}</p>, {
  initial: '',
  reduce: (_acc: string, chunk: string) => chunk,
});
const routes = defineRoutes([
  page('/list', list, () => <ListView />, [reading('team')]),
  page('/all', all, () => <AllView />),
  page('/denied', denied, () => <DeniedView />),
  page('/stream', stream, () => <StreamView />),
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

async function get(path: string, use: ReturnType<typeof reading>[] = []) {
  const app = new Hono().get('*', (c) =>
    renderPage(c, <Document />, { appConfig: { use } })
  );
  return (await app.request(`http://localhost${path}`)).text();
}
/** The names on the loader's envelope, in any order. */
const reads = (html: string) =>
  /data-loader-search="([^"]*)"/.exec(html)?.[1].split(',').sort();

describe.each([
  ['settled before the render', true],
  ['run inside the render', false],
])('the reads a server-rendered loader hands over, %s', (_name, on) => {
  beforeEach(() => {
    settle.on = on;
  });

  it('are its own and those of the page and app middleware', async () => {
    const html = await get('/list?page=2&tab=x', [reading('locale')]);
    expect(html).toContain('p2');
    expect(reads(html)).toEqual(['locale', 'page', 'team']);
  });

  it('are every param when the loader lists them', async () => {
    expect(reads(await get('/all?a=1'))).toEqual(['*']);
  });

  it('come with a deny too', async () => {
    const html = await get('/denied?id=7');
    expect(html).toContain('data-loader-deny=');
    expect(reads(html)).toEqual(['id']);
  });

  it('are left out for a stream, which the browser opens itself', async () => {
    const html = await get('/stream?room=1');
    expect(html).toContain('data-loader="stream"');
    expect(reads(html)).toBeUndefined();
  });

  it('do not leak between concurrent requests', async () => {
    const [plain, localized] = await Promise.all([
      get('/list?page=1'),
      get('/list?page=1', [reading('locale')]),
    ]);
    expect(reads(plain)).toEqual(['page', 'team']);
    expect(reads(localized)).toEqual(['locale', 'page', 'team']);
  });
});
