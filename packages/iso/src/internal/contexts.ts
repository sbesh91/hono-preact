import type { Context } from 'hono';
import { createContext } from 'preact';
import type { ReadonlySignal } from '@preact/signals';
import type { LoaderState, StreamState } from '../loader-state.js';
import type { CollectView } from './loader-signal.js';

export const HonoRequestContext = createContext<{ context?: Context }>({});

/**
 * The server render's dev flag, provided by `renderPage` from the value the
 * generated server entry passes (`import.meta.env.DEV`, which Vite resolves in
 * the app's own entry). Server-rendered framework components read this instead
 * of `import.meta.env`, because a Node server loads this package externalized,
 * where Vite never injects `import.meta.env`. `undefined` when the caller
 * passes no `dev` option or renders outside `renderPage`.
 */
export const DevModeContext = createContext<boolean | undefined>(undefined);

export const LoaderIdContext = createContext<string | null>(null);

/**
 * The PROJECTED public union a loader hands its descendants, computed once in
 * `loader.tsx` (and on the server in `DataReader`). A non-live loader carries a
 * `LoaderState`; a live loader carries a `StreamState`; `null` is the cold-error
 * routing signal, which `loader.tsx` handles by rendering the `errorFallback`
 * instead of the children.
 */
export type LoaderData = LoaderState<unknown> | StreamState<unknown> | null;

/**
 * The single channel every loader consumer reads. It carries `LoaderData` as a
 * SIGNAL, not a snapshot: `ViewRenderer` reads `.value` directly and `useData()`
 * reads a derived projection of it, so a consumer re-renders on the loader's own
 * state change rather than on a context re-provision. Nothing re-projects the
 * union (that dropped the discriminant, review #1/#6/#7); the discriminant on
 * context is authoritative.
 *
 * Always provided through `LoaderDataProvider`, which owns the invariant this
 * type cannot express: the signal's IDENTITY is stable for the provider's
 * lifetime, because `useData()` memoizes its derived signal on first render.
 */
export const LoaderDataContext =
  createContext<ReadonlySignal<LoaderData> | null>(null);

export const ActiveLoaderIdContext = createContext<symbol | null>(null);

export const LoaderErrorContext = createContext<Error | null>(null);

/**
 * A value host's stream, for `useData(initial, reduce)` to fold: the retained
 * chunk log plus status/error, as reactive signals. Every value host provides
 * it, because only the response says whether the loader streams. `null` with no
 * such host above, which is how `useData` detects a missing one and throws.
 */
export type LoaderStreamValue = {
  signals: CollectView;
  /** The loader whose stream this is. */
  loaderId: symbol;
  /** The enclosing host, for a read of an outer loader's stream. */
  parent: LoaderStreamValue | null;
};
export const LoaderStreamContext = createContext<LoaderStreamValue | null>(
  null
);
