// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { _defineRouteLoader, makeLoaderRef } from '../define-loader.js';
import { prefetch } from '../prefetch.js';

afterEach(() => vi.restoreAllMocks());

describe('prefetch (browser)', () => {
  it('POSTs to /__loaders instead of invoking ref.fn directly', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: '42' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    let fnInvoked = false;
    const ref = _defineRouteLoader(
      '/movies/:id',
      async ({ location }) => {
        fnInvoked = true;
        return { id: location.pathParams.id };
      },
      { __moduleKey: 'movie-by-id' }
    );

    const result = await prefetch(ref, {
      url: '/movies/42',
      route: '/movies/:id',
    });

    expect(fnInvoked).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/__loaders');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body as string);
    expect(body.module).toBe('movie-by-id');
    expect(body.loader).toBe('default');
    expect(body.location.pathParams).toEqual({ id: '42' });
    expect(result).toEqual({ id: '42' });
  });

  it('writes the RPC result into the loader cache under the prefetched location', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ q: 'hi' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const ref = _defineRouteLoader(
      '/search',
      async ({ location }) => ({ q: location.searchParams.q }),
      { __moduleKey: 'search-by-q' }
    );
    await prefetch(ref, { url: '/search?q=hi' });
    const at = (q: string) => ({
      path: '/search',
      pathParams: {},
      searchParams: { q },
    });
    expect(ref.cache?.find(at('hi'))?.value).toEqual({ q: 'hi' });
    expect(ref.cache?.find(at('other'))).toBeUndefined();
  });

  it('is a no-op when the cache is already warm for this URL (hover repeats)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: '42' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    // Unique __moduleKey isolates this test's cache from any other test in
    // this file. serverRoute().loader caches live in a process-global Symbol.for
    // registry and persist across tests; sharing a module key would let
    // earlier tests pre-warm this one's cache.
    const ref = _defineRouteLoader<{ id: string }>(
      '/movies/:id',
      async ({ location }) => ({ id: location.pathParams.id }),
      { __moduleKey: 'prefetch-no-op-on-repeat' }
    );

    // First prefetch populates the cache.
    const first = await prefetch(ref, {
      url: '/movies/42',
      route: '/movies/:id',
    });
    expect(first).toEqual({ id: '42' });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second prefetch for the SAME URL returns from cache, no network.
    const second = await prefetch(ref, {
      url: '/movies/42',
      route: '/movies/:id',
    });
    expect(second).toEqual({ id: '42' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does fetch when the URL changes (no false cache hit across distinct keys)', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: '41' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: '42' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const ref = _defineRouteLoader<{ id: string }>(
      '/movies/:id',
      async ({ location }) => ({ id: location.pathParams.id }),
      { __moduleKey: 'movie-by-id-distinct' }
    );

    await prefetch(ref, { url: '/movies/41', route: '/movies/:id' });
    await prefetch(ref, { url: '/movies/42', route: '/movies/:id' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends the loader name from the loaderRef (defaults to "default")', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const ref = makeLoaderRef(async () => ({ ok: true }), {
      __moduleKey: 'mod',
      __loaderName: 'detail',
    });
    await prefetch(ref, { url: '/x' });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.loader).toBe('detail');
  });
});

const at = (path: string, searchParams: Record<string, string> = {}) => ({
  path,
  pathParams: {},
  searchParams,
});

describe('prefetch with data (browser)', () => {
  const movieLoader = (moduleKey: string) =>
    _defineRouteLoader(
      '/movies/:id',
      async ({ location }): Promise<{ id: string; title?: string }> => ({
        id: location.pathParams.id,
      }),
      { __moduleKey: moduleKey }
    );

  it('stores the data for that exact URL without a request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const ref = movieLoader('prefetch-data');
    const data = { id: '42', title: 'Dune' };

    const pending = prefetch(ref, { url: '/movies/42/?lang=en&x=1', data });
    // Stored before the promise settles, so a handler can seed then navigate.
    const query = { lang: 'en', x: '1' };
    expect(ref.cache.find(at('/movies/42', query))?.value).toBe(data);
    expect(await pending).toBe(data);
    expect(ref.cache.find(at('/movies/41', query))).toBeUndefined();
    // Nothing says the loader ignores `x`.
    expect(ref.cache.find(at('/movies/42', { lang: 'en' }))).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('replaces the value already cached for that location', async () => {
    const ref = movieLoader('prefetch-data-replace');
    await prefetch(ref, { url: '/movies/42', data: { id: '42', title: 'a' } });
    await prefetch(ref, { url: '/movies/42', data: { id: '42', title: 'b' } });
    expect(ref.cache.find(at('/movies/42'))?.value).toEqual({
      id: '42',
      title: 'b',
    });
  });

  it('fetches when data is undefined, so a failed lookup still warms', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: '42' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    const ref = movieLoader('prefetch-data-undefined');
    await prefetch(ref, { url: '/movies/42', data: undefined });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects data with no location, which no page would read', async () => {
    const ref = movieLoader('prefetch-data-no-location');
    await expect(prefetch(ref, { data: { id: '42' } })).rejects.toThrow(
      /`data` needs a `url` or `location`/
    );
  });
});

describe('prefetch of a streaming loader (browser)', () => {
  it('returns the first value, drops the connection and caches nothing', async () => {
    let signal: AbortSignal | null | undefined;
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      signal = init.signal;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          // Never closed: only an abort ends this connection.
          controller.enqueue(new TextEncoder().encode('data: {"n":1}\n\n'));
        },
      });
      return new Response(body, {
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const ref = makeLoaderRef<{ n: number }>(
      async function* () {
        yield { n: 0 };
      },
      { __moduleKey: 'prefetch-stream' }
    );

    await expect(prefetch(ref, { url: '/feed' })).resolves.toEqual({ n: 1 });
    expect(signal?.aborted).toBe(true);

    await prefetch(ref, { url: '/feed' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
