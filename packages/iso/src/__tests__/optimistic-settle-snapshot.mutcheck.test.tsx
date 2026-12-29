// @vitest-environment happy-dom
/**
 * `useOptimistic` with `transition: true` under a `startViewTransition` that
 * runs its callback later, as browsers do. A stub that runs it at once hides
 * every ordering bug between an outcome and the queue write it causes.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/preact';
import { useOptimistic } from '../optimistic.js';
import { manualAction, type ManualSubmission } from './submission-harness.js';

// A DEFERRING startViewTransition: the update callback is parked and only runs
// when the test explicitly flushes, modelling the >=1-frame delay a real
// browser imposes. (Per spec, a transition skipped by a later one still runs
// its update callback, so parking both callbacks of two concurrent
// transitions is faithful.)
const parked: Array<() => unknown> = [];

function installDeferringSVT() {
  document.startViewTransition = ((cb: () => unknown) => {
    parked.push(cb);
    return {
      finished: Promise.resolve(),
      ready: Promise.resolve(),
      updateCallbackDone: Promise.resolve(),
    };
  }) as never;
}

async function flushTransitions() {
  const cbs = parked.splice(0);
  for (const cb of cbs) await cb();
}

let originalSVT: typeof document.startViewTransition | undefined;
beforeEach(() => {
  originalSVT = document.startViewTransition;
  parked.length = 0;
  installDeferringSVT();
});
afterEach(() => {
  if (originalSVT === undefined) {
    delete (document as { startViewTransition?: unknown }).startViewTransition;
  } else {
    document.startViewTransition = originalSVT;
  }
});

// Stable base references (the hook documents `base` must be stable).
const BASE_1: string[] = ['server'];
const BASE_2: string[] = ['server', 'saved-x'];

let h = manualAction<string>();
beforeEach(() => {
  h = manualAction<string>();
});

function Probe({ base }: { base: string[] }) {
  const value = useOptimistic(h.action, base, (acc, p) => [...acc, p], {
    transition: true,
  });
  return <span>{value.value.join('|')}</span>;
}

describe('useOptimistic outcomes under a deferred view transition', () => {
  it('keeps a submission that starts between a revert and its transition', async () => {
    const { container } = render(<Probe base={BASE_1} />);
    let hx!: ManualSubmission;
    act(() => {
      hx = h.begin('x');
    });
    act(() => hx.revert());
    act(() => {
      h.begin('y');
    });
    await act(async () => {
      await flushTransitions();
    });
    expect(container.textContent).toBe('server|y');
  });

  it('drops a settled entry when the base changes in the same tick', async () => {
    const { container, rerender } = render(<Probe base={BASE_1} />);
    let hx!: ManualSubmission;
    act(() => {
      hx = h.begin('saved-x');
    });
    act(() => hx.settle());
    rerender(<Probe base={BASE_2} />);
    await act(async () => {
      await flushTransitions();
    });
    expect(container.textContent).toBe('server|saved-x');
  });

  it('drops both of two entries that settled in the same frame', async () => {
    const { container, rerender } = render(<Probe base={BASE_1} />);

    let hx!: ManualSubmission;
    let hy!: ManualSubmission;
    act(() => {
      hx = h.begin('x');
    });
    act(() => {
      hy = h.begin('y');
    });
    expect(container.textContent).toBe('server|x|y');

    act(() => hx.settle());
    act(() => hy.settle());

    await act(async () => {
      await flushTransitions();
    });

    // Server data arrives carrying BOTH mutations; `base`-change eviction drops
    // `ready` entries, so nothing optimistic should be folded on top.
    rerender(<Probe base={BASE_2} />);
    await act(async () => {});

    expect(container.textContent).toBe('server|saved-x');
  });
});
