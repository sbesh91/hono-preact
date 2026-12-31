import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';

export type PresenceStatus = 'open' | 'closing' | 'closed';

export interface UsePresenceOptions {
  // Fires when the exit resolves, immediately before isPresent flips false.
  // Dialog passes close() here so native focus return runs before unmount.
  // Intentionally argument-less; if a "why did it finalize" reason is ever
  // wanted, add it as an optional arg (non-breaking for existing callers).
  onExitComplete?: () => void;
}

export interface UsePresenceResult {
  // Render the element while true (open OR animating out).
  isPresent: boolean;
  // 'open' | 'closing' | 'closed'. Map to a data-state attribute, collapsing
  // closing+closed to "closed". Mapping your own open flag is equivalent (during
  // closing the element is logically closed); the library's own components do
  // that. `status` is here for consumers who want to react to the closing phase.
  status: PresenceStatus;
  // Attach to the element carrying the exit animation, OR an ancestor of it
  // (reads use getAnimations({ subtree: true })) — never a sibling. Merge with
  // the component's own ref via mergeRefs.
  ref: (node: Element | null) => void;
}

// How long to wait for an exit transition/animation to START before concluding
// there is none. The animated element is often a child that flips its
// data-state a render-tick after this hook's effect runs, so an empty first
// read is not proof of "no exit". This is a "did anything start?" detector, NOT
// an animation timer, and is unrelated to exitTimeout. Erring high avoids
// silently skipping the exit on a slow commit; it only delays teardown when
// there is genuinely no exit animation.
const NO_ANIMATION_FALLBACK_MS = 250;
// Grace added to the longest running animation's end time before giving up on it.
const TIMEOUT_SLACK_MS = 100;
// How long to wait for running animations that report no usable end time.
const UNKNOWN_LENGTH_TIMEOUT_MS = 3000;
// setTimeout stores its delay in 32 bits; a longer one wraps and can fire at once.
const MAX_TIMER_MS = 2 ** 31 - 1;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

// Whether an animation belongs to the exit, so the close waits for it. Anything
// already running when the close began is decoration (a spinner, a countdown
// bar), and an infinite or paused one never finishes. A null startTime means it
// has not started yet; a non-number one follows scrolling, not time.
function isExit(animation: Animation, closedAt: CSSNumberish | null): boolean {
  if (animation.effect?.getComputedTiming().iterations === Infinity)
    return false;
  if (animation.playState === 'paused') return false;
  const { startTime } = animation;
  if (startTime === null) return true;
  if (typeof startTime !== 'number') return false;
  return typeof closedAt !== 'number' || startTime >= closedAt;
}

// How long to wait before finalizing without the given animations: the longest
// end time a timer can hold + slack.
function exitTimeout(animations: Animation[]): number {
  let max = 0;
  for (const a of animations) {
    const end = a.effect?.getComputedTiming().endTime;
    if (typeof end !== 'number' || end + TIMEOUT_SLACK_MS > MAX_TIMER_MS)
      continue;
    if (end > max) max = end;
  }
  return max > 0 ? max + TIMEOUT_SLACK_MS : UNKNOWN_LENGTH_TIMEOUT_MS;
}

export function usePresence(
  present: boolean,
  options: UsePresenceOptions = {}
): UsePresenceResult {
  const { onExitComplete } = options;

  const [status, setStatus] = useState<PresenceStatus>(
    present ? 'open' : 'closed'
  );

  const nodeRef = useRef<Element | null>(null);
  const prevPresent = useRef(present);
  const genRef = useRef(0);
  // Animation clock reading when the close began.
  const closedAtRef = useRef<CSSNumberish | null>(null);

  // Keep the latest callback without re-running the exit effect.
  const onExitCompleteRef = useRef(onExitComplete);
  onExitCompleteRef.current = onExitComplete;

  const ref = useCallback((node: Element | null) => {
    nodeRef.current = node;
  }, []);

  // React to present transitions. On first mount prevPresent === present, so
  // this never produces a 'closing' on the initial render (no exit on mount/SSR).
  useLayoutEffect(() => {
    if (present === prevPresent.current) return;
    prevPresent.current = present;
    genRef.current++;
    // happy-dom and other DOM stand-ins have no timeline.
    closedAtRef.current = document.timeline?.currentTime ?? null;
    setStatus(present ? 'open' : 'closing');
  }, [present]);

  // Drive the exit once we enter 'closing'.
  //
  // The animated element is often a CHILD of the ref'd node, and its data-state
  // flips a render-tick after this effect runs (it is consumer/context-driven),
  // so an empty getAnimations() on the first read does NOT mean "no exit". We
  // read once after a forced reflow (covers the native-dialog case, where the
  // animated element IS the ref'd element); if nothing is running we keep
  // transitionrun/animationstart listeners attached and collect each animation
  // as it starts (they bubble up from the child), so staggered or
  // different-duration exits are all awaited. We finalize when every tracked
  // animation has settled, fall back to finalizing if none ever starts, and give
  // up on a stuck one after exitTimeout.
  //
  // Locals: track() collects newly-started exit animations; onSettled finalizes
  // once all tracked ones end; finalize is the single-fire, generation-guarded
  // teardown and is also the effect's cleanup, so reopen/unmount aborts cleanly.
  useLayoutEffect(() => {
    if (status !== 'closing') return;
    const node = nodeRef.current;
    const myGen = genRef.current;

    // Commit the close, unless a reopen advanced the generation in the meantime.
    const commit = () => {
      if (genRef.current !== myGen) return;
      onExitCompleteRef.current?.();
      setStatus('closed');
    };

    if (
      !node ||
      typeof node.getAnimations !== 'function' ||
      prefersReducedMotion()
    ) {
      commit();
      return;
    }

    let finalized = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
    let capTimer: ReturnType<typeof setTimeout> | undefined;
    const tracked = new Set<Animation>();
    let pending = 0;

    const stop = () => {
      if (fallbackTimer !== undefined) clearTimeout(fallbackTimer);
      if (capTimer !== undefined) clearTimeout(capTimer);
      node.removeEventListener('transitionrun', onStart);
      node.removeEventListener('animationstart', onStart);
    };

    const finalize = () => {
      if (finalized) return;
      finalized = true;
      stop();
      commit();
    };

    const onSettled = () => {
      pending--;
      if (pending === 0) finalize();
    };

    const track = () => {
      const active = node
        .getAnimations({ subtree: true })
        .filter((a) => isExit(a, closedAtRef.current));
      for (const a of active) {
        if (tracked.has(a)) continue;
        tracked.add(a);
        pending++;
        a.finished.then(onSettled, onSettled);
      }
      if (tracked.size > 0) {
        // An exit animation is running: drop the no-animation fallback and
        // (re)arm the timeout to cover the longest tracked animation.
        if (fallbackTimer !== undefined) {
          clearTimeout(fallbackTimer);
          fallbackTimer = undefined;
        }
        if (capTimer !== undefined) clearTimeout(capTimer);
        capTimer = setTimeout(finalize, exitTimeout([...tracked]));
      }
    };

    function onStart() {
      track();
    }

    // Forced reflow so just-applied closed-state styles register, then read.
    // getBoundingClientRect (Element) avoids a cast; never rAF (paused in
    // background tabs, which would hang the close).
    node.getBoundingClientRect();
    track();
    if (pending === 0) {
      node.addEventListener('transitionrun', onStart);
      node.addEventListener('animationstart', onStart);
      fallbackTimer = setTimeout(finalize, NO_ANIMATION_FALLBACK_MS);
    }

    return finalize;
  }, [status]);

  // isPresent stays true until status is 'closed' (not merely while 'closing'):
  // the 'closing' status is set in the layout effect above, which runs AFTER the
  // close render commits, so on that first present===false render status is
  // still 'open'. Keying off 'closing' would drop isPresent false for that one
  // committed render, unmounting / display:none-ing the element and cancelling
  // its exit before it starts. Staying present until 'closed' keeps the element
  // rendered continuously so the exit animation plays.
  return {
    isPresent: present || status !== 'closed',
    status,
    ref,
  };
}
