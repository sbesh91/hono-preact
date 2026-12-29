import type { ActionResolution } from './internal/action-envelope.js';
import { isBrowser } from './is-browser.js';
import {
  requestSlotKey,
  type RequestSlotKey,
} from './internal/request-slot-key.js';

export interface LoaderCache<T> {
  get(locKey?: string): T | null;
  set(value: T, locKey?: string): void;
  has(locKey?: string): boolean;
  invalidate(): void;
}

/**
 * The per-request store, viewed through its keys' value types.
 *
 * The backing object is an ordinary `Map<symbol, unknown>`; this interface is
 * the typed lens over it. `RequestSlotKey<T>` carries the value type, so a read
 * returns `T | undefined` and a write demands a `T`, and neither the accessors
 * in this file nor `request-scoped-slot.ts` need a cast to say so. The single
 * assertion is where the Map is created (see `createRequestStore`), because a
 * heterogeneous Map cannot express "the value type depends on the key" in its
 * own signature.
 */
interface RequestStore {
  get<T>(key: RequestSlotKey<T>): T | undefined;
  set<T>(key: RequestSlotKey<T>, value: T): void;
  delete(key: RequestSlotKey<unknown>): void;
}

/** Create the backing Map and view it through {@link RequestStore}. */
function createRequestStore(): RequestStore {
  return new Map<symbol, unknown>() as RequestStore;
}

type ALSInstance = {
  getStore(): RequestStore | undefined;
  run<R>(store: RequestStore, fn: () => R): R;
};

// AsyncLocalStorage powers per-request isolation on the server. Available on
// Node and on Cloudflare Workers with `nodejs_compat`. We skip the import in
// a browser-like environment so client bundles don't try to resolve
// `node:async_hooks`.
let alsInstance: ALSInstance | null = null;
const looksLikeBrowser =
  typeof globalThis !== 'undefined' &&
  typeof (globalThis as { window?: unknown }).window !== 'undefined' &&
  typeof (globalThis as { document?: unknown }).document !== 'undefined';
if (!looksLikeBrowser) {
  try {
    const moduleName = 'node:async_hooks';
    const mod = (await import(/* @vite-ignore */ moduleName)) as {
      AsyncLocalStorage: new () => ALSInstance;
    };
    alsInstance = new mod.AsyncLocalStorage();
  } catch {
    alsInstance = null;
  }
}

const HONO_CONTEXT_KEY = requestSlotKey<unknown>(
  '@hono-preact/iso/honoContext'
);
const ACTION_RESULT_KEY = requestSlotKey<ActionResultSlot>(
  '@hono-preact/iso/actionResult'
);

export function getRequestStore(): RequestStore | undefined {
  return alsInstance?.getStore();
}

// Returns the seeded value from the active runRequestScope, or undefined when no scope
// is active (browser / happy-dom: node:async_hooks is unavailable). Throws when a scope
// IS active but was never seeded with { honoContext } (framework bug, surfaces loud).
//
// The `as T` is the one slot cast a branded key cannot remove: the value really
// is `unknown` (runRequestScope seeds it from `initial.honoContext: unknown`),
// and `T` is the CALLER's assertion about what it seeded, not a fact the key
// could carry. Sanctioned on those grounds rather than reshaped.
export function getRequestHonoContext<T = unknown>(): T | undefined {
  const store = getRequestStore();
  if (!store) return undefined;
  const ctx = store.get(HONO_CONTEXT_KEY);
  if (ctx === undefined) {
    throw new Error(
      'runRequestScope is active but was not seeded with { honoContext }. ' +
        'The framework must pass { honoContext: c } when entering the scope.'
    );
  }
  return ctx as T;
}

export type ActionResultSlot = {
  module: string;
  action: string;
  resolution: ActionResolution;
  submittedPayload: unknown;
};

export function getActionResultSlot(): ActionResultSlot | null {
  const store = getRequestStore();
  if (!store) return null;
  return store.get(ACTION_RESULT_KEY) ?? null;
}

export function setActionResultSlot(slot: ActionResultSlot): void {
  const store = getRequestStore();
  if (!store) {
    throw new Error(
      'setActionResultSlot must be called inside runRequestScope'
    );
  }
  store.set(ACTION_RESULT_KEY, slot);
}

export function runRequestScope<R>(
  fn: () => R | Promise<R>,
  initial?: { honoContext?: unknown }
): R | Promise<R> {
  if (!alsInstance) return fn();
  const existing = alsInstance.getStore();
  if (existing) {
    // Nested call: inherit the parent store. Seeded values are written
    // additively so the inner caller's overrides take effect without
    // wiping the parent's per-request state (e.g. the action-result
    // slot set by pageActionsHandler before it invokes renderPage).
    if (initial?.honoContext !== undefined) {
      existing.set(HONO_CONTEXT_KEY, initial.honoContext);
    }
    return fn();
  }
  const store = createRequestStore();
  if (initial?.honoContext !== undefined) {
    store.set(HONO_CONTEXT_KEY, initial.honoContext);
  }
  return alsInstance.run(store, fn);
}

// Capture the active request scope so work scheduled later (e.g. a
// `ReadableStream.start` callback that fires after the outer `runRequestScope`
// frame has already returned) can re-enter the same per-request store.
// Returns a binder; in a non-ALS environment, the binder runs `fn` directly.
// Generators that yield and then resume from outside the scope lose ALS
// propagation on V8; binding their drain restores it.
export function captureRequestScope(): <R>(
  fn: () => R | Promise<R>
) => R | Promise<R> {
  if (!alsInstance) return (fn) => fn();
  const store = alsInstance.getStore();
  if (!store) return (fn) => fn();
  const als = alsInstance;
  return (fn) => als.run(store, fn);
}

type CacheEntry<T> = { value: T; locKey: string | undefined };

// Entries the browser keeps per loader before evicting the least recently
// used. Every hit is revalidated, so eviction costs a loading state, never
// correctness, and this bounds memory only.
//
// The floor is the largest set that must stay warm together: the links one
// screen shows under `<NavLink prefetch="visible">`, which a dense list puts at
// a few dozen. Below that, prefetching evicts destinations still on screen.
// The ceiling is memory: 50 entries of a 200-row payload (36 KB of JSON each)
// hold about 2.5 MB of heap, and of a 20-row payload about 0.3 MB.
const MAX_ENTRIES = 50;

let warnedFallback = false;
function warnFallbackOnce(): void {
  if (warnedFallback) return;
  warnedFallback = true;
  console.warn(
    'hono-preact: the loader cache is running without a request store (AsyncLocalStorage absent); ' +
      'falling back to a module-global store shared across requests. ' +
      'Cache reads may leak between requests. Ensure the server entry initializes the request store.'
  );
}

export function createCache<T>(): LoaderCache<T> {
  const key = requestSlotKey<CacheEntry<T>>('cache');
  // Browser store: insertion order is recency order, oldest first.
  // Boxed so a cached `undefined` reads as a hit.
  const entries = new Map<string | undefined, { value: T }>();

  // The server holds a single entry: a request renders one location.
  function requestStore(): RequestStore | undefined {
    if (isBrowser()) return undefined;
    const reqStore = getRequestStore();
    if (!reqStore) warnFallbackOnce();
    return reqStore;
  }

  function has(locKey?: string): boolean {
    const reqStore = requestStore();
    if (reqStore) return reqStore.get(key)?.locKey === locKey;
    return entries.has(locKey);
  }

  return {
    get(locKey) {
      const reqStore = requestStore();
      if (reqStore) {
        const entry = reqStore.get(key);
        return entry && entry.locKey === locKey ? entry.value : null;
      }
      const hit = entries.get(locKey);
      if (!hit) return null;
      entries.delete(locKey);
      entries.set(locKey, hit);
      return hit.value;
    },
    set(value, locKey) {
      const reqStore = requestStore();
      if (reqStore) {
        reqStore.set(key, { value, locKey });
        return;
      }
      entries.delete(locKey);
      entries.set(locKey, { value });
      if (entries.size > MAX_ENTRIES) {
        // Non-empty here, so the first key exists; it may itself be `undefined`.
        entries.delete(entries.keys().next().value);
      }
    },
    has,
    invalidate() {
      const reqStore = requestStore();
      if (reqStore) reqStore.delete(key);
      else entries.clear();
    },
  };
}
