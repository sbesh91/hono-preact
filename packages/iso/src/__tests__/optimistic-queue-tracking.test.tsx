// @vitest-environment happy-dom
// `useOptimistic` read `queue.value` during render in the
// base-changed branch, subscribing the CALLING component to the queue. A caller
// that holds the returned signal and passes it to a leaf -- the pattern
// /docs/signals teaches as the point of the migration -- then re-rendered on the
// next dispatch anyway, which is the granularity it was trying to keep.
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/preact';
import type { ReadonlySignal } from '@preact/signals';
import { useOptimistic } from '../optimistic.js';
import { manualAction } from './submission-harness.js';

afterEach(cleanup);

describe('holding the signal does not subscribe the host to the queue', () => {
  it('does not re-render the caller on dispatch after `base` changed', async () => {
    const { action, begin: dispatch } = manualAction<number>();
    let hostRenders = 0;

    function Host({ base }: { base: number[] }) {
      hostRenders++;
      // Holds the signal; never reads `.value`. A leaf would read it.
      useOptimistic(action, base, (cur, p) => [...cur, p]);
      return null;
    }

    const { rerender } = render(<Host base={[1]} />);
    // The read only happens in the `base` changed branch, so drive that first.
    rerender(<Host base={[1, 2]} />);
    const before = hostRenders;

    await act(async () => {
      dispatch(3);
    });

    // Under the defect the render-time `queue.value` read subscribed Host, so
    // writing the queue re-rendered it.
    expect(hostRenders).toBe(before);
  });

  it('CONTROL: a component that READS the signal still updates', async () => {
    const { action, begin: dispatch } = manualAction<number>();
    // Stops the test above from passing against a hook that stopped notifying
    // anyone at all.
    let seen: number[] = [];
    function Leaf({ base }: { base: number[] }) {
      const view = useOptimistic(action, base, (cur, p) => [...cur, p]);
      seen = view.value;
      return null;
    }
    render(<Leaf base={[1]} />);
    await act(async () => {
      dispatch(9);
    });
    expect(seen).toEqual([1, 9]);
  });

  it('re-renders only the leaf that reads the signal', async () => {
    let hostRenders = 0;
    let leafRenders = 0;
    let leafSaw: number[] = [];
    const { action, begin } = manualAction<number>();

    function Leaf({ items }: { items: ReadonlySignal<number[]> }) {
      leafRenders++;
      leafSaw = items.value;
      return null;
    }
    function Host() {
      hostRenders++;
      return (
        <Leaf items={useOptimistic(action, [1], (cur, p) => [...cur, p])} />
      );
    }

    render(<Host />);
    const before = { host: hostRenders, leaf: leafRenders };
    await act(async () => {
      begin(2);
    });

    expect(hostRenders).toBe(before.host);
    expect(leafRenders).toBeGreaterThan(before.leaf);
    expect(leafSaw).toEqual([1, 2]);
  });
});
