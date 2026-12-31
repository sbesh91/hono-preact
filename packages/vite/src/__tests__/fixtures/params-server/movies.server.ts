import { serverRoute } from '@hono-preact/iso';

// `cacheKeyParams` (the search-param cache-key dependency list) needs a route:
// a `serverRoute().loader` ctx has no `location`. `default` has no route, so
// this fixture also covers the case that produces no meta entry at all.
const route = serverRoute('/movies/:id');

const summaryFn = async () => ({ title: 'Movie' });
const castFn = async () => ({ actors: [] });
const defaultFn = async () => ({ data: null });

export const serverLoaders = {
  summary: route.loader(summaryFn, { cacheKeyParams: ['genre'] }),
  cast: route.loader(castFn, { cacheKeyParams: '*' }),
  default: serverRoute().loader(defaultFn),
};
