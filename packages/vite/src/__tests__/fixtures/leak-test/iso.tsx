import { defineRoutes, Routes } from '@hono-preact/iso';
import { serverLoaders } from './pages/foo.server.js';
// Transitive chain: pulls the same `.server.ts` module through an indirect
// non-`.server` re-export. If the plugin only handled direct imports, this
// chain would slip the server module's body into the client bundle.
import { wrappedLoaders } from './pages/wrapper.js';

const routes = defineRoutes([
  { path: '/foo', view: () => import('./pages/foo.js') },
]);

export const Base = () => (
  <>
    <p>{serverLoaders.default.useData().value.status}</p>
    <p>{wrappedLoaders.default.useData().value.status}</p>
    <Routes routes={routes} />
  </>
);
