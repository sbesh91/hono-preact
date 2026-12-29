// @vitest-environment happy-dom
import { cleanup, render, waitFor } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineRoutes, preloadRoutes, Routes } from '../../define-routes.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

/** A module import that fails until `ok` is set. */
function flaky(text: string) {
  const state = { ok: false, calls: 0 };
  const view = async () => {
    state.calls++;
    if (!state.ok) throw new TypeError('Failed to fetch module');
    return { default: () => <p>{text}</p> };
  };
  return { state, view };
}

function documentLoadedAt(path: string) {
  history.replaceState(null, '', path);
  const [entry] = [{ name: location.href }] as PerformanceEntryList;
  vi.spyOn(performance, 'getEntriesByType').mockReturnValue([entry]);
}

const Links = () => (
  <nav>
    <a href="/b">b</a>
    <a href="/c">c</a>
    <a href="/docs/leaf">leaf</a>
  </nav>
);

describe('a route module that fails to load', () => {
  let reload: ReturnType<typeof vi.spyOn>;
  const rejected: unknown[] = [];
  const onRejection = (error: unknown) => rejected.push(error);

  beforeEach(() => {
    reload = vi.spyOn(location, 'reload').mockImplementation(() => {});
    process.on('unhandledRejection', onRejection);
  });
  afterEach(async () => {
    cleanup();
    await settle();
    process.off('unhandledRejection', onRejection);
    rejected.length = 0;
    vi.restoreAllMocks();
  });

  async function app(
    at: string,
    b: () => Promise<any>,
    rest: Parameters<typeof defineRoutes>[0] = []
  ) {
    documentLoadedAt(at);
    const routes = defineRoutes([
      { path: '/', view: async () => ({ default: Links }) },
      { path: '/b', view: b },
      { path: '/c', view: async () => ({ default: () => <p>page c</p> }) },
      ...rest,
    ]);
    await preloadRoutes(routes);
    const { container } = render(<Routes routes={routes} />);
    const click = (href: string) =>
      container.querySelector<HTMLElement>(`a[href="${href}"]`)?.click();
    return { container, click };
  }

  it('loads the destination as a document', async () => {
    const { click, container } = await app('/', flaky('page b').view);
    click('/b');
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(location.pathname).toBe('/b');
    expect(container.querySelector('nav')).not.toBeNull();
    await settle();
    expect(rejected).toEqual([]);
  });

  it('does not reload the URL the document was loaded for', async () => {
    const { view, state } = flaky('page b');
    await app('/b', view);
    await settle();
    expect(state.calls).toBe(2);
    expect(reload).not.toHaveBeenCalled();
  });

  it('renders after a failed preload when the next attempt works', async () => {
    const { view, state } = flaky('page b');
    const { container } = await app('/b', async () => {
      const loading = view();
      state.ok = true;
      return loading;
    });
    await waitFor(() => expect(container.textContent).toBe('page b'));
    expect(reload).not.toHaveBeenCalled();
  });

  it('leaves a navigation that has moved on alone, then tries again', async () => {
    const { view, state } = flaky('page b');
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { container, click } = await app('/', async () => {
      await gate;
      return view();
    });
    click('/b');
    await settle();
    click('/c');
    await waitFor(() => expect(container.textContent).toBe('page c'));
    release();
    await settle();
    expect(reload).not.toHaveBeenCalled();

    state.ok = true;
    history.back();
    await waitFor(() => expect(container.textContent).toBe('page b'));
    expect(state.calls).toBe(2);
  });

  it('covers a page inside a layout', async () => {
    const { click } = await app('/', flaky('unused').view, [
      {
        path: '/docs',
        layout: async () => ({
          default: ({ children }: { children?: ComponentChildren }) => (
            <main>{children}</main>
          ),
        }),
        children: [{ path: 'leaf', view: flaky('leaf').view }],
      },
    ]);
    click('/docs/leaf');
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('covers a layout', async () => {
    const { click } = await app('/', flaky('unused').view, [
      {
        path: '/docs',
        layout: flaky('layout').view,
        children: [
          { path: 'leaf', view: async () => ({ default: () => <p>leaf</p> }) },
        ],
      },
    ]);
    click('/docs/leaf');
    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });
});
