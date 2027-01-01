import type { RouteLocation } from './router.js';
import type { LoaderRef } from '../define-loader.js';
import type { RoutesManifest } from '../define-routes.js';
import type { Outcome } from '../outcomes.js';
import type { UseEntry } from './use-entry.js';
import { getRequestStore } from '../cache.js';
import { sameForReads, type SearchReads } from './search-reads.js';
import type { STREAM } from './stream-result.js';
import {
  globalRequestSlotKey,
  readRequestSlot,
  writeRequestSlot,
} from './request-scoped-slot.js';

/**
 * What the server settled for the matched route before the render started:
 * each page-middleware chain on the matched branch, then every loader of the
 * route's server modules. The page-middleware host and the loader reader look
 * their own entry up here and render from it synchronously, so a render whose
 * data is all here never suspends.
 *
 * A lookup that finds nothing is not an error: the host or loader runs the way
 * it does without this record (suspending on its own chain or fetch).
 */

/** How a page-middleware chain settled. */
export type SettledGuard =
  | { kind: 'outcome'; outcome: Outcome | undefined }
  | { kind: 'error'; error: unknown };

/** How a loader settled. */
export type SettledLoader<T> =
  | { kind: 'value'; value: T | typeof STREAM }
  | { kind: 'error'; error: unknown };

type GuardEntry = {
  use: ReadonlyArray<UseEntry>;
  location: RouteLocation;
  settled: SettledGuard;
};

type LoaderEntry<T = unknown> = {
  // Compared by identity only, so it is held untyped: `LoaderRef` is
  // invariant in its value type, and a typed field would stop an entry for
  // one loader from sitting in a list of entries for all of them.
  loader: object;
  location: RouteLocation;
  reads: SearchReads;
  settled: SettledLoader<T>;
};

export type PreResolved = {
  /** The route manifest the request was settled against. */
  routes: RoutesManifest;
  guards: GuardEntry[];
  loaders: LoaderEntry[];
};

const KEY = globalRequestSlotKey<PreResolved>('@hono-preact/pre-resolved');

export function writePreResolved(record: PreResolved): void {
  writeRequestSlot(KEY, record);
}

/**
 * Whether this request still has its route to settle against `routes`: there
 * is a request to record it for, and nothing is recorded for that manifest.
 */
export function needsPreResolve(routes: RoutesManifest): boolean {
  return (
    getRequestStore() !== undefined && readRequestSlot(KEY)?.routes !== routes
  );
}

/**
 * The manifest this request's route was settled against, once `<Routes>` or
 * `renderPage` has settled it.
 */
export function settledRoutes(): RoutesManifest | undefined {
  return readRequestSlot(KEY)?.routes;
}

function sameEntries(
  a: ReadonlyArray<unknown>,
  b: ReadonlyArray<unknown>
): boolean {
  return a.length === b.length && a.every((entry, i) => entry === b[i]);
}

function sameParams(
  a: Record<string, unknown>,
  b: Record<string, unknown>
): boolean {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k])
  );
}

/**
 * The settled chain for a host, matched on everything the chain was run with:
 * the same middleware entries in the same order, at the same path, with the
 * same path params. A host whose chain or location differs in any of them gets
 * nothing and runs its own chain.
 */
export function findPreResolvedGuard(
  use: ReadonlyArray<UseEntry>,
  location: RouteLocation
): SettledGuard | undefined {
  return readRequestSlot(KEY)?.guards.find(
    (g) =>
      g.location.path === location.path &&
      sameEntries(g.use, use) &&
      sameParams(g.location.pathParams ?? {}, location.pathParams ?? {})
  )?.settled;
}

/**
 * The settled result for a loader at exactly this location, and what it read.
 */
export function findPreResolvedLoader<T>(
  loader: LoaderRef<T, boolean>,
  location: RouteLocation
): LoaderEntry<T> | undefined {
  // The record holds loaders of every value type. An entry for this very
  // loader holds this loader's value type, which the predicate states.
  return readRequestSlot(KEY)?.loaders.find(
    (l): l is LoaderEntry<T> =>
      l.loader === loader && sameForReads('*', l.location, location)
  );
}
