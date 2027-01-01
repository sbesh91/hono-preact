import type { RouteLocation } from './router.js';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';
import type { InternalLoaderRef } from '../define-loader.js';
import { deletePreloadedData, deletePreloadedDeny } from './preload.js';
import { createLoaderSession, type LoaderSession } from './loader-session.js';
import { buildLoaderReader, type LoaderPhaseOps } from './loader-readers.js';
import { runReload, requestReload } from './loader-reload.js';
import { runLoader } from './loader-runner.js';
import { sameForReads, type SearchReads } from './search-reads.js';
import { STREAM } from './stream-result.js';
import type { LoaderMode } from './loader-mode.js';
import type {
  LoaderPhase,
  LoaderView,
  StreamState,
  StreamStatus,
  SyncValue,
} from '../loader-state.js';
import {
  hasPhaseValue,
  phaseError,
  resolveCurrentValue,
  toLoaderView,
  toStreamState,
} from '../loader-state.js';
import { toError } from './to-error.js';
import {
  appendCollectChunk,
  closeCollectSignals,
  createCollectSignals,
  beginCollectResubscribe,
  resetCollectRun,
  setCollectError,
  createAccumulatorGuard,
  type CollectSignals,
  type CollectView,
} from './loader-signal.js';

/**
 * The runner's renderable view: the single-value `LoaderView` (a `LoaderState`
 * or a cold-error signal) OR a streaming `StreamState` wrapped in `render`.
 * `loader.tsx` routes it; it never re-projects.
 */
export type RunnerView<T> =
  | LoaderView<T>
  | { kind: 'render'; state: StreamState<T> };

/**
 * Project the runner's state into the view `loader.tsx` routes. Pure and
 * mode-exhaustive; extracted from the hook so the three arms are readable side
 * by side and testable without a renderer.
 *
 * A value host whose loader streams renders `connecting` and leaves the rest to
 * the collect signals: its chunks and errors never enter `phase`.
 */
const STREAMING_VIEW: RunnerView<never> = {
  kind: 'render',
  state: { status: 'connecting' },
};

function projectRunnerView<T>(
  mode: LoaderMode,
  phase: LoaderPhase<T>,
  status: StreamStatus,
  sync: SyncValue<T>,
  streaming: boolean
): RunnerView<T> {
  switch (mode.kind) {
    case 'fold':
      return {
        kind: 'render',
        state: toStreamState(
          status,
          hasPhaseValue(phase) ? { present: true, value: phase.value } : sync,
          phaseError(phase)
        ),
      };
    case 'value':
      return streaming ? STREAMING_VIEW : toLoaderView(phase, sync);
    default: {
      const unreachable: never = mode;
      return unreachable;
    }
  }
}

/**
 * Hold the host's mode IDENTITY stable for the host's lifetime. A bare
 * `<Loader>` host may write a fresh `LoaderMode` literal per render, and the
 * runner's mode-keyed `useMemo`/`useCallback`s would then rebuild every render.
 * Both fold fields are fresh objects in that case, so the payload is held
 * rather than compared:
 *
 *  - `initial` is PINNED at the first render. It is the accumulator's starting
 *    value, so a later render's copy has no meaning, and pinning it is load
 *    bearing rather than cosmetic: `foldGuard` fingerprints `initial` once,
 *    while `openFold` resets `session.acc = mode.initial` on every
 *    resubscribe. If those two saw different objects the guard's
 *    `handedToReduce !== initial` test would early-return forever and a
 *    reducer corrupting `initial` would go undetected.
 *  - `reduce` is called THROUGH a ref, so a reducer closing over changing props
 *    still folds with the current one while the mode object stays put.
 */
function useStableLoaderMode(mode: LoaderMode): LoaderMode {
  const latestReduce = useRef(mode.kind === 'fold' ? mode.reduce : undefined);
  if (mode.kind === 'fold') latestReduce.current = mode.reduce;

  const stable = useRef<LoaderMode | null>(null);
  if (stable.current === null || stable.current.kind !== mode.kind) {
    stable.current =
      mode.kind === 'fold'
        ? {
            kind: 'fold',
            initial: mode.initial,
            reduce: (acc, chunk) => latestReduce.current!(acc, chunk),
          }
        : mode;
  }
  return stable.current;
}

export type LoaderRunnerState<T> = {
  /**
   * The renderable view (a single-value `LoaderState` or a streaming
   * `StreamState`), or a cold-error signal, built STRUCTURALLY from the phase by
   * the runner. `loader.tsx` only routes it: `coldError` -> errorFallback /
   * boundary; otherwise the `state` goes on `LoaderDataContext`. No scalar
   * `data` / `loading` / `settled` is re-derived downstream (no `data ===
   * undefined` heuristic anywhere).
   */
  view: RunnerView<T>;
  reload: () => void;
  /**
   * True ONLY while an explicit `reload()` / revalidation is in flight (the
   * `revalidating` phase, which retains the prior value). Kept solely for
   * `useReload()`'s `reloading` flag; the load status is otherwise on the union.
   */
  reloading: boolean;
  /**
   * The stable throwing reader (`wrapPromise`'s `{ read }`), created ONCE per
   * mount and only rebuilt when location/loader identity changes. SERVER ONLY:
   * `LoaderHost` hands this to a separate child that calls `reader.read()`, so
   * `renderToStringAsync` suspends on the in-flight loader and bakes the
   * resolved value into the SSR HTML. The CLIENT never reads it (it renders the
   * `view` from state); it is the SSR suspension carrier, and because the runner
   * (the hook owner) renders only once before the child throws, the reader
   * survives render-to-string's child-subtree replay.
   */
  reader: { read: () => T | typeof STREAM };
  /**
   * A value host's retained chunk log plus status/error, for `loader.tsx` to put
   * on `LoaderStreamContext`. `undefined` for a fold host.
   */
  collect?: CollectView;
  /** What the settled value was computed from, for the SSR payload. */
  reads: () => SearchReads;
};

export function useLoaderRunner<T>(
  loaderRef: InternalLoaderRef<T, boolean>,
  location: RouteLocation,
  id: string,
  /**
   * How this host consumes the loader (`value` / `fold`): see `loader-mode.ts`.
   */
  hostMode: LoaderMode
): LoaderRunnerState<T> {
  const mode = useStableLoaderMode(hostMode);
  // Single-value lifecycle as one ADT (replaces the `overrideData` sentinel +
  // separate `reloading`/`loadError` states). The public `view` is built
  // STRUCTURALLY from this phase below (value-presence = the variant tag).
  const [phase, setPhase] = useState<LoaderPhase<T>>({ tag: 'loading' });
  const [status, setStatus] = useState<StreamStatus>('connecting');
  // Only re-renders the host when a response turns out to stream; the fact
  // itself is `session.stream`.
  const [, setStreaming] = useState(false);
  // All non-rendering bookkeeping for this loader instance lives in one named
  // value rather than ten sibling refs. See `loader-session.ts` for why.
  const sessionRef = useRef<LoaderSession<T> | null>(null);
  if (sessionRef.current === null) {
    const created = createLoaderSession<T>();
    if (mode.kind === 'fold') created.acc = mode.initial;
    sessionRef.current = created;
  }
  const session = sessionRef.current;

  // Where a value host puts a stream's chunks. Writing these does NOT re-render
  // this host, which is the point: each `useData(initial, reduce)` reads them
  // through `LoaderStreamContext` and re-renders on its own.
  const collectRef = useRef<CollectSignals | null>(null);
  if (mode.kind === 'value' && collectRef.current === null) {
    collectRef.current = createCollectSignals();
  }

  const locationRef = useRef(location);
  locationRef.current = location;

  useEffect(
    () => () => {
      if (session.abort) session.abort.abort();
    },
    [session]
  );

  // Cleanup of the SSR preload attribute is deferred to after commit so
  // we never mutate the DOM during the render pass (Preact reconciliation
  // doesn't formally support that, and re-renders could observe a phantom
  // half-cleared element). The render path sets `session.preloadConsumed` when
  // it reads the payload; this effect clears the attribute exactly once,
  // on the first commit that consumed it.
  useEffect(() => {
    if (session.preloadConsumed && !session.preloadCleared) {
      session.preloadCleared = true;
      deletePreloadedData(id);
    }
  });

  // SSR-baked deny seed: set on the first client render when a `data-loader-deny`
  // marker is present. While set, the view projects a coldError from it and NO
  // fetch runs. A reload() clears it so a real fetch takes over.
  useEffect(() => {
    if (session.denyConsumed && !session.denyCleared) {
      session.denyCleared = true;
      deletePreloadedDeny(id);
    }
  });

  // Normalize an unknown thrown value and push it into the error phase. Value
  // presence is STRUCTURAL: if the current phase already carries a settled value,
  // or a preload/cache value was adopted on `session.sync`, the error is a
  // `staleError` (keeps that value visible, stale-while-error); otherwise it is a
  // cold `error` (no value, routes to the boundary). No `?? session.sync.value`
  // value-presence test.
  //
  // A STREAMING failure is data, not an exception: it belongs on the consumer's
  // `status`, never on an error boundary, whether it rejected before the first
  // chunk or after ten minutes of healthy streaming. A value host's chunks are
  // NOT in `phase`, so the structural test below cannot see them; the collect
  // signals carry the error there.
  const setError = (err: unknown) => {
    const error = toError(err);
    const collect = collectRef.current;
    // With a stream on record, or a reader of one mounted, the failure is that
    // stream's. Otherwise nothing says this loader streams, and it is cold.
    if (collect && (session.stream || collect.hasReader)) {
      setCollectError(collect, error);
      return;
    }
    setPhase((p) => {
      const current = resolveCurrentValue(p, session.sync);
      return current.present
        ? { tag: 'staleError', error, value: current.value }
        : { tag: 'error', error };
    });
    if (mode.kind === 'fold') setStatus('error');
  };

  // One guard per fold host, fingerprinting `initial` BEFORE any chunk folds.
  // Must not be built per chunk: a fingerprint taken after a mutation already
  // happened would match, and the guard would never fire. `mode` is pinned by
  // `useStableLoaderMode`, so this is built once. A non-fold host guards
  // `undefined`, a primitive, which makes `check` a no-op.
  const foldGuard = useMemo(
    () =>
      createAccumulatorGuard(
        mode.kind === 'fold' ? mode.initial : undefined,
        'accumulating'
      ),
    [mode]
  );

  const [, rerender] = useState(0);
  // The response says what its value was computed from. If the page has since
  // moved in a way that matters, drop it: the render this asks for refetches.
  const landed =
    (requested: RouteLocation, signal: AbortSignal) => (reads: SearchReads) => {
      if (signal.aborted) return;
      session.at = requested;
      session.reads = reads;
      if (!sameForReads(reads, requested, locationRef.current)) {
        session.abort?.abort();
        rerender((n) => n + 1);
      }
    };

  const applyFold = useCallback(
    (chunk: unknown) => {
      if (mode.kind !== 'fold') return;
      const handed = session.acc;
      const next = mode.reduce(session.acc, chunk);
      foldGuard.check(handed);
      session.acc = next;
      // The accumulator is `unknown` by design (erased-ref boundary), so reading
      // it as `T` here is the one sanctioned cast.
      setPhase({ tag: 'success', value: session.acc as T });
      setStatus('open');
    },
    [mode, session, foldGuard]
  );

  const openFold = useCallback(
    async (signal: AbortSignal) => {
      if (mode.kind === 'fold') session.acc = mode.initial;
      const requested = locationRef.current;
      const first = await runLoader<T>(loaderRef, requested, signal, {
        onReads: landed(requested, signal),
        onStream: () => {},
        onChunk: applyFold,
        onError: (err) => setError(err),
        onEnd: () => setStatus('closed'),
      });
      if (first !== STREAM) applyFold(first);
      return first;
    },
    [mode, session, applyFold, loaderRef]
  );

  // The response, not the loader's definition, says whether this is a stream:
  // the browser's copy of a loader is a stub with no function to inspect.
  const openValue = useCallback(
    async (signal: AbortSignal) => {
      const collect = collectRef.current!;
      // Retains the previous connection's chunks until the new one delivers, so
      // a reconnect that fails does not take them with it.
      if (session.stream || collect.run.peek().status === 'error') {
        beginCollectResubscribe(collect);
      }
      let streams = false;
      const requested = locationRef.current;
      const first = await runLoader<T>(loaderRef, requested, signal, {
        onReads: landed(requested, signal),
        onStream: () => {
          streams = true;
          session.stream = true;
          setStreaming(true);
        },
        onChunk: (chunk) => appendCollectChunk(collect, chunk),
        onError: (err) => setCollectError(collect, err),
        onEnd: () => closeCollectSignals(collect),
      });
      if (streams) {
        appendCollectChunk(collect, first);
      } else if (first !== STREAM) {
        session.stream = false;
        setStreaming(false);
        loaderRef.cache.put(first, requested, session.reads);
        setPhase({ tag: 'success', value: first });
      }
      return first;
    },
    [session, loaderRef]
  );

  // The write surface shared by the reader factories and the reload state
  // machine: one way to move the phase, and both go through it.
  const ops: LoaderPhaseOps<T> = {
    setPhase,
    setStatus,
    setError,
    open: mode.kind === 'fold' ? openFold : openValue,
  };

  // The reload state machine lives in `loader-reload.ts`. Rebind the session's
  // bound entry each render so it closes over the latest ops.
  session.runReload = () => runReload<T>({ session, ops });

  const reload = useCallback(() => requestReload(session), [session]);

  // Stable reader: only rebuilt when location or loader identity changes.
  // Without this, every re-render (e.g. from a phase setState) would call
  // wrapPromise(...) again, fire a duplicate XHR, and throw a fresh promise
  // into Suspense, unmounting the children and wiping any optimistic UI
  // state below.
  //
  // The comparison covers the search params the loader read, so for one that
  // reads `genre`, /movies?genre=action → /movies?genre=drama refetches even
  // though preact-iso doesn't remount on querystring changes.
  //
  // Seed once, to the first render's values, so neither reads as "changed" on
  // the first render.
  if (session.loaderId === null) {
    session.at = location;
    session.loaderId = loaderRef.__id;
  }

  const locationChanged = !sameForReads(session.reads, session.at, location);
  const loaderChanged = session.loaderId !== loaderRef.__id;

  if (session.reader === null || locationChanged || loaderChanged) {
    session.at = location;
    session.reads = '*';
    session.loaderId = loaderRef.__id;
    if (locationChanged || loaderChanged) {
      setPhase({ tag: 'loading' });
      // A stream's chunks live outside `phase`, so nothing else here clears
      // them, and `openValue` deliberately RETAINS them because it cannot tell a
      // navigation from a reconnect. This is the site that can.
      if (collectRef.current) resetCollectRun(collectRef.current);
      if (loaderChanged) session.stream = false;
      // A client navigation supersedes the SSR-baked deny exactly like a
      // reload does: preact-iso does not remount on a location/param change,
      // so without this the stale seed would keep overriding `finalView`
      // below forever, hiding a freshly resolved success behind the old SSR
      // deny fallback.
      session.bakedDeny = null;
    }
    // Default: no synchronous value. The non-throwing factories below set it
    // when a value is available immediately (preload/cache); a cold fetch leaves
    // it absent so the view stays `loading` until the phase settles.
    session.sync = { present: false };

    session.reader = buildLoaderReader<T>({
      session,
      ops,
      loaderRef,
      location,
      id,
      mode,
    });
  }

  // Stale-while-revalidate: a cache hit rendered its value synchronously above;
  // refetch it now that the render has committed.
  useEffect(() => {
    if (session.revalidateOnCommit) {
      session.revalidateOnCommit = false;
      requestReload(session);
    }
  });

  // Build the public view STRUCTURALLY from the phase, WITHOUT calling the
  // throwing bridge reader and WITHOUT any `data === undefined` test:
  // value-presence is the phase's variant tag / `session.sync`'s `present` flag
  // throughout. `projectRunnerView` above owns the per-mode dispatch;
  // `loader.tsx` only ROUTES the result and never re-projects it.
  // Not true for a stream under a value host, deliberately. Its chunks never
  // enter `phase`, and making this reactive would mean THIS host subscribing to
  // them (see `collectRef` above). A `useData(initial, reduce)` reader branches
  // on its own `StreamState.status`, which now reports `reconnecting` while a
  // resubscribe is in flight and re-renders only that consumer.
  const reloading = phase.tag === 'revalidating';

  const view: RunnerView<T> = projectRunnerView(
    mode,
    phase,
    status,
    session.sync,
    session.stream
  );

  // While the baked-deny seed is active, project it over whatever `view` would
  // otherwise show (the phase is still `loading`, since no fetch ran): a
  // coldError carrying `fromBakedDeny: true` so `loader.tsx` routes to
  // `errorFallback` exactly like a real cold error, and Task 8 can re-wrap it
  // in a matching Envelope.
  const finalView: RunnerView<T> =
    session.bakedDeny !== null
      ? { kind: 'coldError', error: session.bakedDeny, fromBakedDeny: true }
      : view;

  return {
    view: finalView,
    reload,
    reloading,
    // Non-null here: every branch above assigns `session.reader` before
    // this point.
    reader: session.reader,
    reads: () => session.reads,
    collect: collectRef.current ?? undefined,
  };
}
