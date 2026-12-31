// @vitest-environment node
import { describe, it, expect, afterEach } from 'vitest';
import { Hono } from 'hono';
import { renderPage } from 'hono-preact/server';
import { LocationProvider } from 'hono-preact/internal/runtime';
import {
  RouteLocationsProvider,
  makeLoaderRef,
  toInternalLoaderRef,
} from 'hono-preact/internal';
import { env } from 'hono-preact/internal/runtime';
import { renderActivityBar, accumulateActivity } from '../ActivityBar.js';
import type { ActivityEvent } from '../../../demo/activity-stream.js';
import { serverLoaders } from '../../../pages/demo/projects-shell.server.js';

// Every `/demo/projects*` request server-renders `<ActivityBar />`. The browser
// opens its stream, so the server's render fn sees `connecting` with no events
// and must not reach `<Feed>`, which dereferences `events[0]`.
//
// This drives the REAL render fn (`renderActivityBar`) and the REAL `Feed`/
// `ConnectingBar` it closes over through the REAL `LoaderRef.View` path
// (ViewRenderer + `toStreamState` projection + LoaderHost), NOT the `.View`
// passthrough mock in ActivityBar.test.tsx. The loader is a keyed test fixture
// only because the Vite module-key plugin does not run under vitest, so the
// app's own `serverLoaders.activity` is unkeyed and its boundary cannot resolve
// a location; the connecting-arm behavior under test does not depend on the
// loader instance (the generator never runs on the server).

const MODULE_KEY = 'apps/site/src/components/demo/ActivityBar.ssr.test';

// Never runs: a server render does not start the generator.
async function* activityStream(): AsyncGenerator<ActivityEvent, void, unknown> {
  return;
}

const activityLoader = makeLoaderRef<ActivityEvent>(activityStream, {
  __moduleKey: MODULE_KEY,
});

// Constructed exactly as ActivityBar is, swapping only the (keyed) loader.
const ActivityBar = activityLoader.View<ActivityEvent[]>(renderActivityBar, {
  initial: [],
  reduce: accumulateActivity,
});

// Structurally a RouteLocation ({ path, searchParams, pathParams }); the
// literal is assignable with no cast. The live loader never runs on the server,
// so the values only need to satisfy the boundary's location lookup.
const LOC = { path: '/demo/projects', searchParams: {}, pathParams: {} };

const originalEnv = env.current;
afterEach(() => {
  env.current = originalEnv;
});

describe('ActivityBar SSR (real .View path, connecting arm)', () => {
  it('renders the connecting fallback on the server without dereferencing undefined stream data', async () => {
    const App = () => (
      <LocationProvider>
        <RouteLocationsProvider moduleKey={MODULE_KEY} location={LOC}>
          <ActivityBar />
        </RouteLocationsProvider>
      </LocationProvider>
    );

    env.current = 'server';
    const app = new Hono();
    app.get('/', (c) => renderPage(c, <App />));
    const html = await (await app.request('/')).text();
    expect(html).toContain('Listening for activity');
    // The connecting fallback carries no toggle button, which distinguishes it
    // from the Feed empty-state (that always renders the expand/collapse
    // control). Proves the connecting arm rendered, not a data-bearing Feed.
    expect(html).not.toContain('<button');
  });
});

// Route-binding contract: the activity loader is bound to the projects
// layout's SUBTREE pattern via serverRoute('/demo/projects/*'), so its RPC
// composes the layout node's own use chain (requireSession on the projects
// node in routes.ts) from the declared pattern. The layout host supplies the
// derived layout location to route-bound loaders consumed inside the layout.
describe('ActivityBar: activity loader route-binding contract', () => {
  it('is bound to the projects layout subtree', () => {
    expect(toInternalLoaderRef(serverLoaders.activity).__routeId).toBe(
      '/demo/projects/*'
    );
    expect(toInternalLoaderRef(serverLoaders.activity).__routeBound).toBe(true);
  });
});
