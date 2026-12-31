import { resolveCurrentValue } from '../loader-state.js';
import {
  abandonReload,
  nextAbortSignal,
  settleSession,
  type LoaderSession,
} from './loader-session.js';
import type { LoaderPhaseOps } from './loader-readers.js';

/**
 * Everything a reload needs, none of it a hook. `ops` is the same write surface
 * the reader factories use (`loader-readers.ts`), which is what lets the reload
 * state machine and the readers stay in agreement about how the phase moves:
 * there is one way to write the phase and both go through it.
 */
export type ReloadDeps<T> = {
  session: LoaderSession<T>;
  ops: LoaderPhaseOps<T>;
};

/**
 * Run a reload NOW, unconditionally. The queue guard lives in `requestReload`;
 * by the time this runs the decision to reload has been made.
 *
 * Both terminal branches funnel through the session drains: `settleSession` on
 * success (which runs a reload queued while this one was in flight) and
 * `abandonReload` on failure (which drops it). Those two helpers are the only
 * place the in-flight/queue bookkeeping is touched, so the success and failure
 * paths cannot drift apart.
 */
export function runReload<T>(deps: ReloadDeps<T>): void {
  const { session, ops } = deps;

  // A reload supersedes the SSR-baked deny: drop the seed so the view projects
  // from the real phase (loading -> success/coldError) as the refetch runs.
  session.bakedDeny = null;

  // Enter `revalidating` retaining the prior value (stale-while-revalidate);
  // with NO settled value fall back to a cold `loading`. Presence is
  // STRUCTURAL: the phase carries a value, OR a preload/cache value was adopted
  // on `session.sync` (a preload/cache-hydrated loader keeps its phase at
  // `loading` while its value lives on `sync`). NOT `prior !== undefined`, so a
  // reload over a settled-`undefined` value still revalidates (review #2/#3).
  ops.setPhase((p) => {
    const current = resolveCurrentValue(p, session.sync);
    return current.present
      ? { tag: 'revalidating', value: current.value }
      : { tag: 'loading' };
  });

  ops.setStatus('connecting');
  ops.open(nextAbortSignal(session)).then(
    () => settleSession(session),
    (err: unknown) => {
      ops.setError(err);
      abandonReload(session);
    }
  );
}

/**
 * The public reload entry: run now, or mark one queued if a reload/fetch is
 * already in flight. At most one reload is ever queued; `settleSession` drains
 * it when the in-flight one finishes. `session.runReload` is the bound
 * `() => runReload(deps)` the hook installs each render, so the queued drain and
 * a streaming re-entry both reach a reload through the session, never through a
 * captured closure.
 */
export function requestReload<T>(session: LoaderSession<T>): void {
  if (session.inFlight) {
    session.queuedReload = true;
    return;
  }
  session.runReload();
}
