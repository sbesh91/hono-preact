import { describe, it, expect } from 'vitest';
import { defineLoader, toInternalLoaderRef } from '../define-loader.js';

describe('defineLoader timeoutMs', () => {
  it('defaults timeoutMs to undefined when not specified', () => {
    const ref = defineLoader(async () => 1);
    expect(toInternalLoaderRef(ref).timeoutMs).toBeUndefined();
  });

  it('stores the provided timeoutMs on the ref', () => {
    const ref = defineLoader(async () => 1, { timeoutMs: 5000 });
    expect(toInternalLoaderRef(ref).timeoutMs).toBe(5000);
  });

  it('accepts false to disable', () => {
    const ref = defineLoader(async () => 1, { timeoutMs: false });
    expect(toInternalLoaderRef(ref).timeoutMs).toBe(false);
  });

  it('accepts 0 (fires immediately at request time)', () => {
    const ref = defineLoader(async () => 1, { timeoutMs: 0 });
    expect(toInternalLoaderRef(ref).timeoutMs).toBe(0);
  });

  it('rejects negative numbers', () => {
    expect(() => defineLoader(async () => 1, { timeoutMs: -1 })).toThrow(
      RangeError
    );
  });

  it('rejects NaN', () => {
    expect(() =>
      defineLoader(async () => 1, { timeoutMs: Number.NaN })
    ).toThrow(RangeError);
  });

  it('rejects Infinity', () => {
    expect(() =>
      defineLoader(async () => 1, { timeoutMs: Number.POSITIVE_INFINITY })
    ).toThrow(RangeError);
  });
});
