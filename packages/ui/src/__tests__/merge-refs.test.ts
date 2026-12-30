import { describe, it, expect, vi } from 'vitest';
import { mergeRefs } from '../merge-refs.js';

describe('mergeRefs', () => {
  it('calls function refs with the node', () => {
    let seen: unknown = 'unset';
    const fn = (node: unknown) => {
      seen = node;
    };
    mergeRefs<string>(fn)('hello');
    expect(seen).toBe('hello');
  });

  it('assigns object refs', () => {
    const ref = { current: null as string | null };
    mergeRefs<string>(ref)('world');
    expect(ref.current).toBe('world');
  });

  it('skips null and undefined refs', () => {
    const ref = { current: null as string | null };
    expect(() => mergeRefs<string>(null, undefined, ref)('x')).not.toThrow();
    expect(ref.current).toBe('x');
  });

  it('fans out to every ref', () => {
    const a = { current: null as number | null };
    let b: number | null = null;
    mergeRefs<number>(a, (n) => {
      b = n;
    })(7);
    expect(a.current).toBe(7);
    expect(b).toBe(7);
  });

  it('returns the same ref for the same refs, in order', () => {
    const a = { current: null as number | null };
    const b = () => {};
    const merged = mergeRefs<number>(a, b);
    expect(mergeRefs<number>(a, null, b)).toBe(merged);
    expect(mergeRefs<number>(b, a)).not.toBe(merged);
    expect(mergeRefs<number>(a)).not.toBe(merged);
  });

  it('cleans up through a returned cleanup, and with null for the other refs', () => {
    const object = { current: null as number | null };
    const plain = vi.fn();
    const cleanup = vi.fn();
    const withCleanup = vi.fn(() => cleanup);
    const detach = mergeRefs<number>(object, plain, withCleanup)(7);
    expect(cleanup).not.toHaveBeenCalled();
    if (typeof detach !== 'function') throw new Error('expected a cleanup');
    detach();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(withCleanup).toHaveBeenCalledOnce();
    expect(plain).toHaveBeenLastCalledWith(null);
    expect(object.current).toBeNull();
  });
});
