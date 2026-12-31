// @vitest-environment happy-dom
import { it, expect, afterEach } from 'vitest';
import prerender from 'preact-iso/prerender';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import { makeLoaderRef } from '../define-loader.js';
import { env } from '../is-browser.js';

const originalEnv = env.current;
afterEach(() => {
  env.current = originalEnv;
});

it('route-independent live loader .View renders connecting on SSR with NO RouteLocationsProvider', async () => {
  let invoked = 0;
  async function* live() {
    invoked++;
    yield { n: 1 };
  }
  const ref = makeLoaderRef<{ n: number }>(live, {
    __moduleKey: 'standalone-1',
  });
  const Bar = ref.View<number[]>(
    (s) => (
      <p>
        {(s.data ?? []).join(',')}|{s.status}
      </p>
    ),
    { initial: [], reduce: (acc, c) => [...acc, c.n] }
  );
  const App = () => (
    <LocationProvider>
      <Bar />
    </LocationProvider>
  ); // no RouteLocationsProvider
  env.current = 'server';
  const { html } = await prerender(<App />);
  expect(invoked).toBe(0);
  expect(html).toContain('connecting');
});
