import { exec, type RouteLocation, type RouterProps } from './router.js';
import {
  composeUse,
  deriveLayoutLocation,
  isCatchAllPath,
  subtreePatternOf,
  type LazyServerImport,
  type RouteDef,
} from '../define-routes.js';
import { joinRoutePath } from './contract.js';
import type { PageUse } from './use-types.js';

/**
 * One node on the branch of the route tree a URL matches: a layout group or the
 * leaf view. Carries what the render gives that node, so work done ahead of the
 * render runs with the same inputs.
 */
export type MatchedNode = {
  /** The page-layer `use` the node's page-middleware host dispatches. */
  use: PageUse;
  /** The location that host dispatches against. */
  guardLocation: RouteLocation;
  /** The node's `.server` module, when it has one. */
  server: LazyServerImport | undefined;
  /** The location the node's loaders run against. */
  loaderLocation: RouteLocation;
};

type LevelEntry = {
  /** Pattern relative to the Router this level renders in. */
  path: string;
  /** The node's place in the whole route table. */
  absolute: string;
  def: RouteDef;
  use: PageUse;
};

// The entries one Router registers, in registration order. Mirrors
// `walkRouteTree` in define-routes.tsx branch for branch: a view is one entry (a
// catch-all is two: its level's own path and the wildcard), a layout group is
// two (its bare path and its subtree wildcard), and a bare grouping contributes
// its children with its `use` folded in.
function levelEntries(
  defs: ReadonlyArray<RouteDef>,
  absoluteParent: string,
  parentPath = '',
  inheritedUse: PageUse = [],
  out: LevelEntry[] = []
): LevelEntry[] {
  for (const def of defs) {
    const path = joinRoutePath(parentPath, def.path);
    const absolute = joinRoutePath(absoluteParent, def.path);
    const use = composeUse(inheritedUse, def.use);
    if (def.view) {
      if (isCatchAllPath(def.path)) {
        out.push({ path: parentPath || '/', absolute, def, use });
      }
      out.push({ path, absolute, def, use });
    } else if (def.layout && def.children) {
      out.push({ path, absolute, def, use });
      out.push({ path: subtreePatternOf(path), absolute, def, use });
    } else if (def.children) {
      levelEntries(def.children, absolute, path, use, out);
    }
  }
  return out;
}

/**
 * The branch of `tree` that `path` renders, outermost node first, or an empty
 * list when nothing matches. Follows the rendered Routers: each level takes the
 * first registered entry preact-iso's `exec` accepts, and a layout group hands
 * its remainder and its accumulated path params to the level inside it.
 *
 * `path` is the location's normalized pathname (no trailing slash, `/` for the
 * root), as `LocationProvider` reports it.
 */
export function matchRouteBranch(
  tree: ReadonlyArray<RouteDef>,
  path: string,
  searchParams: Record<string, string>
): MatchedNode[] {
  const branch: MatchedNode[] = [];
  let defs: ReadonlyArray<RouteDef> | undefined = tree;
  let absoluteParent = '';
  let rest = path;
  let pathParams: Record<string, string> = {};
  while (defs) {
    let next: ReadonlyArray<RouteDef> | undefined;
    for (const entry of levelEntries(defs, absoluteParent)) {
      // The props object preact-iso's Router builds for a candidate route;
      // `exec` fills in `pathParams` and, for a wildcard, `rest`.
      const props: RouterProps = {
        path: rest,
        searchParams,
        pathParams: { ...pathParams },
        rest: '',
      };
      if (!exec(rest, entry.path, props)) continue;
      const server = entry.def.server || undefined;
      if (entry.def.view) {
        branch.push({
          use: entry.use,
          guardLocation: props,
          server,
          // The view's loaders see the whole URL's path, not the remainder its
          // own Router matched.
          loaderLocation: { ...props, path, searchParams },
        });
        return branch;
      }
      const layoutLocation = deriveLayoutLocation(props, entry.absolute);
      branch.push({
        use: entry.use,
        guardLocation: layoutLocation,
        server,
        loaderLocation: layoutLocation,
      });
      next = entry.def.children;
      absoluteParent = entry.absolute;
      rest = props.rest;
      pathParams = props.pathParams;
      break;
    }
    defs = next;
  }
  // A layout matched but nothing inside it did: its Router renders no child.
  return branch;
}
