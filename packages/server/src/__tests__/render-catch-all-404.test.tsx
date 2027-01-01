import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import {
  defineRoutes,
  defineServerMiddleware,
  redirect,
  Routes,
  type LayoutProps,
  type RoutesManifest,
} from '@hono-preact/iso';
import { renderPage } from '../render.js';

const page = (text: string) => () =>
  Promise.resolve({ default: () => <p>{text}</p> });

const routes = defineRoutes([
  { path: '/', view: page('HOME') },
  // A longer wildcard pattern is real content under a prefix, not a miss.
  { path: '/files/*', view: page('FILES') },
  {
    path: '/docs',
    children: [
      { path: 'intro', view: page('INTRO') },
      { path: '*', view: page('DOCS 404') },
    ],
  },
  { path: '*', view: page('SITE 404') },
]);

async function get(path: string, table: RoutesManifest = routes) {
  const app = new Hono();
  app.get('*', (c) =>
    renderPage(
      c,
      <html>
        <body>
          <LocationProvider>
            <Routes routes={table} />
          </LocationProvider>
        </body>
      </html>
    )
  );
  const res = await app.request(`http://localhost${path}`);
  return { status: res.status, body: await res.text() };
}

describe('a catch-all `*` view responds 404 (#444)', () => {
  it('serves matched routes at 200', async () => {
    expect((await get('/')).status).toBe(200);
    expect((await get('/docs/intro')).status).toBe(200);
    const files = await get('/files/a/b');
    expect(files.status).toBe(200);
    expect(files.body).toContain('FILES');
  });

  it('serves the root catch-all as a full document at 404', async () => {
    const res = await get('/nope');
    expect(res.status).toBe(404);
    expect(res.body).toContain('<!doctype html>');
    expect(res.body).toContain('SITE 404');
  });

  it('serves a nested catch-all at 404', async () => {
    const res = await get('/docs/nope');
    expect(res.status).toBe(404);
    expect(res.body).toContain('DOCS 404');
  });

  it('serves the root catch-all at `/` when no route claims it', async () => {
    const res = await get(
      '/',
      defineRoutes([
        { path: '/about', view: page('ABOUT') },
        { path: '*', view: page('SITE 404') },
      ])
    );
    expect(res.status).toBe(404);
    expect(res.body).toContain('SITE 404');
  });

  it('serves a group catch-all at the group path when it has no index', async () => {
    const res = await get('/docs');
    expect(res.status).toBe(404);
    expect(res.body).toContain('DOCS 404');
  });

  it('serves a layout catch-all inside the layout at the layout path', async () => {
    const table = defineRoutes([
      {
        path: '/app',
        layout: async () => ({
          default: ({ children }: LayoutProps) => <main>{children}</main>,
        }),
        children: [
          { path: 'one', view: page('ONE') },
          { path: '*', view: page('APP 404') },
        ],
      },
    ]);
    const res = await get('/app', table);
    expect(res.status).toBe(404);
    expect(res.body).toContain('<main><p>APP 404</p></main>');
    expect((await get('/app/one', table)).status).toBe(200);
  });

  it("runs the catch-all's `use` at the group path", async () => {
    const seen: string[] = [];
    const table = defineRoutes([
      {
        path: '/docs',
        use: [
          defineServerMiddleware(async (ctx, next) => {
            if (ctx.scope === 'page') seen.push(ctx.location.path);
            await next();
          }),
        ],
        children: [{ path: '*', view: page('DOCS 404') }],
      },
    ]);
    expect((await get('/docs', table)).status).toBe(404);
    expect(seen).toEqual(['/docs']);
  });

  it('leaves the group path to an index route listed before it', async () => {
    const res = await get(
      '/docs',
      defineRoutes([
        {
          path: '/docs',
          children: [
            { path: '', view: page('DOCS HOME') },
            { path: '*', view: page('DOCS 404') },
          ],
        },
      ])
    );
    expect(res.status).toBe(200);
    expect(res.body).toContain('DOCS HOME');
  });
});

describe('a URL no route matches responds 404', () => {
  const layout = async () => ({
    default: ({ children }: LayoutProps) => <main>{children}</main>,
  });
  const table = defineRoutes([
    { path: '/about', view: page('ABOUT') },
    { path: '/inbox', layout, children: [{ path: ':id', view: page('MAIL') }] },
    {
      path: '/team/:team',
      layout,
      children: [
        { path: '', view: page('TEAM') },
        { path: 'in', layout, children: [{ path: 'one', view: page('ONE') }] },
      ],
    },
    { path: '/docs', children: [{ path: 'intro', view: page('INTRO') }] },
  ]);

  it.each(['/', '/nope', '/about/nope', '/docs', '/docs/nope'])(
    'at the top level: %s',
    async (path) => {
      const res = await get(path, table);
      expect(res.status).toBe(404);
      expect(res.body).toContain('<!doctype html>');
    }
  );

  it.each(['/inbox/1/nope', '/team/a/nope', '/team/a/in/nope'])(
    'inside a layout, which still renders: %s',
    async (path) => {
      const res = await get(path, table);
      expect(res.status).toBe(404);
      expect(res.body).toContain('<main>');
    }
  );

  // A layout with no index child is a page of its own at its own URL.
  it.each(['/inbox', '/inbox/', '/inbox/1', '/team/a', '/team/a/in'])(
    'and a matched one stays 200: %s',
    async (path) => {
      expect((await get(path, table)).status).toBe(200);
    }
  );

  it('lets a layout guard answer first', async () => {
    const res = await get(
      '/admin/nope',
      defineRoutes([
        {
          path: '/admin',
          layout,
          use: [
            defineServerMiddleware(async () => {
              throw redirect('/login');
            }),
          ],
          children: [{ path: 'one', view: page('ONE') }],
        },
      ])
    );
    expect(res.status).toBe(302);
  });
});
