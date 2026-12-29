import { describe, it, expect, vi } from 'vitest';
import { createCache, runRequestScope } from '../cache.js';
import { env } from '../is-browser.js';

describe('createCache', () => {
  it('get() returns null initially', () => {
    const cache = createCache<{ name: string }>();
    expect(cache.get()).toBeNull();
  });

  it('set() + get() round-trip', () => {
    const cache = createCache<{ name: string }>();
    cache.set({ name: 'hello' });
    expect(cache.get()).toEqual({ name: 'hello' });
  });

  it('has() is false before set, true after', () => {
    const cache = createCache<{ name: string }>();
    expect(cache.has()).toBe(false);
    cache.set({ name: 'hello' });
    expect(cache.has()).toBe(true);
  });

  it('invalidate() resets the cache to empty', () => {
    const cache = createCache<{ name: string }>();
    cache.set({ name: 'old' });
    expect(cache.has()).toBe(true);
    cache.invalidate();
    expect(cache.get()).toBeNull();
    expect(cache.has()).toBe(false);
  });
});

describe('LoaderCache: location-aware keying', () => {
  it('returns null from get(locKey) when the cached value was set for a different locKey', () => {
    const cache = createCache<{ id: number }>();
    cache.set({ id: 1 }, '/movies/1?');
    expect(cache.has('/movies/2?')).toBe(false);
    expect(cache.get('/movies/2?')).toBe(null);
  });

  it('returns the value from get(locKey) when locKeys match', () => {
    const cache = createCache<{ id: number }>();
    cache.set({ id: 1 }, '/movies/1?');
    expect(cache.has('/movies/1?')).toBe(true);
    expect(cache.get('/movies/1?')).toEqual({ id: 1 });
  });

  it('keeps an unkeyed set apart from keyed reads', () => {
    const cache = createCache<{ id: number }>();
    cache.set({ id: 1 });
    expect(cache.has('/anywhere')).toBe(false);
    expect(cache.get()).toEqual({ id: 1 });
  });

  it('holds more than one key at a time', () => {
    const cache = createCache<{ id: number }>();
    cache.set({ id: 1 }, '/movies/1?');
    cache.set({ id: 2 }, '/movies/2?');
    expect(cache.get('/movies/1?')).toEqual({ id: 1 });
    expect(cache.get('/movies/2?')).toEqual({ id: 2 });
    cache.invalidate();
    expect(cache.has('/movies/1?')).toBe(false);
    expect(cache.has('/movies/2?')).toBe(false);
  });

  it('evicts the least recently used key past its bound', () => {
    const cache = createCache<number>();
    cache.set(0, 'k0');
    cache.set(1, 'k1');
    cache.get('k0'); // k1 is now the oldest
    for (let i = 2; i <= 50; i++) cache.set(i, `k${i}`);
    expect(cache.has('k0')).toBe(true);
    expect(cache.has('k1')).toBe(false);
  });
});

describe('createCache request-scoped storage on the server', () => {
  it('does not leak cache writes between concurrent server requests', async () => {
    const cache = createCache<{ user: string }>();
    const previousEnv = env.current;
    env.current = 'server';
    try {
      const observed: Array<{
        before: { user: string } | null;
        after: { user: string } | null;
      }> = [];

      const handleRequest = async (user: string) => {
        return runRequestScope(async () => {
          const before = cache.get();
          await Promise.resolve();
          cache.set({ user });
          await Promise.resolve();
          const after = cache.get();
          observed.push({ before, after });
        });
      };

      await Promise.all([
        handleRequest('alice'),
        handleRequest('bob'),
        handleRequest('carol'),
      ]);

      for (const o of observed) {
        expect(o.before).toBeNull();
      }
      expect(observed.map((o) => o.after?.user).sort()).toEqual([
        'alice',
        'bob',
        'carol',
      ]);
    } finally {
      env.current = previousEnv;
    }
  });

  it('falls back to module-scoped storage when no request scope is active (browser path)', () => {
    const cache = createCache<{ val: number }>();
    cache.set({ val: 7 });
    expect(cache.get()).toEqual({ val: 7 });
  });

  it('warns exactly once when the server-side ALS fallback engages (no request store)', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const previousEnv = env.current;
    env.current = 'server';
    try {
      const cache = createCache<{ val: number }>();
      cache.set({ val: 1 });
      cache.set({ val: 2 });
      expect(cache.get()).toEqual({ val: 2 });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain('AsyncLocalStorage absent');
    } finally {
      env.current = previousEnv;
      warnSpy.mockRestore();
    }
  });
});
