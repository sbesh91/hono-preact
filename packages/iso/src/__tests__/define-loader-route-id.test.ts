import { describe, it, expect } from 'vitest';
import { toInternalLoaderRef } from '../define-loader.js';
import { serverRoute } from '../server-route.js';
import { timeout } from '../timeout.js';

describe('__routeId assignment', () => {
  it('serverRoute().loader gives ref.__routeId === undefined', () => {
    const fn = async () => ({ ok: true });
    const ref = serverRoute().loader(fn);
    expect(toInternalLoaderRef(ref).__routeId).toBeUndefined();
  });

  it('serverRoute(r).loader gives ref.__routeId === the route', () => {
    const route = serverRoute('/things/:id');
    const fn = async () => ({ ok: true });
    const ref = route.loader(fn);
    expect(toInternalLoaderRef(ref).__routeId).toBe('/things/:id');
  });

  it('serverRoute(r).loader still forwards opts', () => {
    const route = serverRoute('/things/:id');
    const fn = async () => ({ ok: true });
    const limit = timeout(1000);
    const ref = route.loader(fn, { use: [limit] });
    expect(toInternalLoaderRef(ref).use).toEqual([limit]);
    expect(toInternalLoaderRef(ref).__routeId).toBe('/things/:id');
  });

  it('serverRoute().loader still supports fn-first form with opts', () => {
    const fn = async () => ({ ok: true });
    const limit = timeout(1000);
    const ref = serverRoute().loader(fn, { use: [limit] });
    expect(toInternalLoaderRef(ref).fn).toBe(fn);
    expect(toInternalLoaderRef(ref).use).toEqual([limit]);
    expect(toInternalLoaderRef(ref).__routeId).toBeUndefined();
  });
});
