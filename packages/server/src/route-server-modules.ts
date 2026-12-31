import type { RoutesManifest } from '@hono-preact/iso';

/**
 * Convert a RoutesManifest into the array of lazy server-module loaders
 * that loadersHandler accepts. Previously returned a record keyed by
 * stringified integers; those keys were unused at the call site (handlers
 * iterate values only), so the array form is just the same data without dead
 * surface. Vite-style globs (`Record<string, ...>`) are still accepted by
 * loadersHandler directly; this helper is for the routes-manifest-driven
 * path used by the framework's generated server entry.
 */
export function routeServerModules(
  manifest: RoutesManifest
): ReadonlyArray<() => Promise<unknown>> {
  return manifest.serverImports;
}

/**
 * Build the page-layer `use` resolver from the route manifest. The composed
 * `use` per pattern is static tree data (`manifest.routeUse`), so lookup is a
 * synchronous map read.
 *
 * - `byPattern(pattern)`: resolve an EXACT route-pattern key directly (no
 *   matching). Every consumer (loaders RPC, action POST, socket upgrade) knows
 *   the unit's declared route pattern (`ref.__routeId` / `route.path`) and must
 *   NOT fuzzy-match a URL to it: a URL fed through a best-pattern matcher can
 *   collide with a sibling same-shaped pattern (`/a/:x` vs `/a/:y`) and return
 *   the wrong page's guards. There is deliberately no `byPath` (URL fuzzy-match)
 *   mode: it was the mechanism behind a bare-action guard-selection footgun and
 *   has no remaining safe consumer.
 *
 * NOTE: framework-private. The only intended consumer is the generated server
 * entry.
 */
export function makePageUseResolver(manifest: RoutesManifest): {
  byPattern: (pattern: string) => ReadonlyArray<unknown>;
} {
  const map = new Map(manifest.routeUse.map((r) => [r.path, r.use]));
  return {
    byPattern(pattern: string) {
      return map.get(pattern) ?? [];
    },
  };
}
