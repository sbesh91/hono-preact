// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';
import { Suspense } from 'preact/compat';
import { useState } from 'preact/hooks';
import { LocationProvider } from '../internal/router.js';
import {
  defineRoutes,
  Routes,
  useLang,
  useLink,
  useMeta,
  useScript,
  useTitle,
  useTitleTemplate,
  type LinkOptions,
  type MetaOptions,
  type ScriptOptions,
} from '../index.js';

const Title = ({ t }: { t: string }) => (useTitle(t), null);
const Template = ({ t }: { t: string }) => (useTitleTemplate(t), null);
const Lang = ({ l }: { l: string }) => (useLang(l), null);
const Meta = (o: MetaOptions) => (useMeta(o), null);
const Link = (o: LinkOptions) => (useLink(o), null);
const Script = (o: ScriptOptions) => (useScript(o), null);

const html = document.documentElement;
const resetAttributes = () =>
  html.getAttributeNames().forEach((n) => html.removeAttribute(n));

beforeEach(() => {
  resetAttributes();
  document.head.innerHTML = '<title>Default</title>';
});
afterEach(() => {
  cleanup();
  resetAttributes();
  document.head.innerHTML = '';
});

describe('title', () => {
  it.each([0, 1, 5, 10, 50])(
    "a page's title beats its layout's when its script is %i ms late",
    async (ms) => {
      history.replaceState(null, '', '/a/b');
      const Layout = ({ children }: { children?: ComponentChildren }) => (
        <div>
          <Title t="Layout" />
          {children}
        </div>
      );
      const Page = () => {
        useTitle('Page');
        return <p>page</p>;
      };
      const routes = defineRoutes([
        {
          path: '/a',
          layout: async () => ({ default: Layout }),
          children: [
            {
              path: 'b',
              view: async () => {
                await new Promise((r) => setTimeout(r, ms));
                return { default: Page };
              },
            },
          ],
        },
      ]);
      const view = render(
        <LocationProvider>
          <Routes routes={routes} />
        </LocationProvider>
      );
      await view.findByText('page');
      expect(document.title).toBe('Page');
    }
  );

  it('falls back to the outer title, then to the default', () => {
    const App = ({ outer, inner }: { outer?: boolean; inner?: boolean }) => (
      <>
        {outer && <Title key="o" t="Outer" />}
        {inner && <Title key="i" t="Inner" />}
      </>
    );
    const { rerender } = render(<App outer />);
    rerender(<App outer inner />);
    expect(document.title).toBe('Inner');
    rerender(<App outer />);
    expect(document.title).toBe('Outer');
    rerender(<App />);
    expect(document.title).toBe('Default');
  });

  it('keeps the inner title when only the outer one changes', () => {
    const App = ({ t }: { t: string }) => (
      <>
        <Title t={t} />
        <Title t="Inner" />
      </>
    );
    const { rerender } = render(<App t="One" />);
    rerender(<App t="Two" />);
    expect(document.title).toBe('Inner');
  });

  it('restores the default the server put on the tag', () => {
    document.head.innerHTML =
      '<title data-hp-default="Site &quot;A&quot;">Page</title>';
    render(<Title t="Page" />).unmount();
    expect(document.title).toBe('Site "A"');
  });

  it('applies a template to page titles only, inserting them literally', () => {
    const App = ({ t }: { t?: string }) => (
      <>
        <Template t="%s | App" />
        {t && <Title t={t} />}
      </>
    );
    const { rerender } = render(<App t="A $& B" />);
    expect(document.title).toBe('A $& B | App');
    rerender(<App />);
    expect(document.title).toBe('Default');
  });

  it('leaves the server title alone while only a template is mounted', () => {
    document.head.innerHTML = '<title data-hp-default="App">Page | App</title>';
    render(<Template t="%s | App" />);
    expect(document.title).toBe('Page | App');
  });

  it('works in a document with no title tag', () => {
    document.head.innerHTML = '';
    const view = render(<Title t="Page" />);
    expect(document.title).toBe('Page');
    view.unmount();
    expect(document.title).toBe('');
  });

  it('keeps its ranking when the subtree suspends and resumes', async () => {
    let resolve = () => {};
    let pending: Promise<void> | null = null;
    let suspend = () => {};
    const Page = () => {
      const [, update] = useState(0);
      suspend = () => {
        pending = new Promise((r) => {
          resolve = () => {
            pending = null;
            r();
          };
        });
        update((n) => n + 1);
      };
      useTitle('Page');
      if (pending) throw pending;
      return <p>page</p>;
    };
    const Layout = ({ children }: { children?: ComponentChildren }) => {
      useTitle('Layout');
      return <div>{children}</div>;
    };
    const view = render(
      <Suspense fallback={<p>waiting</p>}>
        <Layout>
          <Page />
        </Layout>
      </Suspense>
    );
    expect(document.title).toBe('Page');
    suspend();
    await view.findByText('waiting');
    resolve();
    await view.findByText('page');
    expect(document.title).toBe('Page');
  });
});

describe('lang', () => {
  it("a page's language beats its layout's, then the document's returns", () => {
    html.lang = 'de';
    const App = ({ page, layout }: { page?: boolean; layout?: boolean }) => (
      <>
        {layout && <Lang key="l" l="en" />}
        {page && <Lang key="p" l="fr" />}
      </>
    );
    const { rerender } = render(<App layout page />);
    expect(html.lang).toBe('fr');
    rerender(<App layout />);
    expect(html.lang).toBe('en');
    rerender(<App />);
    expect(html.lang).toBe('de');
  });

  it('removes the attribute when the document had no language', () => {
    render(<Lang l="fr" />).unmount();
    expect(html.hasAttribute('lang')).toBe(false);
  });

  it('restores the language the server recorded', () => {
    html.lang = 'fr';
    html.dataset.hpDefaultLang = 'en';
    render(<Lang l="fr" />).unmount();
    expect(html.lang).toBe('en');
  });
});

describe('meta', () => {
  const contents = () =>
    [...document.head.querySelectorAll('meta')].map((m) => m.content);

  it("never touches the Layout's own tag", () => {
    document.head.innerHTML = '<meta name="description" content="static">';
    const view = render(<Meta name="description" content="page" />);
    expect(contents()).toEqual(['static', 'page']);
    view.unmount();
    expect(contents()).toEqual(['static']);
  });

  it('adopts the server tag, ranks per key and restores the outer value', () => {
    document.head.innerHTML =
      '<meta name="description" content="inner" data-hp-head="">';
    const tag = document.head.querySelector('meta');
    const App = ({ inner }: { inner?: string }) => (
      <>
        <Meta name="description" content="outer" />
        <Meta property="og:title" content="og" />
        {inner && <Meta name="description" content={inner} />}
      </>
    );
    const { rerender, unmount } = render(<App inner="inner" />);
    expect(contents()).toEqual(['inner', 'og']);
    expect(document.head.querySelector('meta')).toBe(tag);
    rerender(<App inner="changed" />);
    expect(contents()).toEqual(['changed', 'og']);
    rerender(<App />);
    expect(contents()).toEqual(['outer', 'og']);
    unmount();
    expect(contents()).toEqual([]);
  });

  it('follows a changed name', () => {
    const { rerender } = render(<Meta name="a" content="1" />);
    rerender(<Meta name="b" content="1" />);
    expect(document.head.innerHTML).toContain('name="b"');
    expect(document.head.innerHTML).not.toContain('name="a"');
  });
});

describe('link', () => {
  const hrefs = () =>
    [...document.head.querySelectorAll('link')].map((l) =>
      l.getAttribute('href')
    );

  it('adopts its server tag, updates it in place and removes it', () => {
    document.head.innerHTML =
      '<link rel="canonical" href="/a"><link rel="canonical" href="/a" data-hp-head="">';
    const tag = document.head.querySelector('[data-hp-head]');
    const { rerender, unmount } = render(<Link rel="canonical" href="/a" />);
    expect(hrefs()).toEqual(['/a', '/a']);
    rerender(<Link rel="canonical" href="/b" />);
    expect(tag?.getAttribute('href')).toBe('/b');
    unmount();
    expect(hrefs()).toEqual(['/a']);
  });

  it('gives each call its own tag', () => {
    const App = ({ both }: { both?: boolean }) => (
      <>
        <Link rel="icon" href="/i" />
        {both && <Link rel="icon" href="/i" />}
      </>
    );
    const { rerender } = render(<App both />);
    expect(hrefs()).toEqual(['/i', '/i']);
    rerender(<App />);
    expect(hrefs()).toEqual(['/i']);
  });
});

describe('script', () => {
  const scripts = () => [...document.head.querySelectorAll('script')];

  it('shares one tag per src until the last call unmounts', () => {
    const App = ({ n }: { n: number }) => (
      <>
        {n > 0 && <Script key="1" type="text/x" src="/s.js" />}
        {n > 1 && <Script key="2" type="text/x" src="/s.js" />}
      </>
    );
    const { rerender } = render(<App n={2} />);
    expect(scripts()).toHaveLength(1);
    rerender(<App n={1} />);
    expect(scripts()).toHaveLength(1);
    rerender(<App n={0} />);
    expect(scripts()).toHaveLength(0);
  });

  it("leaves a script the Layout rendered, and doesn't load it twice", () => {
    document.head.innerHTML = '<script type="text/x" id="own"></script>';
    const view = render(<Script id="own" type="text/x" text="1" />);
    expect(scripts()).toHaveLength(1);
    view.unmount();
    expect(scripts()).toHaveLength(1);
  });

  it('sets the attributes', () => {
    render(
      <Script
        id="x"
        text="1"
        type="text/x"
        defer
        crossorigin="anonymous"
        integrity="sha"
      />
    );
    expect(scripts()[0].outerHTML).toBe(
      '<script type="text/x" id="x" defer="" crossorigin="anonymous" integrity="sha">1</script>'
    );
  });
});
