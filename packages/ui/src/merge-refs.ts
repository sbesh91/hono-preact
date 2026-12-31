import type { Ref, RefCallback } from 'preact';

// `Ref<T | null>` rather than `Ref<T>`: `RefObject` is covariant in its type
// argument, so a `RefObject<HTMLElement | null>` (what `useRef<T>(null)` yields
// under Preact 11) is not assignable to `RefObject<T>`.
export type AnyRef<T> = Ref<T | null> | null | undefined;

// The merged refs already made, as a tree with one level per ref. Weak, so an
// entry goes away with the refs it belongs to.
interface CacheNode {
  next: WeakMap<object, CacheNode>;
  merged?: RefCallback<never>;
}
const cache: CacheNode = { next: new WeakMap() };

// Combine several refs into one callback ref. Function refs are invoked with
// the node; object refs have `.current` assigned; null/undefined are skipped.
// The same refs always give the same callback: Preact detaches and re-attaches a
// ref whose identity changes, so a new callback per render would call every
// function ref again on each one (and loop if that ref sets state).
export function mergeRefs<T>(...refs: AnyRef<T>[]): RefCallback<T | null> {
  const present = refs.filter((ref) => ref != null);
  let entry = cache;
  for (const ref of present) {
    let next = entry.next.get(ref);
    if (!next) {
      next = { next: new WeakMap() };
      entry.next.set(ref, next);
    }
    entry = next;
  }
  entry.merged ??= combine(present);
  // The path to this entry is the refs themselves, so it was made for this `T`.
  return entry.merged as RefCallback<T | null>;
}

function combine<T>(refs: NonNullable<AnyRef<T>>[]): RefCallback<T | null> {
  return (node) => {
    const cleanups = refs.map((ref) => attach(ref, node));
    // Preact calls a returned cleanup in place of the `null` call, so make that
    // call here for the refs that did not return one.
    if (!cleanups.some((cleanup) => typeof cleanup === 'function')) return;
    return () => {
      refs.forEach((ref, i) => {
        const cleanup = cleanups[i];
        if (typeof cleanup === 'function') cleanup();
        else attach(ref, null);
      });
    };
  };
}

function attach<T>(
  ref: NonNullable<AnyRef<T>>,
  node: T | null
): void | (() => void) {
  if (typeof ref === 'function') return ref(node);
  (ref as { current: T | null }).current = node;
}
