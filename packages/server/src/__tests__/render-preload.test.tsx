import { describe, it, expect, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { JSX } from 'preact';
import {
  defineApp,
  defineServerMiddleware,
  serverRoute,
} from '@hono-preact/iso';
import { Loader } from '@hono-preact/iso/internal';
import type { RouteLocation } from '@hono-preact/iso/internal/router';
import { renderPage } from '../render.js';
import { setLink } from '../set-link.js';
import {
  installPreloadModules,
  __resetPreloadModulesForTests,
} from '../preload-modules.js';
import {
  installDevGlobalCss,
  __resetDevGlobalCssForTests,
} from '../dev-global-css.js';

const loc = {
  path: '/',
  pathParams: {},
  searchParams: {},
} as unknown as RouteLocation;

function Page(): JSX.Element {
  return (
    <html>
      <head></head>
      <body>
        <div>hi</div>
      </body>
    </html>
  );
}

afterEach(() => {
  __resetPreloadModulesForTests();
  __resetDevGlobalCssForTests();
});

describe('renderPage: modulepreload closure', () => {
  it('injects modulepreload <link>s and a matching Link header from the installed closure', async () => {
    installPreloadModules(() => ({
      closure: ['/static/a.js', '/static/b.js'],
      routes: {},
    }));
    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Page />));

    const res = await app.request('http://localhost/');
    const html = await res.text();

    expect(html).toContain(
      '<link rel="modulepreload" href="/static/a.js" fetchpriority="low" />'
    );
    expect(html).toContain(
      '<link rel="modulepreload" href="/static/b.js" fetchpriority="low" />'
    );
    expect(res.headers.get('Link')).toBe(
      '</static/a.js>; rel=modulepreload, </static/b.js>; rel=modulepreload'
    );
  });

  it("injects the matched route's chunks (fetchpriority=low) but keeps them out of the Link header", async () => {
    installPreloadModules(() => ({
      closure: ['/static/a.js'],
      routes: {
        '/': ['/static/layout.js', '/static/home.js'],
        '/other': ['/static/other.js'],
      },
    }));
    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Page />));

    const res = await app.request('http://localhost/');
    const html = await res.text();

    // Route chunks are hinted low-priority in the head (uniform with the
    // closure), with no crossorigin (matching the entry script + closure hints).
    expect(html).toContain(
      '<link rel="modulepreload" href="/static/layout.js" fetchpriority="low" />'
    );
    expect(html).toContain(
      '<link rel="modulepreload" href="/static/home.js" fetchpriority="low" />'
    );
    // The other route's chunk must not leak into the / render.
    expect(html).not.toContain('/static/other.js');
    // The Link header carries the closure only: it cannot express
    // fetchpriority, so route chunks stay head-only to preserve their low prio.
    expect(res.headers.get('Link')).toBe('</static/a.js>; rel=modulepreload');
  });

  it('emits no hints and no Link header when no closure is installed', async () => {
    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Page />));

    const res = await app.request('http://localhost/');
    const html = await res.text();

    expect(html).not.toContain('modulepreload');
    expect(res.headers.get('Link')).toBeNull();
  });

  it('sets the Link header on the streaming path too (c.body merges prepared headers)', async () => {
    installPreloadModules(() => ({ closure: ['/static/a.js'], routes: {} }));
    const streaming = serverRoute().loader(async function* () {
      yield { n: 1 };
    });
    const app = new Hono();
    app.get('*', (c) =>
      renderPage(
        c,
        <Loader mode={{ kind: 'single' }} loader={streaming} location={loc}>
          <p>x</p>
        </Loader>
      )
    );

    const res = await app.request('http://localhost/');
    // A streaming response goes through c.body(); assert before draining.
    expect(res.headers.get('Link')).toBe('</static/a.js>; rel=modulepreload');
  });

  it("injects the matched route's stylesheet into <head> and not another route's", async () => {
    installPreloadModules(() => ({
      closure: [],
      routes: {},
      routeCss: {
        '/': ['/static/home.css'],
        '/other': ['/static/other.css'],
      },
    }));
    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Page />));

    const res = await app.request('http://localhost/');
    const html = await res.text();

    expect(html).toContain('<link rel="stylesheet" href="/static/home.css" />');
    expect(html).not.toContain('/static/other.css');
    // Route stylesheets are document-only, never in the Link header.
    expect(res.headers.get('Link')).toBeNull();
  });

  it('sends links set by app middleware ahead of the closure', async () => {
    installPreloadModules(() => ({ closure: ['/static/a.js'], routes: {} }));
    const preloadFont = defineServerMiddleware(async (ctx, next) => {
      setLink(ctx.c, {
        rel: 'preload',
        as: 'font',
        type: 'font/woff2',
        href: '/static/regular-abc.woff2',
        crossorigin: 'anonymous',
      });
      await next();
    });
    const app = new Hono();
    app.get('*', (c) =>
      renderPage(c, <Page />, { appConfig: defineApp({ use: [preloadFont] }) })
    );

    const res = await app.request('http://localhost/');

    expect(res.headers.get('Link')).toBe(
      '</static/regular-abc.woff2>; rel=preload; as=font; type="font/woff2"; crossorigin, ' +
        '</static/a.js>; rel=modulepreload'
    );
  });

  it('trims the closure to what is left of the header budget', async () => {
    installPreloadModules(() => ({ closure: ['/static/a.js'], routes: {} }));
    const app = new Hono();
    app.get('*', (c) => {
      setLink(c, { rel: 'preload', href: '/' + 'x'.repeat(11_980) });
      return renderPage(c, <Page />);
    });

    const res = await app.request('http://localhost/');

    expect(res.headers.get('Link')).not.toContain('modulepreload');
    expect(await res.text()).toContain('href="/static/a.js"');
  });
});

describe('renderPage: global stylesheet', () => {
  it("injects the manifest's global stylesheet into <head> before any route sheet", async () => {
    installPreloadModules(() => ({
      closure: [],
      routes: {},
      routeCss: {
        '/': ['/static/home.css'],
      },
      globalCss: ['/static/global-a.css'],
    }));
    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Page />));

    const res = await app.request('http://localhost/');
    const html = await res.text();

    expect(html).toContain(
      '<link rel="stylesheet" href="/static/global-a.css" />'
    );
    expect(html.indexOf('/static/global-a.css')).toBeLessThan(
      html.indexOf('/static/home.css')
    );
    // Global CSS is head-only, never in the Link header.
    expect(res.headers.get('Link')).toBeNull();
  });

  it('injects the dev-seam global stylesheet ahead of an empty manifest', async () => {
    installDevGlobalCss(['/src/styles/root.css']);
    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Page />));

    const res = await app.request('http://localhost/');
    const html = await res.text();

    expect(html).toContain(
      '<link rel="stylesheet" href="/src/styles/root.css" />'
    );
  });

  it('when the dev seam is installed, injects only the dev stylesheet and drops all artifact CSS (stale dist/client manifest safety)', async () => {
    // A stale dist/client from a previous build reads successfully under
    // `vite dev` (the node adapter's fs reader has no idea the dev server
    // restarted), so its hashed route/global URLs must never reach the head
    // alongside the dev seam: they would 404 render-blockingly, and the dev
    // stylesheet source already carries every rule they would have.
    installDevGlobalCss(['/src/styles/root.css']);
    installPreloadModules(() => ({
      closure: [],
      routes: {},
      routeCss: { '/': ['/static/home-STALE.css'] },
      globalCss: ['/static/global-STALE.css'],
    }));
    const app = new Hono();
    app.get('*', (c) => renderPage(c, <Page />));

    const res = await app.request('http://localhost/');
    const html = await res.text();

    expect(html).toContain(
      '<link rel="stylesheet" href="/src/styles/root.css" />'
    );
    expect(html).not.toContain('/static/home-STALE.css');
    expect(html).not.toContain('/static/global-STALE.css');
  });
});
