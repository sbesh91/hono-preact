// @vitest-environment happy-dom
// `useOptimistic` holds `reducer` in a signal so a reducer closing over changing
// props does not stay pinned to the mount render's copy. That signal was written
// unconditionally every render, and an inline arrow is a fresh identity every
// render, so the write always notified.
//
// The question these pin: does that notification reach a component that reads
// the projection, and does it sustain itself while an optimistic entry is
// pending (when the recomputed value is also a fresh array)?
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/preact';
import { useOptimistic } from '../optimistic.js';
import { manualAction } from './submission-harness.js';

afterEach(cleanup);

describe('useOptimistic with an inline reducer', () => {
  it('does not loop while an optimistic entry is pending', async () => {
    const { action, begin: dispatch } = manualAction<number>();
    let renders = 0;

    function Host() {
      renders++;
      if (renders > 40) throw new Error(`render loop: ${renders} renders`);
      // Inline arrow: a new reducer identity on every single render.
      const view = useOptimistic(action, [1, 2], (cur, p) => [...cur, p]);
      return <span>{view.value.join(',')}</span>;
    }

    render(<Host />);
    const afterMount = renders;

    // Queue non-empty from here on, so the projection recomputes to a FRESH
    // array each time it is invalidated.
    await act(async () => {
      dispatch(3);
    });
    const afterDispatch = renders;

    // Give any self-sustaining cycle several turns to show itself.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(renders).toBe(afterDispatch);
    expect(renders - afterMount).toBeLessThanOrEqual(2);
  });

  it('CONTROL: the pending entry is actually projected', async () => {
    const { action, begin: dispatch } = manualAction<number>();
    let seen = '';
    function Host() {
      const view = useOptimistic(action, [1, 2], (cur, p) => [...cur, p]);
      seen = view.value.join(',');
      return null;
    }
    render(<Host />);
    await act(async () => {
      dispatch(3);
    });
    expect(seen).toBe('1,2,3');
  });

  it('a reducer closing over changing props still folds with the latest one', async () => {
    const { action, begin: dispatch } = manualAction<number>();
    let seen = '';
    function Host({ mult }: { mult: number }) {
      const view = useOptimistic(action, [] as number[], (cur, p) => [
        ...cur,
        p * mult,
      ]);
      seen = view.value.join(',');
      return null;
    }
    const { rerender } = render(<Host mult={1} />);
    rerender(<Host mult={10} />);
    await act(async () => {
      dispatch(3);
    });
    // The whole reason `reducer` is held in a signal rather than captured.
    expect(seen).toBe('30');
  });
});

describe('useOptimistic: an inline reducer and a bound leaf', () => {
  it('does not re-render the leaf when nothing about the projection changed', async () => {
    const { action, begin: dispatch } = manualAction<number>();
    let leafRenders = 0;

    function Leaf({ view }: { view: { value: number[] } }) {
      leafRenders++;
      return <span>{view.value.join(',')}</span>;
    }
    function Host({ tick }: { tick: number }) {
      const view = useOptimistic(action, [1, 2], (cur, p) => [...cur, p]);
      return (
        <div data-tick={tick}>
          <Leaf view={view} />
        </div>
      );
    }

    const { rerender } = render(<Host tick={0} />);
    await act(async () => {
      dispatch(3);
    });
    const before = leafRenders;

    // Host re-renders for its own reasons. The projection is unchanged, so the
    // leaf bound to it has nothing to do.
    await act(async () => {
      rerender(<Host tick={1} />);
    });

    expect(leafRenders).toBe(before);
  });
});
