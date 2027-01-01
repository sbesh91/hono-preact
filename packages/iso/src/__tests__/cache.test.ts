import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { createCache } from '../cache.js';
import { env } from '../is-browser.js';

const at = (path: string, searchParams: Record<string, string> = {}) => ({
  path,
  pathParams: {},
  searchParams,
});
const none = new Set<string>();

const originalEnv = env.current;
beforeEach(() => {
  env.current = 'browser';
});
afterEach(() => {
  env.current = originalEnv;
});

describe('createCache', () => {
  it('finds a value by path, and nothing once invalidated', () => {
    const cache = createCache<number>();
    expect(cache.find(at('/a'))).toBeUndefined();
    cache.put(1, at('/a'), none);
    cache.put(2, at('/b'), none);
    expect(cache.find(at('/a'))?.value).toBe(1);
    expect(cache.find(at('/b'))?.value).toBe(2);
    cache.invalidate();
    expect(cache.find(at('/a'))).toBeUndefined();
  });

  it('compares only the search params the value was read from', () => {
    const cache = createCache<string>();
    cache.put('p1', at('/a', { page: '1', tab: 'x' }), new Set(['page']));
    expect(cache.find(at('/a', { page: '1', tab: 'y' }))?.value).toBe('p1');
    expect(cache.find(at('/a', { page: '2', tab: 'x' }))).toBeUndefined();
    expect(cache.find(at('/a'))).toBeUndefined();
  });

  it('matches only the exact query when the reads are unknown', () => {
    const cache = createCache<number>();
    cache.put(1, at('/a', { page: '1' }), '*');
    expect(cache.find(at('/a', { page: '1' }))?.value).toBe(1);
    expect(cache.find(at('/a', { page: '1', tab: 'x' }))).toBeUndefined();
    expect(cache.find(at('/a'))).toBeUndefined();
  });

  it('replaces the value for a location it already answers', () => {
    const cache = createCache<string>();
    cache.put('old', at('/a', { q: '1' }), none);
    // The loader now reads `q`, so this answers only for `?q=2`.
    cache.put('new', at('/a', { q: '2' }), new Set(['q']));
    expect(cache.find(at('/a', { q: '2' }))?.value).toBe('new');
    expect(cache.find(at('/a', { q: '3' }))).toBeUndefined();
  });

  it('holds a value that is undefined', () => {
    const cache = createCache<undefined>();
    cache.put(undefined, at('/a'), none);
    expect(cache.find(at('/a'))).toMatchObject({ value: undefined });
  });

  it('evicts the least recently used value past its bound', () => {
    const cache = createCache<number>();
    cache.put(0, at('/0'), none);
    cache.put(1, at('/1'), none);
    cache.find(at('/0')); // /1 is now the oldest
    for (let i = 2; i <= 50; i++) cache.put(i, at(`/${i}`), none);
    expect(cache.find(at('/0'))?.value).toBe(0);
    expect(cache.find(at('/1'))).toBeUndefined();
  });

  it('holds nothing on the server, where every request would share it', () => {
    env.current = 'server';
    const cache = createCache<string>();
    cache.put('alice', at('/me'), none);
    expect(cache.find(at('/me'))).toBeUndefined();
  });
});
