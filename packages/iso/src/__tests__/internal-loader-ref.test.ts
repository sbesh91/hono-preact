import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { defineAction } from '../action.js';
import { defineLoader, toInternalLoaderRef } from '../define-loader.js';
import { prefetch } from '../prefetch.js';
import { createCaller } from '../server-caller.js';
import { serverRoute } from '../server-route.js';

describe('toInternalLoaderRef', () => {
  it('returns the same object for a loader ref', () => {
    const ref = defineLoader(async () => 1);
    expect(toInternalLoaderRef(ref)).toBe(ref);
  });

  it('names the problem when prefetch gets something else', async () => {
    // @ts-expect-error untyped callers can pass anything
    await expect(prefetch({})).rejects.toThrow(/not a loader/);
  });

  it('names the problem when a server caller gets neither a loader nor an action', async () => {
    let error: unknown;
    const app = new Hono().get('/', async (c) => {
      const { call } = createCaller(c);
      // @ts-expect-error untyped callers can pass anything
      error = await call({}).catch((e: unknown) => e);
      return c.body(null);
    });
    await app.request('/');
    expect(error).toMatchObject({
      message: expect.stringMatching(/expected a loader or an action/),
    });
  });
});

it('keeps the route id on the object the server guard reads', () => {
  const ref = serverRoute('/movies/:id').loader(async () => 1);
  expect(Object.entries(ref)).toContainEqual(['__routeId', '/movies/:id']);
});

// The Vite plugin injects private options after typechecking, so the public
// constructors have to forward options their own signatures do not declare.
// `Reflect.apply` makes the call the way the transformed code does: unchecked.
describe('options the Vite plugin injects', () => {
  const fn = async () => 1;
  const loaderKeys = { __moduleKey: 'pages/movies', __loaderName: 'list' };

  it('reach the ref through defineLoader', () => {
    expect(
      Reflect.apply(defineLoader, undefined, [fn, loaderKeys])
    ).toMatchObject(loaderKeys);
  });

  it('reach the ref through serverRoute().loader, with the route id', () => {
    const route = serverRoute('/movies/:id');
    expect(Reflect.apply(route.loader, route, [fn, loaderKeys])).toMatchObject({
      ...loaderKeys,
      __routeId: '/movies/:id',
      __routeBound: true,
    });
  });

  it('reach the ref through defineAction', () => {
    const ref = Reflect.apply(defineAction, undefined, [
      async () => 1,
      { __module: 'pages/movies', __action: 'add' },
    ]);
    expect(ref.__module).toBe('pages/movies');
    expect(ref.__action).toBe('add');
  });
});
