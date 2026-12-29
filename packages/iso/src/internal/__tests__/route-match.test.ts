import { describe, it, expect } from 'vitest';
import { defineRoutes } from '../../define-routes.js';
import { defineServerMiddleware } from '../../define-middleware.js';
import { matchRouteBranch } from '../route-match.js';

const view = () => Promise.resolve({ default: () => null });
const layout = () => Promise.resolve({ default: () => null });
const guard = () => [
  defineServerMiddleware(async (_ctx, next) => {
    await next();
  }),
];
const rootGuard = guard();
const appGuard = guard();

const { tree } = defineRoutes([
  {
    path: '/app',
    layout,
    use: appGuard,
    children: [
      { path: 'one', view },
      { path: '*', view },
    ],
  },
  { path: '*', view, use: rootGuard },
]);

const uses = (path: string) =>
  matchRouteBranch(tree, path, {}).map((n) => n.use);

describe('matchRouteBranch', () => {
  it('follows a layout into its catch-all at the layout path', () => {
    expect(uses('/app/nope')).toEqual([appGuard, []]);
    expect(uses('/app')).toEqual([appGuard, []]);
  });

  it('reaches the root catch-all at `/`', () => {
    expect(uses('/nope')).toEqual([rootGuard]);
    expect(uses('/')).toEqual([rootGuard]);
  });
});
