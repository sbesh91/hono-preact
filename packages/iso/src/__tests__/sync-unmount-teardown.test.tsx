// @vitest-environment happy-dom
//
// Teardown that must not wait for a paint. Preact 11 defers passive
// (`useEffect`) cleanup on unmount until after the next paint; Preact 10 runs it
// synchronously, so on Preact 10 a plain "assert right after unmount" test
// passes whichever effect kind the code uses. The mock below gives `useEffect`
// the Preact 11 timing, which is what makes these tests fail if one of the
// sites goes back to relying on passive cleanup.
import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  render,
  renderHook,
  cleanup,
  fireEvent,
} from '@testing-library/preact';
import { h } from 'preact';
import { useEffect } from 'preact/hooks';
import {
  LocationProvider,
  type RouteLocation,
} from '@hono-preact/iso/internal/router';
import { useAction, makeActionRef } from '../action.js';
import { Form } from '../form.js';
import { useViewTransitionLifecycle } from '../view-transition-lifecycle.js';
import { __dispatchRouteChange } from '../internal/route-change.js';
import { useWsLifecycle } from '../internal/ws-lifecycle.js';
import { PageMiddlewareHost } from '../internal/page-middleware-host.js';
import { defineClientMiddleware } from '../define-middleware.js';
import { redirect } from '../outcomes.js';
import { resetHistoryShimForTesting } from '../internal/history-shim.js';

vi.mock('preact/hooks', async (importOriginal) => {
  const hooks = await importOriginal<typeof import('preact/hooks')>();
  return {
    ...hooks,
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) =>
      hooks.useEffect(() => {
        const teardown = effect();
        if (teardown) return () => void setTimeout(teardown, 100);
      }, deps),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetHistoryShimForTesting();
});

const action = makeActionRef(async () => ({ ok: true }), {
  __module: 'm',
  __action: 'a',
});

// A fetch that never settles and records the signal it was given.
function captureFetchSignal() {
  const captured: { signal?: AbortSignal } = {};
  vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
    captured.signal = init?.signal ?? undefined;
    return new Promise(() => {});
  });
  return captured;
}

describe('synchronous teardown on unmount', () => {
  it('useAction aborts in-flight mutations', async () => {
    const captured = captureFetchSignal();
    function Comp() {
      const { mutate } = useAction(action);
      useEffect(() => {
        void mutate({});
      }, []);
      return null;
    }
    const { unmount } = render(h(Comp, {}));
    await Promise.resolve();
    expect(captured.signal?.aborted).toBe(false);
    unmount();
    expect(captured.signal?.aborted).toBe(true);
  });

  it('<Form> aborts in-flight submits', async () => {
    const captured = captureFetchSignal();
    const { container, unmount } = render(
      <Form action={action}>
        <button type="submit">Go</button>
      </Form>
    );
    fireEvent.submit(container.querySelector('form')!);
    await Promise.resolve();
    expect(captured.signal?.aborted).toBe(false);
    unmount();
    expect(captured.signal?.aborted).toBe(true);
  });

  it('useViewTransitionLifecycle stops calling its callbacks', () => {
    const calls: string[] = [];
    const { unmount } = renderHook(() =>
      useViewTransitionLifecycle({
        onBeforeTransition: () => {
          calls.push('beforeTransition');
        },
      })
    );
    __dispatchRouteChange('/a', undefined);
    expect(calls).toEqual(['beforeTransition']);
    unmount();
    __dispatchRouteChange('/b', '/a');
    expect(calls).toEqual(['beforeTransition']);
  });

  it('a socket is closed and its handlers detached', () => {
    const sockets: FakeSocket[] = [];
    class FakeSocket {
      static OPEN = 1;
      readyState = 0;
      onmessage: ((e: MessageEvent) => void) | null = null;
      close = vi.fn();
      constructor() {
        sockets.push(this);
      }
    }
    vi.stubGlobal('WebSocket', FakeSocket);
    const onRawMessage = vi.fn();
    const { unmount } = renderHook(() =>
      useWsLifecycle({
        enabled: true,
        ready: true,
        deps: [],
        buildUrl: () => 'ws://localhost/x',
        onRawMessage,
      })
    );
    expect(sockets).toHaveLength(1);
    expect(sockets[0].onmessage).not.toBeNull();
    unmount();
    expect(sockets[0].close).toHaveBeenCalledTimes(1);
    expect(sockets[0].onmessage).toBeNull();
  });

  it('a deferred middleware redirect is dropped', async () => {
    window.history.replaceState({}, '', '/x');
    let settle = () => {};
    const gate = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const mw = defineClientMiddleware(async () => {
      await gate;
      throw redirect('/login');
    });
    const location: RouteLocation = {
      path: '/x',
      searchParams: {},
      pathParams: {},
    };
    const { unmount } = render(
      <LocationProvider>
        <PageMiddlewareHost use={[mw]} location={location}>
          <div>protected</div>
        </PageMiddlewareHost>
      </LocationProvider>
    );
    unmount();
    settle();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(window.location.pathname).toBe('/x');
  });
});
