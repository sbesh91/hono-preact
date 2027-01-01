import type { RouteLocation } from './router.js';

/**
 * The search params a loader's value was computed from. `'*'` is every param:
 * the loader looked at the whole set, or nothing has said what it read.
 */
export type SearchReads = ReadonlySet<string> | '*';

/** Carries a loader response's encoded {@link SearchReads}. */
export const SEARCH_READS_HEADER = 'X-HP-Search';

/** SSE event that updates a stream's reads after its headers were sent. */
export const SEARCH_READS_EVENT = 'search';

// Headers share one size limit with everything else the response sets, so a
// longer list is sent as `'*'`, which only costs an extra request.
const MAX_ENCODED = 1024;

export function encodeSearchReads(reads: SearchReads): string {
  if (reads === '*') return '*';
  try {
    const encoded = [...reads].map(encodeURIComponent).join(',');
    return encoded.length > MAX_ENCODED ? '*' : encoded;
  } catch {
    // A name that is not well-formed UTF-16.
    return '*';
  }
}

/** Absent reads decode to `'*'`, which can refetch too often but not too little. */
export function decodeSearchReads(
  encoded: string | null | undefined
): SearchReads {
  if (encoded === null || encoded === undefined || encoded === '*') return '*';
  return new Set(
    encoded === '' ? [] : encoded.split(',').map(decodeURIComponent)
  );
}

/**
 * Whether a value computed at `a` from `reads` is also the value for `b`: the
 * same path, and the same value for every search param that was read.
 */
export function sameForReads(
  reads: SearchReads,
  a: RouteLocation,
  b: RouteLocation
): boolean {
  if (a === b) return true;
  if (a.path !== b.path) return false;
  const from = a.searchParams ?? {};
  const to = b.searchParams ?? {};
  const names =
    reads === '*' ? [...Object.keys(from), ...Object.keys(to)] : [...reads];
  return names.every((name) => from[name] === to[name]);
}
