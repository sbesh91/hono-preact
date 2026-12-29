import type { Context } from 'hono';
import { loadingRoutes, type RoutesManifest } from '../define-routes.js';
import type { LoaderRef } from '../define-loader.js';
import { serializeLocationForCache } from './cache-key.js';
import {
  runLoaderServer,
  StreamingLoaderResult,
} from './loader-runner-server.js';
import { startChain } from './page-middleware-host.js';
import { matchRouteBranch, type MatchedNode } from './route-match.js';
import {
  writePreResolved,
  type PreResolved,
  type SettledGuard,
} from './pre-resolved.js';

function isLoaderRef(value: unknown): value is LoaderRef<unknown, boolean> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'fn' in value &&
    '__id' in value
  );
}

const AsyncGeneratorFunction = async function* () {}.constructor;

// The loaders a server module declares that settle to one value. A streaming
// loader is consumed by the render (its first chunk is baked and the rest is
// streamed under the render's own id), so it is left to the render.
function singleValueLoaders(mod: unknown): LoaderRef<unknown, boolean>[] {
  if (typeof mod !== 'object' || mod === null || !('serverLoaders' in mod)) {
    return [];
  }
  const { serverLoaders } = mod;
  if (typeof serverLoaders !== 'object' || serverLoaders === null) return [];
  return Object.values(serverLoaders).filter(
    (ref): ref is LoaderRef<unknown, boolean> =>
      isLoaderRef(ref) &&
      !ref.live &&
      !(ref.fn instanceof AsyncGeneratorFunction)
  );
}

async function settleGuard(
  node: MatchedNode,
  c: Context
): Promise<SettledGuard> {
  try {
    const { outcome } = await startChain(node.use, node.guardLocation, c);
    return { kind: 'outcome', outcome };
  } catch (error) {
    return { kind: 'error', error };
  }
}

/**
 * Settle everything the matched route's render would wait for, before the
 * render starts: load the layout and page modules on the matched branch, run
 * the page-middleware chain of each node on it, outermost first, then run
 * every single-value loader of those nodes' server modules, in parallel. The
 * results are recorded for the request so the render reads them synchronously.
 *
 * Loaders start only after every chain on the branch has passed, so no loader
 * runs for a request a page guard turns away. A chain that redirects, denies,
 * renders an alternative, or throws ends the work there: the render applies
 * that result at the host and nothing beneath it runs here.
 */
export async function preResolveRoute(args: {
  routes: RoutesManifest;
  /** The request's normalized pathname. */
  path: string;
  searchParams: Record<string, string>;
  c: Context;
}): Promise<void> {
  const { routes, path, searchParams, c } = args;
  const branch = matchRouteBranch(routes.tree, path, searchParams);
  const record: PreResolved = { routes, guards: [], loaders: [] };
  // Written first: the record is filled in place, and a host or loader that
  // renders finds whatever has settled by then.
  writePreResolved(record);
  // Every layout and page module on the branch, so no lazy route suspends in
  // the render either.
  // A module that fails to load fails again in the render, which reports it.
  await loadingRoutes(routes, path)?.catch(() => {});

  for (const node of branch) {
    if (node.use.length === 0) continue;
    const settled = await settleGuard(node, c);
    record.guards.push({
      use: node.use,
      location: node.guardLocation,
      settled,
    });
    if (settled.kind === 'error' || settled.outcome !== undefined) return;
  }

  const signal = c.req.raw.signal;
  await Promise.all(
    branch.map(async (node) => {
      if (!node.server) return;
      const loaders = singleValueLoaders(await node.server());
      await Promise.all(
        loaders.map(async (loader) => {
          const locKey = serializeLocationForCache(
            node.loaderLocation,
            loader.cacheKeyParams
          );
          try {
            const value = await runLoaderServer(
              loader,
              node.loaderLocation,
              '',
              signal,
              'refuse'
            );
            record.loaders.push({
              loader,
              locKey,
              settled: { kind: 'value', value },
            });
          } catch (error) {
            // A loader that turned out to stream is the render's to run.
            if (error instanceof StreamingLoaderResult) return;
            record.loaders.push({
              loader,
              locKey,
              settled: { kind: 'error', error },
            });
          }
        })
      );
    })
  );
}
