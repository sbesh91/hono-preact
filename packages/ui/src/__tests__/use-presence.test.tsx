// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act, cleanup } from '@testing-library/preact';
import { usePresence } from '../use-presence.js';
import {
  makeAnimation,
  installGetAnimations,
  installTimeline,
  installReducedMotion,
} from './presence-helpers.js';

afterEach(cleanup);

function Harness({
  present,
  onExitComplete,
}: {
  present: boolean;
  onExitComplete?: () => void;
}) {
  const p = usePresence(present, { onExitComplete });
  return (
    <div>
      <span data-testid="status">{p.status}</span>
      {p.isPresent ? (
        <div
          ref={p.ref}
          data-testid="box"
          data-state={p.status === 'open' ? 'open' : 'closed'}
        />
      ) : null}
    </div>
  );
}

describe('usePresence', () => {
  it('renders open immediately when present is true', () => {
    const { getByTestId } = render(<Harness present />);
    expect(getByTestId('status').textContent).toBe('open');
    expect(getByTestId('box').getAttribute('data-state')).toBe('open');
  });

  it('renders nothing when present is false on first mount (no exit on mount)', () => {
    const { getByTestId, queryByTestId } = render(<Harness present={false} />);
    expect(getByTestId('status').textContent).toBe('closed');
    expect(queryByTestId('box')).toBeNull();
  });

  it('holds in closing then finalizes via the fallback when no animation starts', async () => {
    vi.useFakeTimers();
    const restore = installGetAnimations([]);
    const { rerender, getByTestId, queryByTestId } = render(
      <Harness present />
    );
    rerender(<Harness present={false} />);
    // No animation is running on the first read, so the element is NOT removed
    // synchronously — it waits for one to start (it may be a child whose
    // data-state flips a tick later).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getByTestId('status').textContent).toBe('closing');
    expect(queryByTestId('box')).not.toBeNull();
    // Still held just under the fallback window.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(queryByTestId('box')).not.toBeNull();
    // Past the no-animation fallback (~250ms), it finalizes.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
    vi.useRealTimers();
  });

  it('waits for a late-starting transition (empty read, then transitionrun)', async () => {
    const anim = makeAnimation();
    const restore = installGetAnimations([]); // nothing running yet
    const { rerender, getByTestId, queryByTestId } = render(
      <Harness present />
    );
    await act(async () => rerender(<Harness present={false} />));
    // Held in closing, awaiting a transition.
    expect(getByTestId('status').textContent).toBe('closing');
    expect(queryByTestId('box')).not.toBeNull();
    // The child's transition starts: getAnimations now reports it and a
    // transitionrun bubbles up to the ref'd element.
    installGetAnimations([anim]);
    await act(async () => {
      getByTestId('box').dispatchEvent(
        new Event('transitionrun', { bubbles: true })
      );
    });
    expect(queryByTestId('box')).not.toBeNull(); // now awaiting the real animation
    await act(async () => {
      anim.resolve();
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
  });

  it('tracks a second exit animation that starts after the first (rescue path)', async () => {
    const a1 = makeAnimation({ endTime: 100 });
    const a2 = makeAnimation({ endTime: 300 });
    const restore = installGetAnimations([]); // empty first read -> rescue path
    const { rerender, getByTestId, queryByTestId } = render(
      <Harness present />
    );
    await act(async () => rerender(<Harness present={false} />));
    // First (short) transition starts.
    installGetAnimations([a1]);
    await act(async () => {
      getByTestId('box').dispatchEvent(
        new Event('transitionrun', { bubbles: true })
      );
    });
    // A second, longer transition starts a tick later (e.g. opacity then a
    // longer transform). The listeners stay live, so it is tracked too.
    installGetAnimations([a1, a2]);
    await act(async () => {
      getByTestId('box').dispatchEvent(
        new Event('transitionrun', { bubbles: true })
      );
    });
    // Resolving only the first must NOT finalize — the longer one is still going.
    await act(async () => {
      a1.resolve();
    });
    expect(queryByTestId('box')).not.toBeNull();
    // Resolving the longer one finalizes.
    await act(async () => {
      a2.resolve();
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
  });

  it('stays present in closing while an animation runs, then unmounts', async () => {
    const anim = makeAnimation();
    const restore = installGetAnimations([anim]);
    const { rerender, getByTestId, queryByTestId } = render(
      <Harness present />
    );
    await act(async () => rerender(<Harness present={false} />));
    expect(getByTestId('status').textContent).toBe('closing');
    expect(getByTestId('box').getAttribute('data-state')).toBe('closed');
    await act(async () => {
      anim.resolve();
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
  });

  it('fires onExitComplete before unmounting', async () => {
    const anim = makeAnimation();
    const restore = installGetAnimations([anim]);
    const seenWhileMounted: boolean[] = [];
    const onExitComplete = vi.fn(() => {
      seenWhileMounted.push(
        document.querySelector('[data-testid="box"]') != null
      );
    });
    const { rerender } = render(
      <Harness present onExitComplete={onExitComplete} />
    );
    await act(async () =>
      rerender(<Harness present={false} onExitComplete={onExitComplete} />)
    );
    await act(async () => {
      anim.resolve();
    });
    expect(onExitComplete).toHaveBeenCalledTimes(1);
    expect(seenWhileMounted).toEqual([true]);
    restore();
  });

  it('cancels the exit and stays open when reopened mid-exit', async () => {
    const anim = makeAnimation();
    const restore = installGetAnimations([anim]);
    const { rerender, getByTestId } = render(<Harness present />);
    await act(async () => rerender(<Harness present={false} />));
    expect(getByTestId('status').textContent).toBe('closing');
    await act(async () => rerender(<Harness present />));
    expect(getByTestId('status').textContent).toBe('open');
    await act(async () => {
      anim.resolve();
    });
    expect(getByTestId('box').getAttribute('data-state')).toBe('open');
    restore();
  });

  it('finalizes synchronously under prefers-reduced-motion', async () => {
    const anim = makeAnimation();
    const restoreAnim = installGetAnimations([anim]);
    const restoreRM = installReducedMotion(true);
    const { rerender, queryByTestId } = render(<Harness present />);
    await act(async () => rerender(<Harness present={false} />));
    expect(queryByTestId('box')).toBeNull();
    restoreRM();
    restoreAnim();
  });

  it('ignores infinite-iteration animations (treated as no exit; finalizes via fallback)', async () => {
    vi.useFakeTimers();
    const anim = makeAnimation({ iterations: Infinity });
    const restore = installGetAnimations([anim]);
    const { rerender, queryByTestId } = render(<Harness present />);
    rerender(<Harness present={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
    vi.useRealTimers();
  });

  it('finalizes via the timeout when an animation never resolves', async () => {
    vi.useFakeTimers();
    const anim = makeAnimation({ endTime: 200 });
    const restore = installGetAnimations([anim]);
    const { rerender, queryByTestId } = render(<Harness present />);
    rerender(<Harness present={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
    vi.useRealTimers();
  });

  it('lets a long exit run for its full length, then finalizes if it is stuck', async () => {
    vi.useFakeTimers();
    const restore = installGetAnimations([makeAnimation({ endTime: 5000 })]);
    const { rerender, queryByTestId } = render(<Harness present />);
    rerender(<Harness present={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4900);
    });
    expect(queryByTestId('box')).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
    vi.useRealTimers();
  });

  it('waits 3 seconds for an animation with no finite end time', async () => {
    vi.useFakeTimers();
    const restore = installGetAnimations([
      makeAnimation({ endTime: Infinity }),
    ]);
    const { rerender, queryByTestId } = render(<Harness present />);
    rerender(<Harness present={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2900);
    });
    expect(queryByTestId('box')).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
    vi.useRealTimers();
  });

  it('gives an end time too long for a timer the same 3 seconds', async () => {
    vi.useFakeTimers();
    const restore = installGetAnimations([makeAnimation({ endTime: 3e9 })]);
    const { rerender, queryByTestId } = render(<Harness present />);
    rerender(<Harness present={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2900);
    });
    expect(queryByTestId('box')).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
    vi.useRealTimers();
  });

  it.each([
    ['already running at the close', { startTime: 500 }],
    ['paused', { playState: 'paused' as const }],
  ])('does not wait for an animation that is %s', async (_, opts) => {
    const restoreTimeline = installTimeline(1000);
    const decoration = makeAnimation({ endTime: 60_000, ...opts });
    const exit = makeAnimation({ startTime: 1000 });
    const restore = installGetAnimations([decoration, exit]);
    const { rerender, queryByTestId } = render(<Harness present />);
    await act(async () => rerender(<Harness present={false} />));
    expect(queryByTestId('box')).not.toBeNull();
    await act(async () => {
      exit.resolve();
    });
    expect(queryByTestId('box')).toBeNull();
    restore();
    restoreTimeline();
  });

  it('does not finalize twice when the timeout fires then a late animation settles', async () => {
    vi.useFakeTimers();
    const a1 = makeAnimation({ endTime: 100 });
    const a2 = makeAnimation({ endTime: 100 });
    const restore = installGetAnimations([a1, a2]);
    const onExitComplete = vi.fn();
    const Wrapper = ({ present }: { present: boolean }) => {
      const p = usePresence(present, { onExitComplete });
      return p.isPresent ? <div ref={p.ref} data-testid="box" /> : null;
    };
    const { rerender, queryByTestId } = render(<Wrapper present />);
    rerender(<Wrapper present={false} />);
    await act(async () => {
      a1.resolve();
      await vi.advanceTimersByTimeAsync(500); // timeout fires -> finalize once
    });
    expect(queryByTestId('box')).toBeNull();
    await act(async () => {
      a2.resolve(); // late settle must NOT finalize again
    });
    expect(onExitComplete).toHaveBeenCalledTimes(1);
    restore();
    vi.useRealTimers();
  });

  it('never drops isPresent to false on the close render (no unmount/display flash)', async () => {
    const anim = makeAnimation();
    const restore = installGetAnimations([anim]);
    const seen: boolean[] = [];
    function Rec({ present }: { present: boolean }) {
      const p = usePresence(present);
      seen.push(p.isPresent);
      return p.isPresent ? <div ref={p.ref} data-testid="box" /> : null;
    }
    const { rerender } = render(<Rec present />);
    seen.length = 0; // ignore the initial open renders
    // Closing: isPresent must stay true across every render until finalize, or
    // the element unmounts/hides for a frame and the exit animation is cancelled.
    await act(async () => rerender(<Rec present={false} />));
    expect(seen.every((v) => v === true)).toBe(true);
    // Only after the animation resolves does isPresent flip false.
    await act(async () => {
      anim.resolve();
    });
    expect(seen[seen.length - 1]).toBe(false);
    restore();
  });
});
