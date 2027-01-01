// @vitest-environment happy-dom
import { serverRoute } from '../../server-route.js';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, waitFor } from '@testing-library/preact';
import type { RouteLocation } from '@hono-preact/iso/internal/router';
import {
  type LoaderRef,
  toInternalLoaderRef,
  makeLoaderRef,
} from '../../define-loader.js';
import { prefetch } from '../../prefetch.js';
import { useLoaderRunner } from '../use-loader-runner.js';
import * as preload from '../preload.js';
import { env } from '../../is-browser.js';

// The runner reads the SSR preload payload through this module; stub it so each
// test controls whether a preloaded value is present (default: absent).
vi.mock('../preload.js', () => ({
  getPreloadedData: vi.fn(() => ({ present: false })),
  deletePreloadedData: vi.fn(),
  hasStreamAnchor: () => false,
  getPreloadedDeny: vi.fn(() => ({ present: false })),
  deletePreloadedDeny: vi.fn(),
  getPreloadedReads: vi.fn(() => '*'),
}));

// State-machine tests for useLoaderRunner. They drive the runner DIRECTLY (no
// <Loader>/Suspense) so they assert the RETURNED state, never a thrown reader: a
// Probe component captures each render's runner state into a module-scoped
// variable. The runner now returns the discriminated `view` union (plus the
// `reloading` flag); these helpers read the same data/loading/error the old
// scalar fields exposed STRUCTURALLY off the union, so the assertions are
// unchanged in meaning.
describe('useLoaderRunner exposes data/loading state without throwing', () => {
  const originalEnv = env.current;
  beforeEach(() => {
    env.current = 'browser';
    everErrored = false;
    vi.mocked(preload.getPreloadedData).mockReturnValue({ present: false });
  });
  afterEach(() => {
    env.current = originalEnv;
    cleanup();
    vi.clearAllMocks();
  });

  const stateLoc = {
    path: '/state',
    url: 'http://localhost/state',
    searchParams: {},
    pathParams: {},
  } as unknown as RouteLocation;

  type Data = { msg: string };
  // Widest value type: `LoaderRunnerState<T>` is covariant in `T`, so one probe
  // can capture a run over any loader value type (including one that resolves
  // to `undefined`, below).
  type Captured = ReturnType<typeof useLoaderRunner<unknown>>;
  let captured: Captured;
  // Whether ANY render surfaced an error: a transient one is gone from
  // `captured` by the time a test can look.
  let everErrored = false;

  // Read the settled value off the rendered union (the `data`-bearing arms),
  // mirroring the old `runner.data`. Cold-error / loading carry none.
  const viewData = (c: Captured): unknown =>
    c.view.kind === 'render' && 'data' in c.view.state
      ? c.view.state.data
      : undefined;
  // A fetch/stream-connect in flight: the cold `loading` arm or `revalidating`
  // (the old `runner.loading`). A cold error is not loading.
  const viewLoading = (c: Captured): boolean =>
    c.view.kind === 'render' &&
    (c.view.state.status === 'loading' ||
      c.view.state.status === 'revalidating');
  // The surfaced error (cold-error signal or the stale-error arm), mirroring the
  // old `runner.error`.
  const viewError = (c: Captured): Error | null =>
    c.view.kind === 'coldError'
      ? c.view.error
      : c.view.kind === 'render' && c.view.state.status === 'error'
        ? c.view.state.error
        : null;

  // `loaderRef` (not `ref`): `ref` is a Preact-reserved prop and is intercepted
  // by the renderer rather than passed through to the component.
  function Probe<T>({
    loaderRef,
    location = stateLoc,
  }: {
    loaderRef: LoaderRef<T, boolean>;
    location?: RouteLocation;
  }) {
    captured = useLoaderRunner<T>(
      toInternalLoaderRef(loaderRef),
      location,
      'probe-id',
      {
        kind: 'value',
      }
    );
    if (viewError(captured) !== null) everErrored = true;
    return null;
  }

  it('cold load exposes loading then data without throwing', async () => {
    let resolve!: (v: Data) => void;
    const fn = vi.fn(
      () =>
        new Promise<Data>((r) => {
          resolve = r;
        })
    );
    const ref = serverRoute().loader<Data>(fn);

    render(<Probe loaderRef={ref} />);

    // Cold load in flight: no data yet, loading true. Reading the bridge reader
    // would throw the suspender; we assert the returned state instead.
    expect(viewData(captured)).toBeUndefined();
    expect(viewLoading(captured)).toBe(true);
    expect(viewError(captured)).toBeNull();

    // coerceLoaderLocation is async, so the loader fn runs a microtask later;
    // wait for it before resolving (mirrors loader.test.tsx).
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolve({ msg: 'hello' });
    });

    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'hello' }));
    expect(viewLoading(captured)).toBe(false);
    expect(viewError(captured)).toBeNull();
  });

  it('reload retains previous data while loading (stale-while-revalidate)', async () => {
    let resolveInitial!: (v: Data) => void;
    let resolveReload!: (v: Data) => void;
    const fn = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Data>((r) => {
            resolveInitial = r;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Data>((r) => {
            resolveReload = r;
          })
      );
    const ref = serverRoute().loader<Data>(fn);

    render(<Probe loaderRef={ref} />);

    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolveInitial({ msg: 'A' });
    });
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'A' }));
    expect(viewLoading(captured)).toBe(false);

    // Reload with a pending fetch: data stays the PREVIOUS value, loading true.
    await act(async () => {
      captured.reload();
    });
    expect(viewLoading(captured)).toBe(true);
    expect(viewData(captured)).toEqual({ msg: 'A' });

    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
    await act(async () => {
      resolveReload({ msg: 'B' });
    });
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'B' }));
    expect(viewLoading(captured)).toBe(false);
  });

  it('preloaded data is available immediately with loading false', () => {
    vi.mocked(preload.getPreloadedData).mockReturnValue({
      present: true,
      value: { msg: 'preloaded' },
    });
    const fn = vi.fn(() => Promise.resolve({ msg: 'fetched' }));
    const ref = serverRoute().loader<Data>(fn);

    render(<Probe loaderRef={ref} />);

    // SSR-preload path resolves synchronously: data present, never pending,
    // loading false. The fetch fn is not invoked for the initial value.
    expect(viewData(captured)).toEqual({ msg: 'preloaded' });
    expect(viewLoading(captured)).toBe(false);
    expect(viewError(captured)).toBeNull();
    expect(fn).not.toHaveBeenCalled();
  });

  it('browser-cache hit renders immediately, then revalidates in the background', async () => {
    const fn = vi.fn(() => Promise.resolve({ msg: 'fetched' }));
    const ref = makeLoaderRef<Data>(fn);
    ref.cache.put({ msg: 'cached' }, stateLoc, new Set());

    render(<Probe loaderRef={ref} />);

    expect(viewData(captured)).toEqual({ msg: 'cached' });
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'fetched' }));
    expect(fn).toHaveBeenCalledTimes(1);
    expect(viewLoading(captured)).toBe(false);
  });

  it('data given to prefetch renders at once, then is revalidated', async () => {
    const fn = vi.fn(() => Promise.resolve({ msg: 'fetched' }));
    const ref = serverRoute().loader<Data>(fn);
    void prefetch(ref, { url: '/state', data: { msg: 'from the list' } });

    render(<Probe loaderRef={ref} />);

    expect(viewData(captured)).toEqual({ msg: 'from the list' });
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'fetched' }));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  // #360: a param change reuses the mounted session, and going back to a key
  // already visited must render from the cache, never from a cold load.
  it('returning to a visited key on the same mount never shows a cold load', async () => {
    const loc = (id: string) =>
      ({
        path: `/movies/${id}`,
        url: `http://localhost/movies/${id}`,
        searchParams: {},
        pathParams: { id },
      }) as unknown as RouteLocation;
    const fn = vi
      .fn<() => Promise<Data>>()
      .mockResolvedValueOnce({ msg: 'one' })
      .mockResolvedValueOnce({ msg: 'two' })
      .mockResolvedValueOnce({ msg: 'one, refreshed' });
    const ref = serverRoute().loader<Data>(fn);

    const view = render(<Probe loaderRef={ref} location={loc('1')} />);
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'one' }));
    view.rerender(<Probe loaderRef={ref} location={loc('2')} />);
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'two' }));

    view.rerender(<Probe loaderRef={ref} location={loc('1')} />);
    // Synchronously, on the render that changed the location.
    expect(viewData(captured)).toEqual({ msg: 'one' });
    await waitFor(() =>
      expect(viewData(captured)).toEqual({ msg: 'one, refreshed' })
    );
    expect(fn).toHaveBeenCalledTimes(3);
    expect(viewLoading(captured)).toBe(false);
  });

  // A cache hit starts no fetch of its own during render, so it must abort the
  // previous location's fetch itself, or that result lands on this location.
  it('a cache hit drops the fetch still in flight for the previous location', async () => {
    const loc = (id: string) =>
      ({
        path: `/movies/${id}`,
        url: `http://localhost/movies/${id}`,
        searchParams: {},
        pathParams: { id },
      }) as unknown as RouteLocation;
    const resolvers: Array<(v: Data) => void> = [];
    const fn = vi.fn(
      () =>
        new Promise<Data>((r) => {
          resolvers.push(r);
        })
    );
    const ref = makeLoaderRef<Data>(fn);
    ref.cache.put({ msg: 'one, cached' }, loc('1'), new Set());

    const view = render(<Probe loaderRef={ref} location={loc('2')} />);
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    view.rerender(<Probe loaderRef={ref} location={loc('1')} />);
    expect(viewData(captured)).toEqual({ msg: 'one, cached' });
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));

    await act(async () => {
      resolvers[0]({ msg: 'two, late' });
      // The answer crosses several awaits before it could write.
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(viewData(captured)).toEqual({ msg: 'one, cached' });
    expect(ref.cache.find(loc('1'))?.value).toEqual({ msg: 'one, cached' });

    await act(async () => {
      resolvers[1]({ msg: 'one, refreshed' });
    });
    await waitFor(() =>
      expect(viewData(captured)).toEqual({ msg: 'one, refreshed' })
    );
    expect(viewError(captured)).toBeNull();
  });

  describe('a request interrupted by a location change', () => {
    const loc = (id: string) =>
      ({
        path: `/movies/${id}`,
        url: `http://localhost/movies/${id}`,
        searchParams: {},
        pathParams: { id },
      }) as unknown as RouteLocation;

    /** A loader whose every call stays pending until its resolver is called. */
    function deferredLoader() {
      const resolvers: Array<(v: Data) => void> = [];
      const fn = vi.fn(
        () =>
          new Promise<Data>((r) => {
            resolvers.push(r);
          })
      );
      return { fn, resolvers, ref: serverRoute().loader<Data>(fn) };
    }

    it('leaves reload() usable once the new location settles', async () => {
      const { fn, resolvers, ref } = deferredLoader();
      const view = render(<Probe loaderRef={ref} location={loc('1')} />);
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
      view.rerender(<Probe loaderRef={ref} location={loc('2')} />);
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
      await act(async () => resolvers[1]({ msg: 'two' }));
      await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'two' }));

      // Not queued behind the interrupted request, which never settles.
      act(() => captured.reload());
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(3));
      await act(async () => resolvers[2]({ msg: 'two, reloaded' }));
      await waitFor(() =>
        expect(viewData(captured)).toEqual({ msg: 'two, reloaded' })
      );
      expect(everErrored).toBe(false);
    });

    it('drops a reload that was queued for the old location', async () => {
      const { fn, resolvers, ref } = deferredLoader();
      const view = render(<Probe loaderRef={ref} location={loc('1')} />);
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
      act(() => captured.reload()); // queued behind the cold load of /1
      view.rerender(<Probe loaderRef={ref} location={loc('2')} />);
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
      await act(async () => resolvers[1]({ msg: 'two' }));
      await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'two' }));

      await new Promise((r) => setTimeout(r, 20));
      expect(fn).toHaveBeenCalledTimes(2);
      expect(viewLoading(captured)).toBe(false);
    });

    it('revalidates a cache hit that interrupts a reload, then reloads on request', async () => {
      const { fn, resolvers, ref } = deferredLoader();
      toInternalLoaderRef(ref).cache.put(
        { msg: 'two, cached' },
        loc('2'),
        new Set()
      );
      const view = render(<Probe loaderRef={ref} location={loc('1')} />);
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
      await act(async () => resolvers[0]({ msg: 'one' }));
      await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'one' }));
      act(() => captured.reload());
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));

      view.rerender(<Probe loaderRef={ref} location={loc('2')} />);
      expect(viewData(captured)).toEqual({ msg: 'two, cached' });
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(3));
      // The interrupted reload of /1 answers late: nothing may change.
      await act(async () => {
        resolvers[1]({ msg: 'one, late' });
        // The answer crosses several awaits before it could write.
        await new Promise((r) => setTimeout(r, 20));
      });
      expect(viewData(captured)).toEqual({ msg: 'two, cached' });
      expect(toInternalLoaderRef(ref).cache.find(loc('2'))?.value).toEqual({
        msg: 'two, cached',
      });
      await act(async () => resolvers[2]({ msg: 'two, fresh' }));
      await waitFor(() =>
        expect(viewData(captured)).toEqual({ msg: 'two, fresh' })
      );

      act(() => captured.reload());
      await waitFor(() => expect(fn).toHaveBeenCalledTimes(4));
      expect(everErrored).toBe(false);
    });
  });

  it('a loader resolving to undefined clears loading (review #10)', async () => {
    let resolve!: (v: Data | undefined) => void;
    const fn = vi.fn(
      () =>
        new Promise<Data | undefined>((r) => {
          resolve = r;
        })
    );
    const ref = serverRoute().loader<Data | undefined>(fn);
    render(<Probe loaderRef={ref} />);
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolve(undefined);
    });
    // Resolved to undefined: loading must clear (not stay stuck on the sentinel).
    await waitFor(() => expect(viewLoading(captured)).toBe(false));
    expect(viewData(captured)).toBeUndefined();
    expect(viewError(captured)).toBeNull();
  });

  it('reloading is false on a cold load and true only during reload (review #5)', async () => {
    let resolveInitial!: (v: Data) => void;
    let resolveReload!: (v: Data) => void;
    const fn = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Data>((r) => {
            resolveInitial = r;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<Data>((r) => {
            resolveReload = r;
          })
      );
    const ref = serverRoute().loader<Data>(fn);
    render(<Probe loaderRef={ref} />);
    // Cold load in flight: loading true, reloading false.
    expect(viewLoading(captured)).toBe(true);
    expect(captured.reloading).toBe(false);
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolveInitial({ msg: 'A' });
    });
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'A' }));
    expect(captured.reloading).toBe(false);
    // Explicit reload: reloading true.
    await act(async () => {
      captured.reload();
    });
    expect(captured.reloading).toBe(true);
    expect(viewLoading(captured)).toBe(true);
    // The direct-fn (non-keyed) loader path is now async: the server dispatch
    // lives behind a dynamic import (kept off client bundles), so the reload's
    // loader invocation lands a microtask later. Wait for it before resolving,
    // exactly as the cold load above waits for call #1.
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
    await act(async () => {
      resolveReload({ msg: 'B' });
    });
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'B' }));
    expect(captured.reloading).toBe(false);
  });

  it('does not re-read the SSR preload on a client navigation (gated on first render)', async () => {
    // Regression: the SSR preload is a one-time hydration handoff. On a client
    // navigation the loader's <section> is still mounted carrying the
    // `data-loader` the client <Envelope> re-wrote on the previous render
    // ("null" for the state path). Re-reading it would adopt that stale value as
    // a present preload, skip the fetch, and land on null without ever showing
    // loading (the second-nav bug). The runner must only consult the preload on
    // the instance's FIRST render.
    const fn = vi
      .fn<() => Promise<Data>>()
      .mockResolvedValueOnce({ msg: 'A' })
      .mockResolvedValueOnce({ msg: 'B' });
    const ref = serverRoute().loader<Data>(fn);

    const locA = {
      ...stateLoc,
      path: '/a',
      url: 'http://localhost/a',
    } as unknown as RouteLocation;
    const locB = {
      ...stateLoc,
      path: '/b',
      url: 'http://localhost/b',
    } as unknown as RouteLocation;

    // First mount: preload absent (default mock) -> cold fetch A.
    const { rerender } = render(<Probe loaderRef={ref} location={locA} />);
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'A' }));
    expect(preload.getPreloadedData).toHaveBeenCalledTimes(1);

    // Now the persisted client-written attribute would report a present `null`
    // IF the runner re-read it on the navigation.
    vi.mocked(preload.getPreloadedData).mockReturnValue({
      present: true,
      value: null as unknown as Data,
    });

    // Navigate (location change): must cold-fetch B and surface loading, never
    // adopt the stale `null`.
    await act(async () => {
      rerender(<Probe loaderRef={ref} location={locB} />);
    });
    await waitFor(() => expect(viewData(captured)).toEqual({ msg: 'B' }));
    // The preload was NOT consulted again on the navigation.
    expect(preload.getPreloadedData).toHaveBeenCalledTimes(1);
  });

  // The value (or the deny) came with the server's HTML, and so did what it
  // was computed from.
  describe.each(['value', 'deny'])('a server-rendered %s', (kind) => {
    it('is kept until a param the server read changes', async () => {
      vi.mocked(preload.getPreloadedReads).mockReturnValueOnce(
        new Set(['page'])
      );
      if (kind === 'value') {
        vi.mocked(preload.getPreloadedData).mockReturnValue({
          present: true,
          value: { msg: 'server' },
        });
      } else {
        vi.mocked(preload.getPreloadedDeny).mockReturnValueOnce({
          present: true,
          message: 'no such page',
        });
      }
      const fn = vi.fn(async (): Promise<Data> => ({ msg: 'fetched' }));
      const ref = serverRoute().loader<Data>(fn);
      const at = (searchParams: Record<string, string>) => ({
        path: '/state',
        pathParams: {},
        searchParams,
      });
      const { rerender } = render(
        <Probe loaderRef={ref} location={at({ page: '1' })} />
      );
      const first = captured.view;

      await act(async () => {
        rerender(
          <Probe loaderRef={ref} location={at({ page: '1', tab: 'x' })} />
        );
      });
      expect(captured.view).toEqual(first);
      expect(fn).not.toHaveBeenCalled();

      await act(async () => {
        rerender(<Probe loaderRef={ref} location={at({ page: '2' })} />);
      });
      await waitFor(() =>
        expect(viewData(captured)).toEqual({ msg: 'fetched' })
      );
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });
});
