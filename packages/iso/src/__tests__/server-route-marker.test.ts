import { describe, it, expect } from 'vitest';
import { serverRoute } from '../server-route.js';
import { toInternalLoaderRef } from '../define-loader.js';

describe('runtime route marker', () => {
  it('serverRoute().loader stamps __routeId at runtime', () => {
    const ref = serverRoute('/movies/:id').loader(async () => 1);
    expect(toInternalLoaderRef(ref).__routeId).toBe('/movies/:id');
  });
  it('serverRoute().loader has no __routeId (route-independent)', () => {
    const ref = serverRoute().loader(async () => 1);
    expect(toInternalLoaderRef(ref).__routeId).toBeUndefined();
  });
});
