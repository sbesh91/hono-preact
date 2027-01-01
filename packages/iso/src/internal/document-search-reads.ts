import {
  globalRequestSlotKey,
  readRequestSlot,
  writeRequestSlot,
} from './request-scoped-slot.js';
import type { SearchReads } from './search-reads.js';
// A type only: the guard host imports this module, and the tracker itself must
// stay out of the browser's entry chunk.
import type { SearchReadTracker } from './search-read-tracker.js';

const KEY = globalRequestSlotKey<SearchReadTracker>(
  '@hono-preact/document-search-reads'
);

/**
 * Record what the middleware around the document reads, for the rest of the
 * request. It runs for every loader on the page, so its reads count as each
 * loader's own.
 */
export function setDocumentSearchReads(tracker: SearchReadTracker): void {
  writeRequestSlot(KEY, tracker);
}

/** `searchParams` for a page middleware, recorded when a document is rendering. */
export function trackDocumentSearch(
  searchParams: Record<string, string>
): Record<string, string> {
  return readRequestSlot(KEY)?.track(searchParams) ?? searchParams;
}

/** A server-rendered loader's reads, with the document middleware's added. */
export function withDocumentReads(own: SearchReads): SearchReads {
  const shared = readRequestSlot(KEY)?.reads;
  if (shared === undefined) return own;
  if (own === '*' || shared === '*') return '*';
  return new Set([...shared, ...own]);
}
