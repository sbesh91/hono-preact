import { isBrowser } from '../is-browser.js';
import { decodeSearchReads, type SearchReads } from './search-reads.js';
import { decodeWireValue } from './wire-value.js';
import type { SyncValue } from '../loader-state.js';

/** Marks the JSON `<script>` that carries a loader's SSR payload. */
export const PAYLOAD_ATTR = 'data-loader-payload';

// The payload script is the envelope's last child. Checking only that child
// keeps a nested loader's script from being read as its parent's.
function payloadScript(el: HTMLElement): Element | null {
  const last = el.lastElementChild;
  return last?.hasAttribute(PAYLOAD_ATTR) ? last : null;
}

/**
 * Pure read of the SSR'd preload payload for a loader. Safe to call during
 * render: no DOM mutation, no side effects. The caller is responsible for
 * scheduling `deletePreloadedData` in a useEffect after consuming the
 * value so the payload is cleared before a future re-mount could read
 * a stale payload.
 *
 * Returns a present/absent discriminant rather than `T | null`: a baked value of
 * `null` (a loader that legitimately SSR'd `null`) is `{ present:
 * true, value: null }`, distinct from the absent case `{ present: false }`. The
 * old `T | null` return collapsed the two, so a baked `null` was mistaken for
 * "no preload" and the client refetched (skeleton flash on hydration).
 *
 * (Previously this function deleted the attribute synchronously via a
 * `finally` block during render. That was a real DOM mutation in the
 * render phase, which Preact's reconciliation does not formally support
 * and which broke determinism if the component re-rendered before the
 * effect that consumed the value ran.)
 */
export function getPreloadedData<T>(id: string): SyncValue<T> {
  if (!isBrowser()) {
    return { present: false };
  }

  const el = document.getElementById(id);
  if (!el || !('loader' in el.dataset)) {
    return { present: false };
  }

  // An empty attribute means the payload is in the script child.
  const payload = el.dataset.loader || payloadScript(el)?.textContent;
  if (payload == null) return { present: false };

  try {
    // Untrusted SSR payload: parsing JSON is the sanctioned cast boundary.
    return { present: true, value: decodeWireValue(payload) as T };
  } catch {
    return { present: false };
  }
}

/** Whether the server rendered this loader as a stream. */
export function hasStreamAnchor(id: string): boolean {
  return document.getElementById(id)?.dataset.loader === 'stream';
}

/** What the server-rendered loader, or its deny, was computed from. */
export function getPreloadedReads(id: string): SearchReads {
  return decodeSearchReads(document.getElementById(id)?.dataset.loaderSearch);
}

export function deletePreloadedData(id: string) {
  const el = document.getElementById(id);
  if (!el) {
    return;
  }

  delete el.dataset.loader;
  delete el.dataset.loaderSearch;
  payloadScript(el)?.remove();
}

/** Present/absent carrier for the SSR-baked loader deny marker. */
export type PreloadedDeny =
  | { present: false }
  | { present: true; message: string; timeoutMs?: number };

/**
 * Pure read of the SSR'd `data-loader-deny` marker for a loader. Browser-only
 * (absent on the server). A present marker means the loader denied during SSR
 * and its `errorFallback` is already in the server DOM; the client seeds a
 * coldError from `message` and skips the fetch. `timeoutMs` is set when the
 * loader timed out rather than denied. The caller schedules
 * `deletePreloadedDeny` in an effect after consuming it.
 */
export function getPreloadedDeny(id: string): PreloadedDeny {
  if (!isBrowser()) {
    return { present: false };
  }

  const el = document.getElementById(id);
  if (!el || !('loaderDeny' in el.dataset)) {
    return { present: false };
  }

  try {
    // Untrusted SSR payload: parsing JSON is the sanctioned cast boundary.
    const parsed = JSON.parse(el.dataset.loaderDeny ?? 'null') as {
      message?: unknown;
      timeoutMs?: unknown;
    } | null;
    const message = typeof parsed?.message === 'string' ? parsed.message : '';
    return typeof parsed?.timeoutMs === 'number'
      ? { present: true, message, timeoutMs: parsed.timeoutMs }
      : { present: true, message };
  } catch {
    return { present: false };
  }
}

export function deletePreloadedDeny(id: string): void {
  const el = document.getElementById(id);
  if (!el) {
    return;
  }

  delete el.dataset.loaderDeny;
  delete el.dataset.loaderSearch;
}
