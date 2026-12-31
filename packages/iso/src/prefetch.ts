import type { RouteLocation } from './internal/router.js';
import { exec } from './internal/router.js';
import type { LoaderRef } from './define-loader.js';
import { toInternalLoaderRef } from './internal/loader-ref.js';
import { isBrowser } from './is-browser.js';
import { runLoader } from './internal/loader-runner.js';
import { STREAM } from './internal/stream-result.js';
import { serializeLocationForCache } from './internal/cache-key.js';
import type { Serialize } from './internal/serialize.js';

export interface PrefetchOptions<T> {
  url?: string;
  route?: string;
  location?: RouteLocation;
  /**
   * A value you already have for this location, in the shape `useData()` reads.
   * Stored in place of a request, replacing any cached value; the page renders
   * it at once and refetches. `undefined` fetches as usual. Needs `url` or
   * `location`. A streaming loader does not read it.
   */
  data?: Serialize<T>;
}

function buildLocation(opts: { url?: string; route?: string }): RouteLocation {
  if (!opts.url) {
    return { path: '', searchParams: {}, pathParams: {} };
  }

  const parsed = new URL(opts.url, 'http://_');
  let path = parsed.pathname;
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);

  const searchParams: Record<string, string> = {};
  parsed.searchParams.forEach((value, key) => {
    searchParams[key] = value;
  });

  const pathParams = (opts.route && exec(path, opts.route)?.pathParams) || {};

  return { path, searchParams, pathParams };
}

/**
 * Prefetch a loader's data and write the result into its cache. Pass `data` to
 * store a value you already have instead of requesting it.
 *
 * In the browser this delegates to the same RPC path that `loader.View()` uses
 * at runtime: a POST to `/__loaders`. In SSR or test environments it falls
 * back to invoking the loader function directly. This matches `runLoader`'s
 * dispatch and means consumers do not need to know which side they are on.
 *
 * For non-streaming loaders the returned promise resolves with the final
 * value. For streaming loaders it resolves with the first value and caches
 * nothing: a stream's page always opens its own connection.
 */
export async function prefetch<T>(
  ref: LoaderRef<T, boolean>,
  opts: PrefetchOptions<T> = {}
): Promise<T> {
  const loaderRef = toInternalLoaderRef(ref);
  const location =
    opts.location ?? buildLocation({ url: opts.url, route: opts.route });
  const { cache } = loaderRef;
  // Compute the cache key the loader runtime would use, so a warm cache for
  // THIS specific location short-circuits the fetch. Without this check, a
  // hover handler that fires repeatedly (mouse over → off → back over the
  // same link, an intersection observer re-entering visibility, an idle
  // prefetch scheduled twice) would issue a redundant request every time.
  // The docs already promise no-op-on-cache-hit behavior; this makes the
  // code match.
  const locKey = serializeLocationForCache(location, loaderRef.cacheKeyParams);
  if (opts.data !== undefined) {
    if (!opts.url && !opts.location) {
      throw new Error(
        'hono-preact: prefetch `data` needs a `url` or `location` to store it for.'
      );
    }
    // The browser cache holds wire values typed as `T`, as a fetched result is.
    const data = opts.data as T;
    if (isBrowser()) cache.set(data, locKey);
    return data;
  }
  if (cache.has(locKey)) {
    const cached = cache.get(locKey);
    if (cached !== null) return cached;
  }

  // A streaming loader's page always opens its own stream, so there is nothing
  // to warm: keep the first value for the caller and drop the connection.
  const connection = new AbortController();
  let streams = false;
  const result = await runLoader<T>(loaderRef, location, connection.signal, {
    onStream: () => {
      streams = true;
    },
    onChunk: () => {},
    onError: () => {},
    onEnd: () => {},
  });
  if (result === STREAM) {
    throw new Error(
      'hono-preact: a streaming loader can only be prefetched in the browser.'
    );
  }
  if (streams) {
    connection.abort();
    return result;
  }

  // Key the final write on locKey so two prefetches for different URLs
  // (hovering /movies/41 then /movies/42) each keep their own entry.
  if (isBrowser()) cache.set(result, locKey);
  return result;
}
