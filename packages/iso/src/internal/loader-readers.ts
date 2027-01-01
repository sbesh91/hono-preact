import type { RouteLocation } from './router.js';
import type { InternalLoaderRef } from '../define-loader.js';
import { TimeoutError } from '../action.js';
import { isBrowser } from '../is-browser.js';
import {
  getPreloadedData,
  getPreloadedDeny,
  getPreloadedReads,
  hasStreamAnchor,
} from './preload.js';
import wrapPromise from './wrap-promise.js';
import type { LoaderPhase, StreamStatus, SyncValue } from '../loader-state.js';
import {
  abandonReload,
  nextAbortSignal,
  settleSession,
  type LoaderSession,
} from './loader-session.js';
import type { LoaderMode } from './loader-mode.js';
import type { STREAM } from './stream-result.js';
import type { SearchReads } from './search-reads.js';
import { findPreResolvedLoader, type SettledLoader } from './pre-resolved.js';

/**
 * The write surface onto a loader's rendering state. Everything that can move
 * a loader's phase goes through here, which is what lets the reader factories
 * below be built and tested without a renderer: pass plain functions and
 * assert on what they were called with.
 *
 * This is also the seam a future reactivity change would swap. Today these are
 * `useState` setters; nothing in this file knows or cares.
 */
export type LoaderPhaseOps<T> = {
  setPhase(
    next: LoaderPhase<T> | ((prev: LoaderPhase<T>) => LoaderPhase<T>)
  ): void;
  setStatus(next: StreamStatus): void;
  /**
   * Normalize a thrown value into the error phase. Presence is STRUCTURAL: an
   * error over a settled value becomes `staleError` (keeping the value
   * visible), otherwise a cold `error` that routes to the boundary.
   */
  setError(err: unknown): void;
  /**
   * Request the loader and apply what comes back: one settled value, or a
   * stream's values as they arrive. Settles with the first value.
   */
  open(signal: AbortSignal): Promise<T | typeof STREAM>;
};

export type BuildReaderArgs<T> = {
  session: LoaderSession<T>;
  ops: LoaderPhaseOps<T>;
  loaderRef: InternalLoaderRef<T, boolean>;
  location: RouteLocation;
  /** The `useId()` anchoring this loader's SSR envelope. */
  id: string;
  mode: LoaderMode;
};

/**
 * Which reader this loader instance needs.
 *
 * The precedence rule lives in `selectReaderMode` below and nowhere else; this
 * union is what it returns, and `buildLoaderReader` only dispatches on it.
 */
export type ReaderMode<T> =
  | { kind: 'bakedDeny'; message: string; timeoutMs?: number }
  | { kind: 'streamAnchor' }
  | {
      kind: 'preResolved';
      settled: SettledLoader<T>;
      reads: SearchReads;
    }
  | { kind: 'preload'; preloaded: Extract<SyncValue<T>, { present: true }> }
  | { kind: 'cache'; value: T; reads: SearchReads }
  | { kind: 'cold' };

/**
 * The precedence rule this module exists to own, as one readable sequence:
 *
 *   baked deny > stream anchor > pre-resolved > SSR preload > browser cache >
 *   cold fetch
 *
 * PURE: it reads the session, the SSR envelope and the cache, and returns which
 * reader is called for. Nothing is adopted or subscribed here (the factories own
 * their side effects), so the ordering can be tested on its own -- which is how
 * the preload-over-cache edge finally got a test.
 *
 * Two of the rules are worth stating rather than inferring from the order:
 *
 * - **A fold host skips the cache and the preload**: it renders what its own
 *   subscription delivers, and both of those hold a single settled value.
 * - **The browser cache is read on every reader build**, not only the first: it
 *   carries the location it was requested for, so it cannot go stale the way
 *   the SSR handoff below can, and a hit revalidates in the background.
 * - **The SSR handoff is first-render only.** On a later client navigation the
 *   same `<section>` is still mounted carrying whatever the client `<Envelope>`
 *   re-wrote last render; re-reading it would adopt stale server state and skip
 *   the fetch. `session.reader === null` is that gate.
 */
export function selectReaderMode<T>(
  args: Pick<
    BuildReaderArgs<T>,
    'session' | 'loaderRef' | 'location' | 'id' | 'mode'
  >
): ReaderMode<T> {
  const { session, loaderRef, location, id, mode } = args;
  const isFirstRender = session.reader === null;

  const bakedDeny =
    isFirstRender && isBrowser()
      ? getPreloadedDeny(id)
      : ({ present: false } as const);
  if (bakedDeny.present) {
    const { message, timeoutMs } = bakedDeny;
    return { kind: 'bakedDeny', message, timeoutMs };
  }

  if (isFirstRender && isBrowser() && hasStreamAnchor(id)) {
    return { kind: 'streamAnchor' };
  }

  // Server only: the request settled this loader before the render started.
  if (
    !isBrowser() &&
    (typeof import.meta.env === 'undefined' || import.meta.env.SSR)
  ) {
    const found = findPreResolvedLoader(loaderRef, location);
    if (found) {
      return {
        kind: 'preResolved',
        settled: found.settled,
        reads: found.reads,
      };
    }
  }

  if (mode.kind === 'fold') return { kind: 'cold' };

  const preloaded: SyncValue<T> = isFirstRender
    ? getPreloadedData<T>(id)
    : { present: false };
  if (preloaded.present) return { kind: 'preload', preloaded };

  const hit = loaderRef.cache.find(location);
  if (hit) return { kind: 'cache', value: hit.value, reads: hit.reads };

  return { kind: 'cold' };
}

/**
 * What every reader factory needs: the build args plus the two helpers they
 * share (the post-suspend drain and the abort-signal minter), resolved once by
 * `buildLoaderReader` so no factory re-derives them.
 */
type ReaderCtx<T> = BuildReaderArgs<T> & {
  settle: () => void;
  newAbortSignal: () => AbortSignal;
};

/**
 * A denied SSR render: record the deny so the view projects a coldError from it,
 * and hand back a stub. The client never reads it; `reload()` rebuilds a real
 * reader for any mode.
 */
function buildDenyReader<T>(
  ctx: ReaderCtx<T>,
  { message, timeoutMs }: { message: string; timeoutMs?: number }
): { read: () => T } {
  ctx.session.denyConsumed = true;
  ctx.session.bakedDeny =
    timeoutMs === undefined ? new Error(message) : new TimeoutError(timeoutMs);
  ctx.session.reads = getPreloadedReads(ctx.id);
  return { read: () => undefined as unknown as T };
}

/**
 * A loader the server settled before the render: hand the value back, or
 * rethrow the failure, on the first read. Nothing is fetched and nothing
 * suspends, so the server render bakes it in one synchronous pass.
 */
function buildPreResolvedReader<T>(settled: SettledLoader<T>): {
  read: () => T | typeof STREAM;
} {
  return {
    read: () => {
      if (settled.kind === 'error') throw settled.error;
      return settled.value;
    },
  };
}

/**
 * SSR preload hit: adopt the server-baked `data-loader` payload as the
 * synchronous value.
 */
function buildPreloadReader<T>(
  ctx: ReaderCtx<T>,
  preloaded: Extract<SyncValue<T>, { present: true }>
): { read: () => T } {
  const { session, loaderRef, location, id } = ctx;
  // Record that we consumed the SSR preload payload so the runner's effect can
  // clear the DOM attribute AFTER commit instead of mutating the DOM during
  // render. A PRESENT preload value of `null` / `undefined` is adopted exactly
  // like any other (no `!== null` refetch).
  session.preloadConsumed = true;
  session.reads = getPreloadedReads(id);
  loaderRef.cache.put(preloaded.value, location, session.reads);
  // Synchronously available (non-throwing): carry it structurally.
  session.sync = preloaded;
  return { read: () => preloaded.value };
}

/**
 * Browser cache hit: serve the cached value synchronously and mark the session
 * for a background revalidation, which the runner starts after commit. The
 * cache never expires an entry, so a hit that did not revalidate would be
 * served stale for the life of the page.
 */
function buildCacheReader<T>(
  { session }: ReaderCtx<T>,
  { value, reads }: { value: T; reads: SearchReads }
): { read: () => T } {
  session.reads = reads;
  // A fetch for the location this reader replaces must not land on this one.
  session.abort?.abort();
  abandonReload(session);
  // Synchronously available (non-throwing): carry it structurally.
  session.sync = { present: true, value };
  session.revalidateOnCommit = true;
  return { read: () => value };
}

/**
 * Request the loader. On the server the reader suspends on it; in the browser
 * nothing reads it, and `ops.open` drives the result into state.
 */
function buildColdFetchReader<T>(ctx: ReaderCtx<T>): {
  read: () => T | typeof STREAM;
} {
  const { ops, settle } = ctx;
  return wrapPromise(
    ops.open(ctx.newAbortSignal()).then(
      (value) => {
        settle();
        return value;
      },
      (err: unknown) => {
        ops.setError(err);
        settle();
        throw err;
      }
    )
  );
}

/**
 * Pick and build the reader for this loader instance: `selectReaderMode` decides
 * WHICH, a factory above decides HOW, and this is only the join between them.
 *
 * Side effects on `session` are intentional and are the reason this returns a
 * reader rather than being pure: adopting an SSR payload, marking a deny as
 * consumed and flipping in-flight all have to survive the render that built the
 * reader. They live in the factories, so the selection stays testable alone.
 */
export function buildLoaderReader<T>(args: BuildReaderArgs<T>): {
  read: () => T | typeof STREAM;
} {
  const ctx: ReaderCtx<T> = {
    ...args,
    // Shared post-suspend drain for the cold/streaming readers: clear the
    // in-flight flag and run a reload() queued while suspended.
    settle: () => settleSession(args.session),
    newAbortSignal: () => nextAbortSignal(args.session),
  };

  const selected = selectReaderMode<T>(args);
  switch (selected.kind) {
    case 'bakedDeny':
      return buildDenyReader(ctx, selected);
    case 'streamAnchor':
      ctx.session.stream = true;
      ctx.session.preloadConsumed = true;
      return buildColdFetchReader(ctx);
    case 'preResolved':
      ctx.session.reads = selected.reads;
      return buildPreResolvedReader(selected.settled);
    case 'preload':
      return buildPreloadReader(ctx, selected.preloaded);
    case 'cache':
      return buildCacheReader(ctx, selected);
    case 'cold':
      return buildColdFetchReader(ctx);
    default: {
      const unreachable: never = selected;
      return unreachable;
    }
  }
}
