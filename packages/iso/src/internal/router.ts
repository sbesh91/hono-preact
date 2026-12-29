// The one module that touches preact-iso. It renames the router's `query` and
// `params` to the framework's `searchParams` and `pathParams`, so the names an
// app reads do not depend on the installed router.
import { h, isValidElement, toChildArray } from 'preact';
import type { AnyComponent, ComponentChildren, VNode } from 'preact';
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

export interface LocationHook {
  url: string;
  path: string;
  searchParams: Params;
  route: (url: string, replace?: boolean) => void;
}

export interface ViewProps {
  path: string;
  searchParams: Params;
  pathParams: Params;
}

export type RouteHook = ViewProps;

/** The props a Router builds for a candidate route. */
export type RouterProps = ViewProps & { rest: string };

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
  ({ query, ...rest }: ReturnType<typeof useIsoLocation>) => ({
    ...rest,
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
export const useRoute = (): RouteHook => toRoute(useIsoRoute());

type IsoRouteProps = {
  component: AnyComponent<any>;
  query?: Params;
  params?: Params;
};

export function Route<P>(props: RouteProps<P> & Partial<P>): VNode;
export function Route({ component, query, params, ...rest }: IsoRouteProps) {
  return h(component, { ...rest, searchParams: query, pathParams: params });
}

// A component may sit directly under a Router, without a Route around it. The
// router then hands it the raw props, so give it the Route that renames them.
function asRoute(child: ReturnType<typeof toChildArray>[number]): VNode[] {
  if (!isValidElement(child)) return [];
  const { type, props, key } = child;
  if (typeof type === 'string' || type === Route) return [child];
  return [h<any>(Route, { ...props, key, component: type })];
}

export function Router({
  children,
  ...props
}: {
  onRouteChange?: (url: string) => void;
  onLoadEnd?: (url: string) => void;
  onLoadStart?: (url: string) => void;
  children?: ComponentChildren;
}) {
  const routes = toChildArray(children).flatMap(asRoute);
  return h(IsoRouter, { ...props, children: routes });
}

/** Fills `props` in place, as the router's own matcher does. */
export function exec(
  url: string,
  pattern: string,
  props: RouterProps = { path: url, searchParams: {}, pathParams: {}, rest: '' }
): RouterProps | undefined {
  const { path, searchParams, pathParams } = props;
  const matches = { path, query: searchParams, params: pathParams, rest: '' };
  if (!isoExec(url, pattern, matches)) return undefined;
  const { query, params, ...rest } = matches;
  // The matcher also sets each param by name; one must not replace these two.
  return Object.assign(props, rest, { searchParams, pathParams });
}
