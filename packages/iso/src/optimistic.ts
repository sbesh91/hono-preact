import { useLayoutEffect, useRef } from 'preact/hooks';
import { useComputed, useSignal } from '@preact/signals';
import type { ReadonlySignal } from '@preact/signals';
import { shallowEqual } from './internal/shallow-equal.js';
import { retainEquivalent } from './internal/publish.js';
import {
  getActionInternals,
  type Submission,
  type SubmissionListener,
} from './internal/action-internals.js';
import type { UseActionResult } from './action.js';

type Entry<TPayload> = Submission<TPayload> & { status: 'active' | 'ready' };

const asActive = <TPayload>(
  submission: Submission<TPayload>
): Entry<TPayload> => ({ ...submission, status: 'active' });

export type UseOptimisticOptions = {
  /**
   * When true, a change that fails or is cancelled leaves inside
   * `document.startViewTransition`. The optimistic update itself is never
   * wrapped (it must paint same-frame), and a success changes nothing on screen.
   * Falls back to a synchronous update when `document.startViewTransition` is
   * unavailable.
   */
  transition?: boolean;
};

/**
 * Run `update` in a view transition where the browser has them.
 *
 * The callback returns a promise that resolves on the next animation frame so
 * the browser snapshots Preact's POST-render DOM as "new state". Without the
 * rAF wait, the queue signal write has not yet flushed through Preact's
 * scheduled re-render of any subscribed component when `startViewTransition`
 * snapshots, and the transition captures identical before/after frames with no
 * visible animation.
 */
function runInTransition(update: () => void): void {
  if (
    typeof document === 'undefined' ||
    typeof document.startViewTransition !== 'function'
  ) {
    update();
    return;
  }
  const t = document.startViewTransition(async () => {
    update();
    await new Promise<void>((resolve) => {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => resolve());
      } else {
        // Non-DOM environment (shouldn't reach this branch given the outer
        // check, but defensive). Resolve on next microtask so Preact's
        // scheduled render runs.
        queueMicrotask(resolve);
      }
    });
  });
  // An aborted or skipped transition is a cosmetic downgrade, not an error: the
  // update already ran inside the callback. Swallow the rejections so they do
  // not surface as unhandled.
  t.finished.catch(() => {});
  t.ready.catch(() => {});
  t.updateCallbackDone.catch(() => {});
}

/**
 * Optimistic UI: `base` with `apply` folded over the submissions of `action`,
 * oldest first, as a `ReadonlySignal<TBase>`. `action` is the value `useAction`
 * returned, here or in a parent.
 *
 * A submission joins the projection when it is sent. If it fails or is
 * cancelled it leaves at once. If it succeeds it stays until `base` changes, so
 * the confirmed data replaces it without a gap.
 *
 * `base` is compared by CONTENTS, not by reference (`shallowEqual`), so the
 * expressions an author reaches for first are safe to pass inline: a fresh
 * `data?.movies ?? []`, an inline `.filter(...)`, a spread. Rebuilding the
 * container every render is inert; only a real change to the entries publishes.
 * A nested change (`[{...}]` whose inner object was rebuilt) reads as a change,
 * since the comparison is one level deep.
 *
 * PER-RENDER COST. The comparison is O(1) when `base` holds its reference and
 * O(n) in entry count when it does not (~1 ns per entry). Measured against the
 * reference comparison it replaced, at 2,000 entries with a bound consumer:
 *
 *   | `base` per render     | before   | after    |
 *   | stable reference      | 0.011 ms | 0.010 ms |
 *   | fresh, equal contents | 0.826 ms | 0.023 ms |
 *
 * The O(n) walk replaces a signal notify, a projection recompute, and a render
 * plus diff of every bound consumer, so it is the cheaper side of the trade by
 * a wide margin, and the stable-reference caller pays nothing new.
 *
 * The one case that is strictly worse: a caller that rebuilds `base` every
 * render AND never reads the returned signal. The old notify woke nobody and
 * cost O(1); this walks. It is ~2 us per render at 2,000 entries, and a hook
 * whose result is never read is degenerate, but it is not a free change.
 */
export function useOptimistic<TPayload, TResult, TDenyData, TBase>(
  action: UseActionResult<TPayload, TResult, TDenyData>,
  base: TBase,
  apply: (current: TBase, payload: TPayload) => TBase,
  options?: UseOptimisticOptions
): ReadonlySignal<TBase> {
  const submissions = getActionInternals(action.mutate);
  // A projection that mounts mid-flight starts with what is already running.
  const queue = useSignal<Entry<TPayload>[]>(
    submissions.inFlight().map(asActive)
  );
  // Holds `base` as a tracked signal, not just the plain closure capture
  // below, so the value computed (which reads `baseState.value`) re-derives
  // when `base` changes even while the queue is idle. Written only from the
  // changed branch below, never unconditionally: a signal write always
  // notifies, and @preact/signals dedupes on REFERENCE, which is the one thing
  // an inline `?? []` does not hold still.
  const baseState = useSignal<TBase>(base);
  const lastBaseRef = useRef(base);
  const transitionRef = useRef(false);
  transitionRef.current = options?.transition === true;

  // Contents, not identity. Reference equality here republished an unchanged
  // `base` on every render that rebuilt it inline, waking every consumer bound
  // to the projection, and it dropped settled `ready` entries at the same time,
  // both for a `base` that had not actually moved.
  if (!shallowEqual(lastBaseRef.current, base)) {
    baseState.value = base;
    // Only touch the queue when the filter actually drops a `ready` entry: a
    // signal write always notifies, unlike the plain ref this replaced, which
    // silently tolerated a no-op reassignment.
    //
    // `peek`, not `.value`: this runs during render, so a tracked read would
    // subscribe the CALLING component to the queue and re-render it on the next
    // submission. That is precisely the granularity a caller gives up when it
    // holds the returned signal and passes it to a leaf instead of reading it.
    // Every other non-tracking read in the data layer already uses `peek`
    // (`action-result-store`, `form-submit-store`, all of `loader-signal`).
    const current = queue.peek();
    const filtered = current.filter((e) => e.status !== 'ready');
    if (filtered.length !== current.length) {
      queue.value = filtered;
    }
    lastBaseRef.current = base;
  }

  // Holds `apply` as a tracked signal for the same reason `base` is held
  // above: the value computed is created once (`useComputed` is
  // `useMemo(..., [])`), so a plain closure capture would pin the fold to the
  // `apply` passed on the mount render, and a call site whose `apply` closes
  // over changing props (`(acc, p) => acc + p * mult`) would keep folding with
  // the stale one.
  //
  // This one CANNOT be gated the way `base` is: `apply` is a function, and an
  // inline arrow is a new identity every render with no way to tell "same logic,
  // new closure" from "closes over a prop that changed". So the write stays
  // unconditional and the dedupe moves to the computed's OUTPUT instead.
  const applyState = useSignal(apply);
  applyState.value = apply;

  // The last value this projection PUBLISHED, so an invalidation that produces
  // an equivalent result republishes the same object and `computed` dedupes it.
  //
  // Without this, an inline `apply` re-published on every render of the caller
  // whenever the queue was non-empty: the write above invalidates the computed,
  // and `reduce` over a non-empty queue builds a FRESH array, which is never
  // `===` the previous one, so every consumer bound to the projection
  // re-rendered for a fold that produced the same entries. (The caller itself
  // does not loop: the write happens during render and the computed is read in
  // the same render pass, so the version reconciles before the batch ends. It
  // is the bound leaf that pays, which is precisely the granularity the signal
  // return exists to buy.)
  //
  // One retainer for this hook instance; `useComputed` is `useMemo(..., [])`,
  // so the closure below is created once and this must outlive each recompute.
  const retain = useRef<((next: TBase) => TBase) | null>(null);
  retain.current ??= retainEquivalent<TBase>();

  const value = useComputed(() =>
    retain.current!(
      queue.value.reduce(
        (acc, e) => applyState.value(acc, e.payload),
        baseState.value
      )
    )
  );

  // Subscribed in a layout effect, so an entry the first paint missed is added
  // before the browser paints.
  useLayoutEffect(() => {
    const running = submissions.inFlight();
    if (running.length > 0 || queue.peek().length > 0) {
      queue.value = running.map(asActive);
    }
    const listener: SubmissionListener<TPayload> = {
      begin(submission) {
        queue.value = [...queue.peek(), asActive(submission)];
      },
      // Read the queue here and not before `wrapRevert`: a view transition
      // runs this a frame or more later, and by then another submission may have
      // joined or ended.
      end(id, outcome) {
        queue.value =
          outcome === 'reverted'
            ? queue.peek().filter((e) => e.id !== id)
            : queue
                .peek()
                .map((e) => (e.id === id ? { ...e, status: 'ready' } : e));
      },
      // A getter, since `transition` can change between submissions.
      get wrapRevert() {
        return transitionRef.current ? runInTransition : undefined;
      },
    };
    return submissions.subscribe(listener);
  }, [submissions]);

  return value;
}
