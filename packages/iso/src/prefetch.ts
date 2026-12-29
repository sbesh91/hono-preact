import type { RouteHook } from 'preact-iso';
import { exec } from 'preact-iso';
import type { LoaderCache } from './cache.js';
import { toInternalLoaderRef, type LoaderRef } from './define-loader.js';
import { isBrowser } from './is-browser.js';
import { runLoader } from './internal/loader-runner.js';
import { serializeLocationForCache } from './internal/cache-key.js';
import type { Serialize } from './internal/serialize.js';

export interface PrefetchOptions<T> {
  url?: string;
  route?: string;
  location?: RouteHook;
  cache?: LoaderCache<T>;
  /**
   * A value you already have for this location, in the shape `useData()` reads.
   * Stored in place of a request, replacing any cached value; the page renders
   * it at once and refetches. `undefined` fetches as usual. Needs `url` or
   * `location`. A streaming loader does not read it.
   */
  data?: Serialize<T>;
}

function buildLocation(opts: { url?: string; route?: string }): RouteHook {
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

  let pathParams: Record<string, string> = {};
  if (opts.route) {
    const matched = exec(path, opts.route, {
      path,
      query: searchParams,
      params: {},
    });
    if (matched && matched.pathParams) {
      pathParams = matched.pathParams as Record<string, string>;
    }
  }

  return { path, searchParams, pathParams };
}

let prefetchSeq = 0;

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
 * value. For streaming loaders it resolves with the first chunk; subsequent
 * chunks update the cache as they arrive.
 */
export async function prefetch<T>(
  ref: LoaderRef<T, boolean>,
  opts: PrefetchOptions<T> = {}
): Promise<T> {
  const loaderRef = toInternalLoaderRef(ref);
  const location =
    opts.location ?? buildLocation({ url: opts.url, route: opts.route });
  const cache = opts.cache ?? loaderRef.cache;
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
    if (isBrowser()) cache?.set(data, locKey);
    return data;
  }
  if (cache?.has(locKey)) {
    const cached = cache.get(locKey);
    if (cached !== null) return cached;
  }

  const id = `prefetch:${++prefetchSeq}`;
  const signal = new AbortController().signal;

  const result = await runLoader<T>(loaderRef, location, id, signal, {
    onChunk: (v) => {
      cache?.set(v, locKey);
    },
    onError: () => {
      // Errors after the first chunk are swallowed: prefetch is best-effort
      // and the page itself will see the same failure when it actually loads.
    },
    onEnd: () => {},
  });

  // Key the final write on locKey so two prefetches for different URLs
  // (hovering /movies/41 then /movies/42) each keep their own entry.
  if (isBrowser()) cache?.set(result, locKey);
  return result;
}
