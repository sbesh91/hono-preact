// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/preact';
import { useState } from 'preact/hooks';
import { act } from 'preact/test-utils';
import type { ComponentType } from 'preact';
import { LocationProvider } from '../internal/router.js';
import { ErrorBoundary } from '../error-boundary.js';
import {
  defineRoutes,
  Routes,
  type LayoutProps,
  type RouteLocation,
} from '../define-routes.js';
import { deny } from '../outcomes.js';
import { makeLoaderRef, toInternalLoaderRef } from '../define-loader.js';
import type { LoaderRef } from '../define-loader.js';

// In a browser the runner would POST to `/__loaders`; call the loader instead.
vi.mock('../internal/loader-runner.js', () => ({
  runLoader: (ref: LoaderRef<unknown, boolean>) => {
    const { fn } = toInternalLoaderRef(ref);
    return Promise.resolve((fn as () => Promise<unknown>)());
  },
}));

const report = vi.fn();
beforeEach(() => {
  report.mockClear();
  // Browsers reject a call whose receiver is not the window.
  vi.stubGlobal('reportError', function (this: unknown, error: unknown) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError('Illegal invocation');
    }
    report(error);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// A layout's module and then its page's each take a render to arrive.
async function settle() {
  for (let i = 0; i < 2; i++) {
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
  }
}

async function go(href: string) {
  await act(async () => {
    const a = document.createElement('a');
    a.href = href;
    document.body.append(a);
    a.click();
    a.remove();
  });
  await settle();
}

const Plain: ComponentType<LayoutProps> = ({ children }) => (
  <div data-testid="layout">nav {children}</div>
);
const Item: ComponentType<RouteLocation> = ({ pathParams }) => {
  if (pathParams.id === 'bad') throw new Error('boom');
  return <p>item {pathParams.id}</p>;
};

async function open(
  url: string,
  view: ComponentType<RouteLocation>,
  layout: ComponentType<LayoutProps> = Plain
) {
  const routes = defineRoutes([
    {
      path: '/m',
      layout: async () => ({ default: layout }),
      children: [
        { path: 'other', view: async () => ({ default: () => <p>other</p> }) },
        { path: ':id', view: async () => ({ default: view }) },
      ],
    },
  ]);
  history.replaceState(null, '', url);
  render(
    <LocationProvider>
      <Routes routes={routes} />
    </LocationProvider>
  );
  await settle();
}
const text = () => screen.getByTestId('layout').textContent;

describe('a page without an error boundary of its own', () => {
  it('keeps the layout, reports the error once, and recovers on the next URL', async () => {
    await open('/m/1', Item);
    expect(text()).toBe('nav item 1');
    await go('/m/bad');
    expect(text()).toBe('nav ');
    expect(report.mock.calls).toEqual([[new Error('boom')]]);
    await go('/m/2');
    expect(text()).toBe('nav item 2');
    await go('/m/bad');
    await go('/m/other');
    expect(text()).toBe('nav other');
    expect(report).toHaveBeenCalledTimes(2);
  });

  it('keeps its state when only the params change', async () => {
    let bump = () => {};
    await open('/m/1', ({ pathParams }) => {
      const [n, setN] = useState(0);
      bump = () => setN(n + 1);
      return (
        <p>
          {pathParams.id}:{n}
        </p>
      );
    });
    await act(() => bump());
    await go('/m/2');
    expect(text()).toBe('nav 2:1');
  });
});

describe('ErrorBoundary', () => {
  it('renders where reportError does not exist, as in Node', () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('reportError', undefined);
    Reflect.deleteProperty(globalThis, 'reportError');
    render(<ErrorBoundary>fine</ErrorBoundary>);
    expect(document.body.textContent).toBe('fine');
  });

  it('shows a page its own fallback, then clears it on the next URL', async () => {
    await open('/m/bad', (props) => (
      <ErrorBoundary errorFallback={(e) => <i>page: {e.message}</i>}>
        <Item {...props} />
      </ErrorBoundary>
    ));
    expect(text()).toBe('nav page: boom');
    expect(report).toHaveBeenCalledTimes(1);
    await go('/m/2');
    expect(text()).toBe('nav item 2');
  });

  it('in a layout covers every page below it', async () => {
    await open('/m/1', Item, ({ children }) => (
      <Plain>
        <ErrorBoundary errorFallback={(e) => <i>section: {e.message}</i>}>
          {children}
        </ErrorBoundary>
      </Plain>
    ));
    await go('/m/bad');
    expect(text()).toBe('nav section: boom');
    expect(report).toHaveBeenCalledTimes(1);
    await go('/m/other');
    expect(text()).toBe('nav other');
    await go('/m/2');
    expect(text()).toBe('nav item 2');
  });

  it('around a widget leaves the rest of the page', async () => {
    await open('/m/bad', (props) => (
      <>
        page{' '}
        <ErrorBoundary errorFallback={<i>unavailable</i>}>
          <Item {...props} />
        </ErrorBoundary>
      </>
    ));
    expect(text()).toBe('nav page unavailable');
  });

  it('catches the first-load failure of a loader with no fallback of its own', async () => {
    const failing = makeLoaderRef(() => Promise.reject(new Error('down')), {
      __moduleKey: 'test/error-boundary',
    });
    const View = failing.View(() => <p>loading</p>);
    render(
      <ErrorBoundary errorFallback={(e) => <i>caught {e.message}</i>}>
        <View />
      </ErrorBoundary>
    );
    expect(await screen.findByText('caught down')).toBeTruthy();
  });

  it('tries again when the fallback calls reset', () => {
    let broken = true;
    const Flaky = () => {
      if (broken) throw new Error('boom');
      return <p>fixed</p>;
    };
    render(
      <ErrorBoundary
        errorFallback={(_e, reset) => <button onClick={reset}>retry</button>}
      >
        <Flaky />
      </ErrorBoundary>
    );
    broken = false;
    act(() => screen.getByText('retry').click());
    expect(screen.getByText('fixed')).toBeTruthy();
  });

  it('lets a deny through to the framework', () => {
    const denied = deny(403, 'no');
    const Gate = () => {
      throw denied;
    };
    let thrown: unknown;
    try {
      render(
        <ErrorBoundary errorFallback={<i>fallback</i>}>
          <Gate />
        </ErrorBoundary>
      );
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBe(denied);
    expect(report).not.toHaveBeenCalled();
  });
});
