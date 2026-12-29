import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import { defineRoutes, Routes } from '@hono-preact/iso';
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

const app = new Hono();
app.get('*', (c) =>
  renderPage(
    c,
    <html>
      <body>
        <LocationProvider>
          <Routes routes={routes} />
        </LocationProvider>
      </body>
    </html>
  )
);

async function get(path: string) {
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
});
