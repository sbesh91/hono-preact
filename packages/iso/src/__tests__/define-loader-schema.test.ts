import { describe, expect, it } from 'vitest';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { serverRoute } from '../server-route.js';
import { toInternalLoaderRef } from '../define-loader.js';

const s: StandardSchemaV1<unknown, unknown> = {
  '~standard': { version: 1, vendor: 'test', validate: (v) => ({ value: v }) },
};

describe('serverRoute.loader schema options', () => {
  it('stores searchSchema and paramsSchema on the ref', () => {
    const route = serverRoute('/items/:id');
    const ref = route.loader(async () => 1, {
      searchSchema: s,
      paramsSchema: s,
    });
    expect(toInternalLoaderRef(ref).searchSchema).toBe(s);
    expect(toInternalLoaderRef(ref).paramsSchema).toBe(s);
  });

  it('leaves them undefined when not provided', () => {
    const route = serverRoute('/items/:id');
    const ref = route.loader(async () => 1);
    expect(toInternalLoaderRef(ref).searchSchema).toBeUndefined();
    expect(toInternalLoaderRef(ref).paramsSchema).toBeUndefined();
  });
});
