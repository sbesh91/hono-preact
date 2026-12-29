// Type-only import: `prefetch` and `useInvalidate` need this check without
// shipping `define-loader.js` (the loader host and signals) to the browser.
import type { InternalLoaderRef, LoaderRef } from '../define-loader.js';

export function isInternalLoaderRef<T, Live extends boolean>(
  value: LoaderRef<T, Live>
): value is InternalLoaderRef<T, Live>;
export function isInternalLoaderRef(
  value: unknown
): value is InternalLoaderRef<unknown, boolean>;
export function isInternalLoaderRef(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'fn' in value &&
    '__id' in value
  );
}

/** The framework's view of a public ref. Call it once, where the ref enters. */
export function toInternalLoaderRef<T, Live extends boolean>(
  ref: LoaderRef<T, Live>
): InternalLoaderRef<T, Live> {
  if (!isInternalLoaderRef(ref)) {
    throw new Error(
      'hono-preact: expected a loader created by defineLoader() or ' +
        'serverRoute().loader(), but got a value that is not a loader.'
    );
  }
  return ref;
}
