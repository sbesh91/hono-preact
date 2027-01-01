import { defineRoutes } from 'hono-preact';

// Each route's view is a deferred dynamic import (one code-split chunk per
// page). A colocated `<view>.server.ts` sibling (loaders/actions) is
// discovered and wired automatically; nothing extra to declare here.
//
// The tree is its own `as const` binding (not inlined into defineRoutes) so
// the registration below can reference `typeof routeTree`.
const routeTree = [
  { path: '/', view: () => import('./pages/home.js') },
  { path: '/about', view: () => import('./pages/about.js') },
  // Answers every URL no route above matches, with a 404 status. Keep it last.
  { path: '*', view: () => import('./pages/not-found.js') },
] as const;

export default defineRoutes(routeTree);

// Registers this app's route tree with the framework, so `useParams`,
// `buildPath`, `NavLink`, and `serverRoute` (including subtree `/*`
// patterns) are typed against the real route table.
declare module 'hono-preact' {
  interface RegisteredRoutes {
    tree: typeof routeTree;
  }
}
