// The one module that touches preact-iso. It renames the router's `query` and
// `params` to the framework's `searchParams` and `pathParams`, so the names an
// app reads do not depend on the installed router.
import { createContext, h, isValidElement, toChildArray } from 'preact';
import type { AnyComponent, ComponentChildren, VNode } from 'preact';
import { useContext, useRef } from 'preact/hooks';
import {
  exec as isoExec,
  LocationProvider,
  Router as IsoRouter,
  useLocation as useIsoLocation,
  useRoute as useIsoRoute,
} from 'preact-iso/router';
import type { RouteProps } from 'preact-iso/router';
import lazy, { ErrorBoundary } from 'preact-iso/lazy';

export { ErrorBoundary, lazy, LocationProvider };

type Params = Record<string, string>;

/** The browser's current URL. */
export interface LocationHook {
  url: string;
  path: string;
  searchParams: Params;
}

/** A URL as one route matched it: what a view, loader and guard receive. */
export interface RouteLocation {
  path: string;
  searchParams: Params;
  pathParams: Params;
}

/** The props a Router builds for a candidate route. */
export type RouterProps = RouteLocation & { rest: string };

// The router memoizes its context values, and callers compare ours by identity.
function memo<A extends object, B>(convert: (value: A) => B): (value: A) => B {
  const seen = new WeakMap<A, B>();
  return (value) => {
    let out = seen.get(value);
    if (!out) seen.set(value, (out = convert(value)));
    return out;
  };
}

const toLocation = memo(
  ({ url, path, query }: ReturnType<typeof useIsoLocation>) => ({
    url,
    path,
    searchParams: query,
  })
);
const toRoute = memo(
  ({ query, params, ...rest }: ReturnType<typeof useIsoRoute>) => ({
    ...rest,
    searchParams: query,
    pathParams: params,
  })
);

export const useLocation = (): LocationHook => toLocation(useIsoLocation());
/** The router's own navigate function. Apps navigate with `useNavigate`. */
export const useRouterNavigate = () => useIsoLocation().route;
export const useRoute = (): RouteLocation => toRoute(useIsoRoute());

type IsoRouteProps = {
  component: AnyComponent<any>;
  query?: Params;
  params?: Params;
};

// The location the enclosing route was last matched for.
const MatchedContext = createContext<LocationHook | undefined>(undefined);

/**
 * While the next route loads, the Router keeps the one being left on screen
 * with its props untouched. A layout being left still has a Router inside it,
 * and that one hears the new URL and hands its page new props. So a route whose
 * enclosing route has not moved to the current URL keeps the props it had:
 * otherwise its loaders would run against a URL that is not its own.
 */
export function Route<P>(props: RouteProps<P> & Partial<P>): VNode;
export function Route(props: IsoRouteProps) {
  const now = useLocation();
  const enclosing = useContext(MatchedContext);
  const held = useRef<{
    props: IsoRouteProps;
    at: LocationHook;
    page: VNode;
  }>();
  if (
    !held.current ||
    (held.current.props !== props && (!enclosing || enclosing === now))
  ) {
    const { component, query, params, ...rest } = props;
    const page = h(component, {
      ...rest,
      searchParams: query,
      pathParams: params,
    });
    held.current = { props, at: now, page };
  }
  const { at, page } = held.current;
  return h<any>(MatchedContext.Provider, { value: at }, page);
}

/**
 * Write a pattern's static segments the way a URL path does, so `/docs/café`
 * and `/docs/Getting Started` match the encoded path the browser sends. Param
 * names are the app's own keys and stay as written.
 */
export function toUrlPattern(pattern: string): string {
  if (!/[^!-~]/.test(pattern)) return pattern;
  return pattern
    .split('/')
    .map((segment) =>
      segment[0] === ':'
        ? segment
        : segment.replace(/[^!-~]+/g, encodeURIComponent)
    )
    .join('/');
}

type ChildProps = {
  children?: ComponentChildren;
  path?: string;
  component?: AnyComponent<any>;
};

// A component may sit directly under a Router, without a Route around it. The
// router then hands it the raw props, so give it the Route that renames them.
function asRoute(child: ReturnType<typeof toChildArray>[number]): VNode<any>[] {
  if (!isValidElement(child)) return [];
  const { type, key } = child;
  const props: ChildProps = child.props;
  if (typeof type === 'string') return [child];
  const path = props.path && toUrlPattern(props.path);
  if (type === Route && path === props.path) return [child];
  const component = type === Route ? props.component : type;
  return [h<any>(Route, { ...props, key, path, component })];
}

export function Router({
  children,
  ...props
}: {
  onRouteChange?: (url: string) => void;
  onLoadEnd?: (url: string) => void;
  onLoadStart?: (url: string) => void;
  children?: ComponentChildren;
}): VNode {
  const routes = toChildArray(children).flatMap(asRoute);
  return h<any>(IsoRouter, { ...props, children: routes });
}

/** Fills `props` in place, as the router's own matcher does. */
export function exec(
  url: string,
  pattern: string,
  props: RouterProps = { path: url, searchParams: {}, pathParams: {}, rest: '' }
): RouterProps | undefined {
  const { path, searchParams, pathParams } = props;
  const matches = { path, query: searchParams, params: pathParams, rest: '' };
  if (!isoExec(url, toUrlPattern(pattern), matches)) return undefined;
  const { query, params, ...rest } = matches;
  // The matcher also sets each param by name; one must not replace these two.
  return Object.assign(props, rest, { searchParams, pathParams });
}
