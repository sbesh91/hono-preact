// @vitest-environment happy-dom
// `src/Layout.tsx` renders on the server only. This renders it there, hydrates
// `<Routes>` the way the client entry does, and navigates (#510).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { hydrate, render } from 'preact';
import type { ComponentChildren } from 'preact';
import { act, waitFor } from '@testing-library/preact';
import {
  defineRoutes,
  Head,
  Routes,
  useLang,
  useLink,
  useMeta,
  useTitle,
  useTitleTemplate,
} from '@hono-preact/iso';
import { preloadRoutes } from '@hono-preact/iso/internal/runtime';
import { renderPage } from '../render.js';

function Layout({ children }: { children: ComponentChildren }) {
  useTitleTemplate('%s | </script> Site');
  useLang('en');
  useMeta({ property: 'og:type', content: 'website' });
  useMeta({ name: 'theme-color', content: '#ffffff' });
  useLink({ rel: 'icon', href: '/i.svg' });
  return (
    <html lang="de">
      <Head defaultTitle="My App" />
      <body>
        <main id="app">{children}</main>
        <Footer />
      </body>
    </html>
  );
}

// Renders after the page, and must still rank below it.
function Footer() {
  useMeta({ name: 'theme-color', content: '#ffffff' });
  return <footer />;
}

function Home() {
  useTitle('Home');
  return <a href="/about">About</a>;
}

function About() {
  useTitle('About');
  useLang('fr');
  useMeta({ property: 'og:type', content: 'article' });
  useMeta({ name: 'theme-color', content: '#000000' });
  useLink({ rel: 'icon', href: '/i.svg' });
  return <a href="/">Home</a>;
}

const Plain = () => <a href="/">Home</a>;

const routes = defineRoutes([
  { path: '/', view: async () => ({ default: Home }) },
  { path: '/about', view: async () => ({ default: About }) },
  { path: '/plain', view: async () => ({ default: Plain }) },
]);

const head = () => ({
  title: document.title,
  lang: document.documentElement.getAttribute('lang'),
  ogType: document
    .querySelector('meta[property="og:type"]')
    ?.getAttribute('content'),
  themeColor: document
    .querySelector('meta[name="theme-color"]')
    ?.getAttribute('content'),
  icon: document.querySelector('link[rel="icon"]') !== null,
});

const HOME = {
  title: 'Home | </script> Site',
  lang: 'en',
  ogType: 'website',
  themeColor: '#ffffff',
  icon: true,
};
const ABOUT = {
  title: 'About | </script> Site',
  lang: 'fr',
  ogType: 'article',
  themeColor: '#000000',
  icon: true,
};

const app = new Hono().get('*', (c) =>
  renderPage(
    c,
    <Layout>
      <Routes routes={routes} />
    </Layout>
  )
);

/** Put the server's document for `path` in the page, as a browser load would. */
async function load(path: string) {
  // The server render stubs the global `location`; the browser half needs it.
  const own = globalThis.location;
  const html = await (await app.request(`http://localhost${path}`)).text();
  vi.stubGlobal('location', own);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const root = document.documentElement;
  for (const { name, value } of [...doc.documentElement.attributes])
    root.setAttribute(name, value);
  document.head.innerHTML = doc.head.innerHTML;
  document.body.innerHTML = doc.body.innerHTML;
  history.replaceState(null, '', path);
}

const mount = () => document.getElementById('app')!;

async function boot() {
  await preloadRoutes(routes);
  await act(() => hydrate(<Routes routes={routes} />, mount()));
}

/** Follow the page's one link; the page it opens links back. */
async function click(text: 'Home' | 'About') {
  const next = text === 'About' ? 'Home' : 'About';
  await act(() => mount().querySelector('a')!.click());
  await waitFor(() => expect(mount().textContent).toBe(next));
}

afterEach(() => {
  render(null, mount());
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  const root = document.documentElement;
  for (const name of root.getAttributeNames()) root.removeAttribute(name);
});

describe('head hooks in src/Layout.tsx', () => {
  it('hold from a page that overrides nothing, and after leaving one that does', async () => {
    await load('/');
    expect(head()).toEqual(HOME);
    await boot();
    expect(head()).toEqual(HOME);
    await click('About');
    expect(head()).toEqual(ABOUT);
    await click('Home');
    expect(head()).toEqual(HOME);
  });

  it('come back when the first page overrides them', async () => {
    await load('/about');
    expect(head()).toEqual(ABOUT);
    await boot();
    expect(head()).toEqual(ABOUT);
    await click('Home');
    expect(head()).toEqual(HOME);
  });

  it('leave the default title alone on a page that sets none', async () => {
    await load('/plain');
    const plain = { ...HOME, title: 'My App' };
    expect(head()).toEqual(plain);
    await boot();
    expect(head()).toEqual(plain);
    await click('Home');
    expect(head()).toEqual(HOME);
  });
});
