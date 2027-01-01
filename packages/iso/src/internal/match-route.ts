import { exec } from './router.js';

/**
 * Capture a concrete URL's route params against a pattern using preact-iso's
 * own `exec` matcher, so server-side param extraction agrees exactly with the
 * client router. Returns the captured params on a match, else null. In
 * non-exact mode a descendant path also matches (a `/*` fallback), so a unit
 * bound to `/a/:x` still yields `{ x }` when addressed from `/a/p/b/q`. A
 * subtree pattern covers its own root there too: `/a/*` matches `/a`, the URL
 * of the layout's index child.
 */
export function matchRouteParams(
  path: string,
  route: string,
  exact: boolean
): Record<string, string> | null {
  const direct = exec(path, route)?.pathParams;
  if (direct) return direct;
  if (!exact) {
    const nested = exec(path, route.replace(/\/+$/, '') + '/*')?.pathParams;
    if (nested) return nested;
    if (route.endsWith('/*')) {
      return exec(path, route.slice(0, -2) || '/')?.pathParams ?? null;
    }
  }
  return null;
}
