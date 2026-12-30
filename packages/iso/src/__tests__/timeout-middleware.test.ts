import { describe, it, expect, vi } from 'vitest';
import { timeout } from '../timeout.js';
import type { ServerPageCtx } from '../define-middleware.js';

describe('timeout()', () => {
  it('is a server middleware that passes through at page scope', async () => {
    const mw = timeout(5);
    expect(mw).toMatchObject({ __kind: 'middleware', runs: 'server' });
    const next = vi.fn(async () => {});
    await mw.fn({ scope: 'page' } as ServerPageCtx, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it.each([1, 30_000, 2_147_483_647, false] as const)('accepts %s', (ms) => {
    expect(() => timeout(ms)).not.toThrow();
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648])(
    'rejects %s, naming the way to turn a limit off',
    (ms) => {
      expect(() => timeout(ms)).toThrow(RangeError);
      expect(() => timeout(ms)).toThrow(/timeout\(false\)/);
    }
  );
});
