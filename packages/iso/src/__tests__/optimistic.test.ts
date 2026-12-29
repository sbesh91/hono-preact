// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/preact';
import { useOptimistic } from '../optimistic.js';
import { manualAction } from './submission-harness.js';

afterEach(() => {
  cleanup();
});

describe('useOptimistic', () => {
  it('returns base value when no entries are queued', () => {
    const { action } = manualAction<number>();
    const { result } = renderHook(() =>
      useOptimistic(action, [1, 2, 3], (current, p) => [...current, p])
    );
    expect(result.current.value).toEqual([1, 2, 3]);
  });

  it('a submission is applied to the value', () => {
    const { action, begin: dispatch } = manualAction<number>();
    const { result } = renderHook(() =>
      useOptimistic(action, [1, 2], (current, p) => [...current, p])
    );
    act(() => {
      dispatch(3);
    });
    expect(result.current.value).toEqual([1, 2, 3]);
  });

  it('handle.revert() removes the entry immediately', () => {
    const { action, begin: dispatch } = manualAction<number>();
    const { result } = renderHook(() =>
      useOptimistic(action, [1, 2], (current, p) => [...current, p])
    );
    let handle!: { settle: () => void; revert: () => void };
    act(() => {
      handle = dispatch(99);
    });
    expect(result.current.value).toEqual([1, 2, 99]);
    act(() => {
      handle.revert();
    });
    expect(result.current.value).toEqual([1, 2]);
  });

  it('handle.settle() keeps entry visible until base ref changes', () => {
    const { action, begin: dispatch } = manualAction<number>();
    const { result, rerender } = renderHook(
      ({ base }: { base: number[] }) =>
        useOptimistic(action, base, (current, p) => [...current, p]),
      { initialProps: { base: [1, 2] } }
    );
    let handle!: { settle: () => void; revert: () => void };
    act(() => {
      handle = dispatch(99);
    });
    expect(result.current.value).toEqual([1, 2, 99]);

    // settle does not remove immediately
    act(() => {
      handle.settle();
    });
    expect(result.current.value).toEqual([1, 2, 99]);

    // new base reference evicts the ready entry
    rerender({ base: [1, 2, 99] });
    expect(result.current.value).toEqual([1, 2, 99]);
    // and the queue is empty — confirm by adding another entry that the reducer applies on the new base
    act(() => {
      dispatch(100);
    });
    expect(result.current.value).toEqual([1, 2, 99, 100]);
  });

  it('settling one of two leaves active entries intact through base change', () => {
    const { action, begin: dispatch } = manualAction<number>();
    const { result, rerender } = renderHook(
      ({ base }: { base: number[] }) =>
        useOptimistic(action, base, (current, p) => [...current, p]),
      { initialProps: { base: [1] } }
    );
    let handleA!: { settle: () => void; revert: () => void };
    let handleB!: { settle: () => void; revert: () => void };
    act(() => {
      handleA = dispatch(2);
    });
    act(() => {
      handleB = dispatch(3);
    });
    expect(result.current.value).toEqual([1, 2, 3]);

    // A settles (server confirmed); B still active
    act(() => {
      handleA.settle();
    });

    // base updates to reflect A's confirmed state — A:ready evicted; B:active remains
    rerender({ base: [1, 2] });
    expect(result.current.value).toEqual([1, 2, 3]);

    // B then completes
    act(() => {
      handleB.settle();
    });
    rerender({ base: [1, 2, 3] });
    expect(result.current.value).toEqual([1, 2, 3]);

    // Confirm queue is fully drained
    act(() => {
      dispatch(4);
    });
    expect(result.current.value).toEqual([1, 2, 3, 4]);
  });

  it('base change with an IDLE queue still re-derives the value (no staleness)', () => {
    const { action } = manualAction<number>();
    const { result, rerender } = renderHook(
      ({ base }: { base: number[] }) =>
        useOptimistic(action, base, (current, p) => [...current, p]),
      { initialProps: { base: [1, 2] } }
    );
    // Force an initial computation/caching of the derived value BEFORE base
    // changes, with an empty (idle) queue: no dispatch, no ready entries.
    expect(result.current.value).toEqual([1, 2]);

    // base advances while the queue is idle. The reconciliation effect has
    // nothing to drop (queue is already empty), so it is a no-op; only the
    // value fold should react to the base change.
    rerender({ base: [1, 2, 3] });
    expect(result.current.value).toEqual([1, 2, 3]);
  });

  it('base ref change with no ready entries leaves queue intact', () => {
    const { action, begin: dispatch } = manualAction<number>();
    const { result, rerender } = renderHook(
      ({ base }: { base: number[] }) =>
        useOptimistic(action, base, (current, p) => [...current, p]),
      { initialProps: { base: [1] } }
    );
    act(() => {
      dispatch(99); // active entry, not settled
    });
    rerender({ base: [1, 2] });
    expect(result.current.value).toEqual([1, 2, 99]);
  });

  it('multiple entries reduce in insertion order', () => {
    const { action, begin: dispatch } = manualAction<string>();
    const { result } = renderHook(() =>
      useOptimistic(action, '', (current, p) => current + p)
    );
    act(() => {
      dispatch('a');
    });
    act(() => {
      dispatch('b');
    });
    act(() => {
      dispatch('c');
    });
    expect(result.current.value).toBe('abc');
  });

  it('revert is idempotent', () => {
    const { action, begin: dispatch } = manualAction<number>();
    const { result } = renderHook(() =>
      useOptimistic(action, [0], (current, p) => [...current, p])
    );
    let handle!: { settle: () => void; revert: () => void };
    act(() => {
      handle = dispatch(1);
    });
    act(() => {
      handle.revert();
    });
    act(() => {
      handle.revert();
    });
    expect(result.current.value).toEqual([0]);
  });

  it('settle then revert keeps the entry', () => {
    const { action, begin: dispatch } = manualAction<number>();
    const { result } = renderHook(() =>
      useOptimistic(action, [0], (current, p) => [...current, p])
    );
    let handle!: { settle: () => void; revert: () => void };
    act(() => {
      handle = dispatch(1);
    });
    act(() => {
      handle.settle();
    });
    act(() => {
      handle.revert();
    });
    expect(result.current.value).toEqual([0, 1]);
  });

  it('revert then settle is a no-op for the second call', () => {
    const { action, begin: dispatch } = manualAction<number>();
    const { result } = renderHook(() =>
      useOptimistic(action, [0], (current, p) => [...current, p])
    );
    let handle!: { settle: () => void; revert: () => void };
    act(() => {
      handle = dispatch(1);
    });
    act(() => {
      handle.revert();
    });
    act(() => {
      handle.settle();
    });
    expect(result.current.value).toEqual([0]);
  });

  it('works with primitive base via Object.is equality', () => {
    const { action, begin: dispatch } = manualAction<number>();
    const { result, rerender } = renderHook(
      ({ base }: { base: number }) =>
        useOptimistic(action, base, (current, p) => current + p),
      { initialProps: { base: 10 } }
    );
    let handle!: { settle: () => void; revert: () => void };
    act(() => {
      handle = dispatch(5);
    });
    expect(result.current.value).toBe(15);
    act(() => {
      handle.settle();
    });
    rerender({ base: 15 }); // new "base" reference (primitive, but Object.is(10, 15) is false)
    expect(result.current.value).toBe(15);
  });
});
