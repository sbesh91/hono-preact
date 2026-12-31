// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/preact';
import { useContext } from 'preact/hooks';
import { LocationProvider, useLocation } from '../internal/router.js';
import { defineRoutes, Routes, type LayoutProps } from '../define-routes.js';
import { defineClientMiddleware } from '../define-middleware.js';
import { RouteLocationsContext } from '../internal/route-locations.js';
import { createRouteCapture } from './route-test-helpers.js';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

// The router keeps the page being left on screen while the next one loads. A
// page under a layout has a Router of its own above it, which hears about the
// new URL too.
function setup(start: string) {
  const seen: string[] = [];
  const guarded: string[] = [];
  const guard = defineClientMiddleware(async (ctx, next) => {
    guarded.push(ctx.location.path);
    await next();
  });
  const Page = () => {
    const at = useContext(RouteLocationsContext).get('pages/list');
    seen.push(`${at?.path}?${new URLSearchParams(at?.searchParams)}`);
    return <p>list</p>;
  };
  const Nav = ({ children }: LayoutProps) => (
    <div>
      <nav>{useLocation().path}</nav> {children}
    </div>
  );
  const Plain = ({ children }: LayoutProps) => <>{children}</>;
  let release!: () => void;
  const loaded = new Promise<void>((resolve) => {
    release = resolve;
  });
  const list = {
    path: 'list',
    use: [guard],
    view: async () => ({ default: Page }),
    server: async () => ({ __moduleKey: 'pages/list' }),
  };
  const Bad = () => {
    throw new Error('boom');
  };
  const routes = defineRoutes([
    {
      path: '/a',
      layout: async () => ({ default: Nav }),
      children: [
        list,
        { path: 'bad', view: async () => ({ default: Bad }) },
        {
          path: 'deep',
          layout: async () => ({ default: Plain }),
          children: [list],
        },
      ],
    },
    {
      path: '/b',
      layout: () => loaded.then(() => ({ default: Plain })),
      children: [
        { path: '', view: async () => ({ default: () => <p>next</p> }) },
      ],
    },
  ]);
  const { Capture, nav } = createRouteCapture();
  history.replaceState(null, '', start);
  const { container } = render(
    <LocationProvider>
      <Capture />
      <Routes routes={routes} />
    </LocationProvider>
  );
  return { seen, guarded, nav, release, text: () => container.textContent };
}

describe('leaving a layout while the next route loads', () => {
  it.each(['/a/list', '/a/deep/list'])(
    'keeps the page at %s on its own URL, and its guard quiet',
    async (start) => {
      const { seen, guarded, nav, release, text } = setup(`${start}?q=1`);
      await waitFor(() => expect(seen).toEqual([`${start}?q=1`]));
      await waitFor(() => expect(guarded).toHaveLength(1));

      nav('/b?q=2');
      await tick();
      // The layout itself still hears about the new URL.
      expect(text()).toBe('/b list');
      expect(seen).toEqual([`${start}?q=1`]);
      expect(guarded).toHaveLength(1);

      release();
      await waitFor(() => expect(text()).toBe('next'));
      expect(seen).toEqual([`${start}?q=1`]);
    }
  );

  it('does not try a broken page again', async () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const { nav, release, text } = setup('/a/bad');
    await waitFor(() => expect(report).toHaveBeenCalledTimes(1));
    nav('/b');
    await tick();
    release();
    await waitFor(() => expect(text()).toBe('next'));
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('still follows a search change', async () => {
    const { seen, nav } = setup('/a/deep/list');
    await waitFor(() => expect(seen).toEqual(['/a/deep/list?']));
    nav('/a/deep/list?q=2');
    await waitFor(() => expect(seen.at(-1)).toBe('/a/deep/list?q=2'));
  });

  it('follows the URL back before the next route has loaded', async () => {
    const { seen, nav, text } = setup('/a/list');
    await waitFor(() => expect(seen).toEqual(['/a/list?']));
    nav('/b');
    await tick();
    nav('/a/list?q=3');
    await waitFor(() => expect(seen.at(-1)).toBe('/a/list?q=3'));
    expect(text()).toBe('/a/list list');
  });
});
