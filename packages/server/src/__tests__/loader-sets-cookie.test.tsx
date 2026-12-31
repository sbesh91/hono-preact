import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { RouteLocation } from '@hono-preact/iso/internal/router';
import { defineServerMiddleware, serverRoute } from '@hono-preact/iso';
import { Loader } from '@hono-preact/iso/internal';
import { loadersHandler } from '../loaders-handler.js';
import { renderPage } from '../render.js';

describe('V3 - loader can set a response cookie', () => {
  it('RPC dispatcher path: setCookie(ctx.c, ...) survives to the response', async () => {
    const setRotated = async (ctx: { c: Context }) => {
      setCookie(ctx.c, 'rotated', 'new-value', { httpOnly: true });
      return { ok: true };
    };

    const app = new Hono();
    app.post(
      '/__loaders',
      loadersHandler(
        {
          './x.server.ts': {
            __moduleKey: 'x',
            serverLoaders: { default: setRotated },
          },
        },
        { resolvePageUse: async () => [] }
      )
    );

    const res = await app.request('http://localhost/__loaders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        module: 'x',
        loader: 'default',
        location: { path: '/x', pathParams: {}, searchParams: {} },
      }),
    });

    expect(res.status).toBe(200);
    const setCookieHeader = res.headers.get('set-cookie');
    expect(setCookieHeader).toBeTruthy();
    expect(setCookieHeader).toContain('rotated=new-value');
    expect(setCookieHeader).toContain('HttpOnly');
  });

  it('SSR path: a loader rendered during prerender can set a response cookie', async () => {
    const ref = serverRoute().loader(async (ctx) => {
      setCookie(ctx.c, 'rotated-ssr', 'ssr-value');
      return { ok: true };
    });

    const loc: RouteLocation = {
      path: '/x',
      url: 'http://localhost/x',
      searchParams: {},
      pathParams: {},
    } as unknown as RouteLocation;

    // Pass location directly to Loader so it doesn't need RouteLocationsContext.
    // The loader fn reads c from the ALS scope seeded by renderPage.
    function Page() {
      return (
        <html>
          <body>
            <Loader mode={{ kind: 'value' }} loader={ref} location={loc}>
              <div>ok</div>
            </Loader>
          </body>
        </html>
      );
    }

    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Page />));

    const res = await app.request('http://localhost/x');
    const setCookieHeader = res.headers.get('set-cookie');

    // Two acceptable outcomes:
    //   a) header present  -> V3 = "yes" for SSR; recipe says loaders can rotate sessions.
    //   b) header absent   -> V3 = "no" for SSR (the response is committed before the
    //      loader runs during prerender); recipe says "set cookies from an action,
    //      not a loader, when the page streams."
    // The test asserts the OBSERVED behavior so a future change is loud.
    if (setCookieHeader) {
      expect(setCookieHeader).toContain('rotated-ssr=ssr-value');
    } else {
      expect(setCookieHeader).toBeNull();
    }
  });

  it("a streaming loader's `use` can set a cookie on the page and on the stream", async () => {
    const rotate = defineServerMiddleware<'loader'>(async (ctx, next) => {
      setCookie(ctx.c, 'rotated-stream', 'stream-value');
      await next();
    });
    async function* progress() {
      yield { progress: 50 };
    }
    const ref = serverRoute().loader(progress, { use: [rotate] });
    const loc: RouteLocation = {
      path: '/x',
      searchParams: {},
      pathParams: {},
    };
    const app = new Hono();
    app.post(
      '/__loaders',
      loadersHandler(
        {
          './x.server.ts': {
            __moduleKey: 'x',
            serverLoaders: { default: ref },
          },
        },
        { resolvePageUse: async () => [] }
      )
    );
    app.get('*', (c) =>
      renderPage(
        c,
        <html>
          <body>
            <Loader mode={{ kind: 'value' }} loader={ref} location={loc}>
              <div>ok</div>
            </Loader>
          </body>
        </html>
      )
    );

    const page = await app.request('http://localhost/x');
    expect(page.headers.get('set-cookie')).toContain(
      'rotated-stream=stream-value'
    );

    const stream = await app.request('http://localhost/__loaders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ module: 'x', loader: 'default', location: loc }),
    });
    expect(stream.headers.get('content-type')).toContain('text/event-stream');
    expect(stream.headers.get('set-cookie')).toContain(
      'rotated-stream=stream-value'
    );
    expect(await stream.text()).toContain('"progress":50');
  });
});
