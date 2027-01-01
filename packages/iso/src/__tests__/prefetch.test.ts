import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { _defineRouteLoader } from '../define-loader.js';
import { prefetch } from '../prefetch.js';
import { env } from '../is-browser.js';

// These tests exercise the SSR / test direct-fn path. The browser RPC path is
// covered separately by prefetch.browser.test.ts.
describe('prefetch (direct-fn path)', () => {
  beforeEach(() => {
    env.current = 'server';
  });
  afterEach(() => {
    env.current = 'browser';
  });

  it('derives pathParams from url + route', async () => {
    const ref = _defineRouteLoader(
      '/movies/:id',
      async ({ location }) => {
        return { id: location.pathParams.id };
      },
      { __moduleKey: 'movie-by-id' }
    );
    const result = await prefetch(ref, {
      url: '/movies/42',
      route: '/movies/:id',
    });
    expect(result).toEqual({ id: '42' });
  });

  it('derives searchParams from url query string', async () => {
    const ref = _defineRouteLoader(
      '/search',
      async ({ location }) => {
        return { q: location.searchParams.q };
      },
      { __moduleKey: 'search-by-q' }
    );
    const result = await prefetch(ref, { url: '/search?q=hi' });
    expect(result).toEqual({ q: 'hi' });
  });

  it('derives a clean path (no trailing slash, leading slash preserved)', async () => {
    const ref = _defineRouteLoader(
      '/movies',
      async ({ location }) => {
        return { path: location.path };
      },
      { __moduleKey: 'path-echo' }
    );
    expect(await prefetch(ref, { url: '/movies/' })).toEqual({
      path: '/movies',
    });
    expect(await prefetch(ref, { url: '/' })).toEqual({ path: '/' });
    expect(await prefetch(ref, { url: '/movies/42?x=1' })).toEqual({
      path: '/movies/42',
    });
  });

  it('back-compat: location overrides url/route derivation', async () => {
    const ref = _defineRouteLoader(
      '/should-be-ignored/:id',
      async ({ location }) => {
        return {
          path: location.path,
          id: location.pathParams.id,
          q: location.searchParams.q,
        };
      },
      { __moduleKey: 'back-compat' }
    );
    const result = await prefetch(ref, {
      url: '/should-be-ignored',
      route: '/should-be-ignored/:id',
      location: {
        path: '/explicit',
        pathParams: { id: 'X' },
        searchParams: { q: 'Y' },
      },
    });
    expect(result).toEqual({ path: '/explicit', id: 'X', q: 'Y' });
  });

  it('no-args call resolves with an empty but type-complete location', async () => {
    const ref = _defineRouteLoader(
      '/empty-loc',
      async ({ location }) => {
        return {
          path: location.path,
          pathParams: location.pathParams,
          searchParams: location.searchParams,
        };
      },
      { __moduleKey: 'empty-loc' }
    );
    const result = await prefetch(ref);
    expect(result).toEqual({ path: '', pathParams: {}, searchParams: {} });
  });

  it('returns given data without running the loader or writing a cache', async () => {
    let ran = false;
    const ref = _defineRouteLoader(
      '/movies/:id',
      async () => {
        ran = true;
        return { id: '42' };
      },
      { __moduleKey: 'prefetch-data-server' }
    );
    const data = { id: '42' };
    expect(await prefetch(ref, { url: '/movies/42', data })).toBe(data);
    expect(ran).toBe(false);
    expect(
      ref.cache.find({
        path: '/movies/42',
        pathParams: { id: '42' },
        searchParams: {},
      })
    ).toBeUndefined();
  });

  it('rejects for a streaming loader, which only the browser can prefetch', async () => {
    const ref = _defineRouteLoader('/feed', async function* () {
      yield 1;
    });
    await expect(prefetch(ref, { url: '/feed' })).rejects.toThrow(
      /only be prefetched in the browser/
    );
  });
});
