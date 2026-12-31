import { createContext, h } from 'preact';
import type { ComponentChildren, ComponentType, VNode } from 'preact';
import { useContext, useMemo } from 'preact/hooks';
import { useLocation, type RouteLocation } from './internal/router.js';
import { ErrorCatcher } from './internal/route-boundary.js';

// `reportError` is looked up when called, because Node has none, and called bare,
// because browsers reject any receiver but the window.
const report = (error: unknown) => reportError(error);

// True below an `ErrorBoundary`, so a page's automatic boundary can leave the
// error to the one the app placed.
const CoveredContext = createContext(false);

// The URL the page on screen was rendered for. `useLocation()` already reports
// the next URL while that page is still up and the next one loads; resetting
// then would only throw, and report, the same error again.
const PageUrlContext = createContext<string | undefined>(undefined);

/**
 * Shows `errorFallback` in place of `children` when one of them throws while
 * rendering in the browser. The error is also passed to the browser's
 * `reportError`, so the console and monitoring tools see it. The children are
 * tried again when the URL changes or the fallback calls `reset`.
 *
 * Every page has one with no fallback, which stands aside for any the app
 * places above it. Redirects and denies pass through. The server renders no
 * fallback: an error there fails the request.
 */
export function ErrorBoundary({
  errorFallback,
  children,
}: {
  errorFallback?:
    | ComponentChildren
    | ((error: Error, reset: () => void) => ComponentChildren);
  children: ComponentChildren;
}): VNode {
  const { url } = useLocation();
  const pageUrl = useContext(PageUrlContext);
  return (
    <ErrorCatcher
      fallback={errorFallback}
      resetKey={pageUrl ?? url}
      onError={report}
    >
      <CoveredContext.Provider value={true}>{children}</CoveredContext.Provider>
    </ErrorCatcher>
  );
}

/** The automatic boundary around a page. */
export function withPageBoundary(
  Page: ComponentType<RouteLocation>
): ComponentType<RouteLocation> {
  return function PageBoundary(location) {
    const { url } = useLocation();
    const covered = useContext(CoveredContext);
    // Keyed on the route's props, which stay the same object while the next
    // route loads (see `getOrCreateLazyView`).
    return useMemo(() => {
      const page = h(Page, location);
      return (
        <PageUrlContext.Provider value={url}>
          {covered ? page : <ErrorBoundary>{page}</ErrorBoundary>}
        </PageUrlContext.Provider>
      );
    }, [location, covered]);
  };
}
