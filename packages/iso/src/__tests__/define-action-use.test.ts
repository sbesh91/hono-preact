import { serverRoute } from '../server-route.js';
import { describe, it, expect } from 'vitest';

import { defineServerMiddleware } from '../define-middleware.js';

describe('serverRoute().action(use)', () => {
  it('accepts a use array of action-scope middleware', () => {
    const mw = defineServerMiddleware<'action'>(async (_c, next) => {
      await next();
    });
    const stub = serverRoute().action(async () => ({ ok: true }), {
      use: [mw],
    });
    expect((stub as unknown as { use: unknown[] }).use).toEqual([mw]);
  });

  it('continues to accept (fn) without opts (no-opts call signature)', () => {
    const stub = serverRoute().action(async () => ({ ok: true }));
    expect(stub).toBeDefined();
    expect((stub as unknown as { use?: unknown }).use).toBeUndefined();
  });
});
