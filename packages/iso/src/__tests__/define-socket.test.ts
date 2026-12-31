import { serverRoute } from '../server-route.js';
import { describe, it, expect } from 'vitest';

describe('serverRoute().socket', () => {
  it('returns the handler object (server def doubles as the ref)', () => {
    const open = () => undefined;
    const ref = serverRoute().socket<{ a: 1 }, { b: 2 }, undefined>({ open });
    // The runtime value is the handler (server reads .open/.message/.use).
    expect((ref as { open?: unknown }).open).toBe(open);
  });
});
