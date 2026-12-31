import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import {
  defineApp,
  defineServerMiddleware,
  redirect,
  deny,
} from '@hono-preact/iso';
import { publishToChannel, CHANNEL_HEADER } from '@hono-preact/iso/internal';
import { renderPage } from '../render.js';

/**
 * A document whose chain published carries that visitor's snapshot inline, so a
 * shared cache storing it would hand one visitor's session hint to the next.
 */
function Layout() {
  return (
    <html>
      <head></head>
      <body>
        <div>page</div>
      </body>
    </html>
  );
}

const publishing = defineServerMiddleware(async (_ctx, next) => {
  publishToChannel('demo', { signedIn: true });
  await next();
});

const appConfig = defineApp({ use: [publishing] });

describe('a publishing document is not shared-cacheable', () => {
  it('sets private, no-store when the app set no Cache-Control', async () => {
    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Layout />, { appConfig }));
    const res = await app.request('http://localhost/');

    expect(await res.text()).toContain('__HP_CHANNELS__');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it("leaves the application's own Cache-Control alone", async () => {
    const app = new Hono();
    app.get('*', (c) => {
      c.header('Cache-Control', 'public, max-age=60');
      return renderPage(c, <Layout />, { appConfig });
    });
    const res = await app.request('http://localhost/');

    expect(await res.text()).toContain('__HP_CHANNELS__');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=60');
  });

  it('sets nothing when the document carries no snapshot', async () => {
    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Layout />, { appConfig: {} }));
    const res = await app.request('http://localhost/');

    expect(await res.text()).not.toContain('__HP_CHANNELS__');
    expect(res.headers.get('Cache-Control')).toBeNull();
  });
});

// The RPC handlers take the snapshot in a `finally`, so a chain that publishes
// and then denies or redirects still carries it. SSR matches them.
describe('a snapshot survives however the root chain settles', () => {
  it('carries the snapshot on a redirect from the publishing chain', async () => {
    const redirecting = defineServerMiddleware(async () => {
      publishToChannel('demo', { signedIn: false });
      throw redirect('/login');
    });
    const app = new Hono();
    app.get('*', (c) =>
      renderPage(c, <Layout />, {
        appConfig: defineApp({ use: [redirecting] }),
      })
    );
    const res = await app.request('http://localhost/');

    expect(res.status).toBe(302);
    expect(res.headers.get(CHANNEL_HEADER)).toContain('signedIn');
  });

  it('carries the snapshot on a deny from the publishing chain', async () => {
    const denying = defineServerMiddleware(async () => {
      publishToChannel('demo', { signedIn: false });
      throw deny({ status: 401, message: 'nope' });
    });
    const app = new Hono();
    app.get('*', (c) =>
      renderPage(c, <Layout />, { appConfig: defineApp({ use: [denying] }) })
    );
    const res = await app.request('http://localhost/');

    expect(res.status).toBe(401);
    expect(res.headers.get(CHANNEL_HEADER)).toContain('signedIn');
  });

  it('inlines a publish made on the way back out of the chain', async () => {
    const afterNext = defineServerMiddleware(async (_ctx, next) => {
      await next();
      publishToChannel('demo', { signedIn: true });
    });
    const app = new Hono();
    app.get('*', (c) =>
      renderPage(c, <Layout />, { appConfig: defineApp({ use: [afterNext] }) })
    );
    const res = await app.request('http://localhost/');

    expect(await res.text()).toContain('__HP_CHANNELS__');
  });
});
