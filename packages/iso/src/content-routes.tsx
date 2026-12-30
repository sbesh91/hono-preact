import { h } from 'preact';
import type { ComponentChildren, ComponentType } from 'preact';
import type { RouteDef, RouteLocation } from './define-routes.js';
import { DEFINE_PAGE_MARKER } from './define-page.js';
import { commonDirPrefix, defaultSlug } from './internal/contract.js';

/** Props `contentRoutes` passes to its `wrapper`. */
export interface ContentWrapperProps {
  children: ComponentChildren;
  /** The page's route slug: the `path` of its route node. */
  slug: string;
  /**
   * The content module's exports, e.g. `exports.meta` for an MDX file that
   * declares `export const meta`. Untyped: narrow what you read.
   */
  exports: Record<string, unknown>;
}

export interface ContentRoutesOptions {
  /**
   * Single-element wrapper around each content module's default export.
   * Load-bearing: it provides the single DOM root that keeps a Fragment-root
   * module (e.g. compiled MDX) from double-rendering during hydration inside
   * preact-iso's lazy + Suspense. It must render a single root element, so it
   * cannot be a Fragment. Defaults to a bare `<div>`. Receives the page's
   * `slug` and the module's `exports` alongside `children`.
   */
  wrapper?: ComponentType<ContentWrapperProps>;
  /**
   * Map a glob key to a route slug (the child `path`). Overrides the default
   * rule entirely. Receives the raw glob key (relative to the file that called
   * `import.meta.glob`).
   */
  slug?: (key: string) => string;
  /**
   * Prefix stripped from each key before deriving the slug. Defaults to the
   * longest common directory prefix shared by all keys. Ignored when `slug`
   * is provided.
   */
  base?: string;
}

const DefaultWrapper: ComponentType<ContentWrapperProps> = ({ children }) =>
  h('div', null, children);

// Longest common DIRECTORY prefix of the keys: the char-level common prefix
// truncated at its last '/', so only whole leading directory segments are
// stripped. A single-key map yields that key's directory. When every key
// shares a deeper directory, pass `base` explicitly to control the depth.

// Default slug rule: strip the base prefix, the final extension, and a
// trailing `index` segment (so `index` -> '' and `dir/index` -> 'dir').

/**
 * Turn a Vite `import.meta.glob` module map into framework route nodes, one per
 * file. Each node's `view` loads the module and renders its default export
 * inside a single-element `wrapper` (the hydration-safe root). Spread the
 * result into a route tree, typically under a `layout` group.
 *
 * `import.meta.glob` must be written inline with a literal pattern (a Vite
 * requirement), so the caller passes the resolved map in.
 */
export function contentRoutes(
  modules: Record<string, () => Promise<unknown>>,
  options: ContentRoutesOptions = {}
): RouteDef[] {
  const Wrapper = options.wrapper ?? DefaultWrapper;
  const keys = Object.keys(modules);
  const base = options.base ?? commonDirPrefix(keys);
  const toSlug = options.slug ?? ((key: string) => defaultSlug(key, base));

  return keys.map((key) => {
    const load = modules[key];
    const slug = toSlug(key);
    const view = () =>
      load().then((mod) => {
        // Structural read off a user-defined module export (acceptable cast
        // boundary): the glob value's `default` is the page component, and
        // the rest of the namespace is whatever the file chose to export.
        const exports = mod as Record<string, unknown> & {
          default: ComponentType<RouteLocation>;
        };
        const Content = exports.default;
        // Stamped with DEFINE_PAGE_MARKER, matching definePage: this wrapper
        // already renders inside a single element (the hydration-safe root
        // documented on `wrapper` above), so the same route error boundary
        // definePage provides applies here without a separate opt-in.
        const WrappedView = Object.assign(
          (props: RouteLocation) =>
            h(Wrapper, { slug, exports, children: h(Content, props) }),
          { [DEFINE_PAGE_MARKER]: true as const }
        );
        return { default: WrappedView };
      });
    return { path: slug, view };
  });
}
