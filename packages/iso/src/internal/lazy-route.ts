import { type ComponentType, h } from 'preact';
import { isBrowser } from '../is-browser.js';
import { lazy, type RouteLocation } from './router.js';

type Load = () => Promise<{ default: ComponentType<any> }>;

const currentUrl = () => location.pathname + location.search;

// The URL this document was loaded for, whatever the router has pushed since.
function documentUrl(): string | undefined {
  const [entry] = performance.getEntriesByType('navigation');
  if (!entry) return undefined;
  const { pathname, search } = new URL(entry.name, location.href);
  return pathname + search;
}

/**
 * A route's component, loaded on first render or by `preload`.
 *
 * A failed load is not remembered, so the next render or preload tries again.
 * When the failure leaves a client navigation without its page, the browser
 * loads the URL as a document: after a deploy the open page asks for scripts
 * that no longer exist, and only a new document knows the current ones.
 */
export function lazyRouteModule(load: Load): {
  component: ComponentType<RouteLocation>;
  preload: () => Promise<unknown>;
} {
  let pending: ReturnType<Load> | undefined;
  const loadOnce = () =>
    (pending ??= load().catch((error) => {
      pending = undefined;
      throw error;
    }));

  // The URL that last rendered this route, to tell whether it is still wanted.
  let renderedUrl: string | undefined;
  const create = () =>
    lazy(() =>
      loadOnce().catch((error) => {
        loaded = create();
        if (
          isBrowser() &&
          renderedUrl === currentUrl() &&
          // Loading the document's own URL again would fail the same way.
          renderedUrl !== documentUrl()
        ) {
          location.reload();
          // The old page stays until the new document replaces it.
          return new Promise<never>(() => {});
        }
        throw error;
      })
    );
  let loaded = create();

  return {
    component: (props) => {
      if (isBrowser()) renderedUrl = currentUrl();
      return h(loaded, props);
    },
    preload: () => loadOnce().then(() => loaded.preload()),
  };
}
