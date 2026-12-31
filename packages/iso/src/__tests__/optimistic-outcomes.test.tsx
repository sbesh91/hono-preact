// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import { render, act } from '@testing-library/preact';
import { useOptimistic } from '../optimistic.js';
import { manualAction, type ManualSubmission } from './submission-harness.js';

// Stable base references (the hook documents `base` must be stable).
const BASE_1: string[] = ['server'];
const BASE_2: string[] = ['server', 'saved-x'];

let h = manualAction<string>();
beforeEach(() => {
  h = manualAction<string>();
});

function Probe({ base }: { base: string[] }) {
  const value = useOptimistic(h.action, base, (acc, p) => [...acc, p]);
  return <span>{value.value.join('|')}</span>;
}

describe('useOptimistic outcomes in quick succession', () => {
  it('keeps a submission that starts right after a revert', async () => {
    const { container } = render(<Probe base={BASE_1} />);
    let hx!: ManualSubmission;
    act(() => {
      hx = h.begin('x');
    });
    act(() => hx.revert());
    act(() => {
      h.begin('y');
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

    // Server data arrives carrying BOTH mutations; `base`-change eviction drops
    // `ready` entries, so nothing optimistic should be folded on top.
    rerender(<Probe base={BASE_2} />);
    await act(async () => {});

    expect(container.textContent).toBe('server|saved-x');
  });
});
