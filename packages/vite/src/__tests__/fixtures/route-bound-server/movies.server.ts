import { serverRoute } from '@hono-preact/iso';

const route = serverRoute('/movies/:id');

const summaryFn = async () => ({ title: 'Movie' });
const defaultFn = async () => ({ data: null });

export const serverLoaders = {
  summary: route.loader(summaryFn),
  // No route, so the client stub gets no metadata for it.
  default: serverRoute().loader(defaultFn),
};
