// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { hydrate, type VNode } from 'preact';
import { act } from '@testing-library/preact';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import prerender from 'preact-iso/prerender';
import { makeLoaderRef } from '../define-loader.js';
import { RouteLocationsProvider } from '../internal/route-locations.js';
import { env } from '../is-browser.js';

const LOC = { path: '/', pathParams: {}, searchParams: {} } as never;
const originalEnv = env.current;

afterEach(() => {
  env.current = originalEnv;
  vi.restoreAllMocks();
  // restoreAllMocks does NOT undo vi.stubGlobal('fetch', ...); unstub explicitly.
  vi.unstubAllGlobals();
});

// A streaming `.View` in a server render must (a) never run any of its generator
// (an endless one would hang the page) and (b) render through the SAME
// `useId`-anchored `<Envelope>` <section> on both sides, so hydration ADOPTS the
// server node rather than creating a second one (PR #63 / preactjs/preact#4442).
async function serverRender(app: VNode): Promise<HTMLElement> {
  env.current = 'server';
  const container = document.createElement('div');
  container.innerHTML = (await prerender(app)).html;
  return container;
}

describe('streaming loader.View: SSR no-hang + single-node hydration', () => {
  it('anchors the stream and does not serialize `initial`', async () => {
    // initial carries a BigInt: JSON.stringify would throw if the SSR path tried
    // to serialize it. The page marks the element as a stream for the browser to
    // open, with no value.
    async function* live() {
      yield { n: 1 };
    }
    const ref = makeLoaderRef<{ n: number }>(live, {
      __moduleKey: 'test-ssr-bigint',
    });
    const View = ref.View<{ total: bigint }>(
      (s) => (s.status === 'connecting' ? <p>connecting</p> : <p>open</p>),
      { initial: { total: 0n }, reduce: (acc) => acc }
    );
    const App = () => (
      <LocationProvider>
        <RouteLocationsProvider moduleKey="test-ssr-bigint" location={LOC}>
          <View />
        </RouteLocationsProvider>
      </LocationProvider>
    );

    // Must not throw even though BigInt cannot be JSON-serialized.
    const container = await serverRender(<App />);

    const sections = container.querySelectorAll('section[data-loader]');
    expect(sections.length).toBe(1);
    expect(sections[0].getAttribute('data-loader')).toBe('stream');
    expect(container.textContent).toContain('connecting');
  });

  it('renders the connecting view on the server without running the generator', async () => {
    let invoked = 0;
    async function* live() {
      invoked++;
      yield { n: 1 };
    }
    const ref = makeLoaderRef<{ n: number }>(live, {
      __moduleKey: 'test-ssr-live-1',
    });
    const Bar = ref.View<number[]>(
      (s) => (
        <p data-testid="bar">
          {(s.data ?? []).join(',')}|{s.status}
        </p>
      ),
      {
        initial: [],
        reduce: (acc, c) => [...acc, c.n],
      }
    );
    const App = () => (
      <LocationProvider>
        <RouteLocationsProvider moduleKey="test-ssr-live-1" location={LOC}>
          <Bar />
        </RouteLocationsProvider>
      </LocationProvider>
    );

    const container = await serverRender(<App />);

    // The infinite generator is never started on the server.
    expect(invoked).toBe(0);
    // Exactly one Envelope section, carrying the connecting-state view. A live
    // loader never bakes server data: the client opens the stream on mount.
    const sections = container.querySelectorAll('section[data-loader]');
    expect(sections.length).toBe(1);
    expect(sections[0].getAttribute('data-loader')).toBe('stream');
    // The view fn ran with status === 'connecting' (no first chunk yet).
    expect(container.textContent).toContain('connecting');
  });

  it('hydrates the SSR fallback onto the same DOM node (adoption, not re-creation)', async () => {
    let invoked = 0;
    async function* live() {
      invoked++;
      yield { n: 1 };
    }
    const ref = makeLoaderRef<{ n: number }>(live, {
      __moduleKey: 'test-ssr-live-2',
    });
    const Bar = ref.View<number[]>(
      (s) => (
        <p data-testid="bar">
          {(s.data ?? []).join(',')}|{s.status}
        </p>
      ),
      {
        initial: [],
        reduce: (acc, c) => [...acc, c.n],
      }
    );
    const App = () => (
      <LocationProvider>
        <RouteLocationsProvider moduleKey="test-ssr-live-2" location={LOC}>
          <Bar />
        </RouteLocationsProvider>
      </LocationProvider>
    );

    const ssrHtml = (await serverRender(<App />)).innerHTML;

    // Hydrate that exact markup in the browser. fetch stays pending so the
    // component stays in the connecting state (we assert adoption before any
    // chunk arrives to fold into the accumulator and re-render the Envelope).
    env.current = 'browser';
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {}))
    );
    const host = document.createElement('div');
    host.innerHTML = ssrHtml;
    document.body.appendChild(host);
    const ssrNode = host.querySelector('section');
    expect(ssrNode).not.toBeNull();

    await act(async () => {
      hydrate(<App />, host);
    });

    // Adoption: still exactly one section, and it is the SAME DOM node the server
    // emitted (a re-created node, or a second node, is the orphan failure mode).
    // The live loader's fn is never invoked on the client either (RPC, not fn).
    expect(host.querySelectorAll('section').length).toBe(1);
    expect(host.querySelector('section')).toBe(ssrNode);
    expect(invoked).toBe(0);

    host.remove();
  });
});
