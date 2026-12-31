import { describe, it, expect } from 'vitest';
import { makeLoaderRef, toInternalLoaderRef } from '../define-loader.js';
import { serverRoute } from '../server-route.js';

describe('serverRoute().loader: cacheKeyParams opt', () => {
  it('defaults cacheKeyParams to []', () => {
    const ref = makeLoaderRef(async () => ({}));
    expect(ref.cacheKeyParams).toEqual([]);
  });

  it('persists cacheKeyParams: string[]', () => {
    const ref = serverRoute('/x').loader(async () => ({}), {
      cacheKeyParams: ['genre', 'page'],
    });
    expect(toInternalLoaderRef(ref).cacheKeyParams).toEqual(['genre', 'page']);
  });

  it('persists cacheKeyParams: "*"', () => {
    const ref = serverRoute('/x').loader(async () => ({}), {
      cacheKeyParams: '*',
    });
    expect(toInternalLoaderRef(ref).cacheKeyParams).toBe('*');
  });
});

describe('serverRoute().loader: __loaderName opt', () => {
  it('defaults __loaderName to undefined when not provided', () => {
    const ref = makeLoaderRef(async () => ({}));
    expect(ref.__loaderName).toBeUndefined();
  });

  it('persists __loaderName from opts', () => {
    const ref = makeLoaderRef(async () => ({}), {
      __moduleKey: 'pages/movie',
      __loaderName: 'summary',
    });
    expect(ref.__loaderName).toBe('summary');
  });

  it('__id symbol incorporates __loaderName when both __moduleKey and __loaderName are set', () => {
    const ref = makeLoaderRef(async () => ({}), {
      __moduleKey: 'pages/movie',
      __loaderName: 'summary',
    });
    expect(Symbol.keyFor(ref.__id)).toBe(
      '@hono-preact/loader:pages/movie::summary'
    );
  });

  it('two loaders with same moduleKey but different loaderName have different __id', () => {
    const a = makeLoaderRef(async () => ({}), {
      __moduleKey: 'pages/movie',
      __loaderName: 'summary',
    });
    const b = makeLoaderRef(async () => ({}), {
      __moduleKey: 'pages/movie',
      __loaderName: 'cast',
    });
    expect(a.__id).not.toBe(b.__id);
  });

  it('two loaders with same moduleKey but no loaderName collapse (back-compat)', () => {
    const a = makeLoaderRef(async () => ({}), { __moduleKey: 'pages/foo' });
    const b = makeLoaderRef(async () => ({}), { __moduleKey: 'pages/foo' });
    expect(a.__id).toBe(b.__id);
  });
});

import { serializeLocationForCache } from '../internal/loader.js';

describe('serializeLocationForCache', () => {
  const loc = {
    path: '/movies/123',
    pathParams: { id: '123' },
    searchParams: { genre: 'action', utm_source: 'twitter' },
  };

  it('with params=[] returns path only (no search)', () => {
    expect(serializeLocationForCache(loc as any, [])).toBe('/movies/123?');
  });

  it('with params=["genre"] returns path plus filtered search', () => {
    expect(serializeLocationForCache(loc as any, ['genre'])).toBe(
      '/movies/123?genre=action'
    );
  });

  it('with params="*" returns path plus all sorted search', () => {
    expect(serializeLocationForCache(loc as any, '*')).toBe(
      '/movies/123?genre=action&utm_source=twitter'
    );
  });

  it('with params listing absent keys returns path plus only present', () => {
    expect(serializeLocationForCache(loc as any, ['nonexistent'])).toBe(
      '/movies/123?'
    );
  });
});
