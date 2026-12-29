// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest';
import {
  defineLoader,
  makeLoaderRef,
  toInternalLoaderRef,
} from '../define-loader.js';
import { createCache } from '../cache.js';
import { LoaderDataContext, type LoaderData } from '../internal/contexts.js';
import { h } from 'preact';
import { signal } from '@preact/signals';
import { render } from '@testing-library/preact';

describe('defineLoader', () => {
  it('returns an unkeyed LoaderRef when called with only a function (no name, no opts)', () => {
    // The (fn) form is now valid. The plugin will rewrite it to (fn, { __moduleKey })
    // at build time. Without opts the symbol is local (not registered), so
    // Symbol.keyFor returns undefined.
    const ref = defineLoader(async () => ({}));
    expect(typeof toInternalLoaderRef(ref).__id).toBe('symbol');
    expect(Symbol.keyFor(toInternalLoaderRef(ref).__id)).toBeUndefined();
  });
});

describe('defineLoader (path-keyed __moduleKey form)', () => {
  it('accepts (fn, { __moduleKey }) and derives __id from the key', () => {
    const ref = makeLoaderRef(async () => ({}), {
      __moduleKey: 'apps/site/src/pages/movies',
    });
    expect(Symbol.keyFor(ref.__id)).toBe(
      '@hono-preact/loader:apps/site/src/pages/movies'
    );
  });

  it('produces the same __id symbol for two calls with the same __moduleKey', () => {
    const a = makeLoaderRef(async () => ({}), { __moduleKey: 'pages/movies' });
    const b = makeLoaderRef(async () => ({}), { __moduleKey: 'pages/movies' });
    expect(a.__id).toBe(b.__id);
  });

  it('produces distinct __id for distinct __moduleKey values', () => {
    const a = makeLoaderRef(async () => ({}), { __moduleKey: 'pages/movies' });
    const b = makeLoaderRef(async () => ({}), {
      __moduleKey: 'pages/admin/movies',
    });
    expect(a.__id).not.toBe(b.__id);
  });
});

describe('LoaderRef methods', () => {
  it('attaches a cache to every loader by default', () => {
    const loader = defineLoader(async () => ({ value: 1 }));
    expect(toInternalLoaderRef(loader).cache).toBeDefined();
    expect(typeof toInternalLoaderRef(loader).cache.get).toBe('function');
    expect(typeof toInternalLoaderRef(loader).cache.invalidate).toBe(
      'function'
    );
  });

  it('uses the cache passed in opts when provided', () => {
    const shared = createCache<{ value: number }>();
    const loader = defineLoader(async () => ({ value: 1 }), { cache: shared });
    expect(toInternalLoaderRef(loader).cache).toBe(shared);
  });

  it('invalidate() clears the loader cache', () => {
    const loader = defineLoader(async () => ({ value: 1 }));
    toInternalLoaderRef(loader).cache.set({ value: 1 });
    expect(toInternalLoaderRef(loader).cache.has()).toBe(true);
    loader.invalidate();
    expect(toInternalLoaderRef(loader).cache.has()).toBe(false);
  });

  it('two defineLoader calls with the same __moduleKey share a cache', () => {
    const a = makeLoaderRef(async () => ({ x: 1 }), {
      __moduleKey: 'shared-cache-test',
    });
    const b = makeLoaderRef(async () => ({ x: 1 }), {
      __moduleKey: 'shared-cache-test',
    });
    a.cache.set({ x: 1 });
    expect(b.cache.has()).toBe(true);
    expect(b.cache.get()).toEqual({ x: 1 });
    b.invalidate();
    expect(a.cache.has()).toBe(false);
  });

  it('unkeyed loaders get distinct caches', () => {
    const a = defineLoader(async () => ({ x: 1 }));
    const b = defineLoader(async () => ({ x: 1 }));
    toInternalLoaderRef(a).cache.set({ x: 1 });
    expect(toInternalLoaderRef(b).cache.has()).toBe(false);
  });

  it('useData() returns a reactive signal of the discriminated LoaderState (review #1,#2)', () => {
    // useData() returns a ReadonlySignal wrapping the loader context's
    // discriminated union, not the raw value: a resolved loader reads as
    // { status: 'success', data } through `.value`.
    const loader = defineLoader(async () => ({ value: 42 }));
    const Probe = () => {
      const state = loader.useData();
      return h('span', null, JSON.stringify(state.value));
    };
    const { container } = render(
      h(
        LoaderDataContext.Provider,
        {
          value: signal<LoaderData>({
            status: 'success',
            data: { value: 42 },
          }),
        },
        h(Probe, null)
      )
    );
    expect(container.textContent).toBe(
      '{"status":"success","data":{"value":42}}'
    );
  });

  it('useData() throws when called outside a <Loader> / loader.View', () => {
    const loader = defineLoader(async () => ({ value: 1 }));
    expect(() => {
      const Probe = () => {
        loader.useData();
        return null;
      };
      render(h(Probe, null));
    }).toThrow(/loader\.View.*render function|<Loader>/);
  });
});

describe('defineLoader: streaming acceptance', () => {
  it('accepts an async-generator loader', () => {
    const ref = defineLoader(async function* () {
      yield { tick: 1 };
      yield { tick: 2 };
    });
    expect(typeof toInternalLoaderRef(ref).fn).toBe('function');
  });

  it('accepts a ReadableStream<T>-returning loader', () => {
    const ref = defineLoader(
      async () =>
        new ReadableStream<{ tick: number }>({
          start(c) {
            c.enqueue({ tick: 1 });
            c.close();
          },
        })
    );
    expect(typeof toInternalLoaderRef(ref).fn).toBe('function');
  });

  it('passes signal in ctx', async () => {
    let seen: { hasSignal: boolean } | null = null;
    const ref = defineLoader(async (ctx) => {
      seen = { hasSignal: ctx.signal instanceof AbortSignal };
      return {};
    });
    const ac = new AbortController();
    const fn = toInternalLoaderRef(ref).fn as (props: {
      signal: AbortSignal;
    }) => Promise<unknown>;
    await fn({ signal: ac.signal });
    expect(seen).toEqual({ hasSignal: true });
  });
});
