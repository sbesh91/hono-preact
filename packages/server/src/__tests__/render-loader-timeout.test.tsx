import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import type { ComponentChildren } from 'preact';
import {
  defineApp,
  defineRoutes,
  defineServerMiddleware,
  defineStreamObserver,
  isTimeout,
  timeout,
  TimeoutError,
  type AppConfig,
  type LoaderRef,
  type RouteUseElement,
  serverRoute,
} from '@hono-preact/iso';
import { _defineRouteLoader, Loader } from '@hono-preact/iso/internal';
import { createServerEntry } from '../create-server-entry.js';
import { renderPage } from '../render.js';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const slow = () => sleep(80).then(() => 'data');
type Limits = ReadonlyArray<ReturnType<typeof timeout>>;

const Layout = ({ children }: { children?: ComponentChildren }) => (
  <html>
    <body>{children}</body>
  </html>
);

const fallback = (e: Error) => (
  <p class="fb">
    {e instanceof TimeoutError ? `timed out: ${e.timeoutMs}` : 'other error'}
  </p>
);

/** Serve one page at /r that renders `loader`. */
function serve(
  loader: LoaderRef<string, false>,
  opts: {
    app?: AppConfig['use'];
    route?: ReadonlyArray<RouteUseElement>;
    errorFallback?: typeof fallback;
  } = {}
) {
  const View = loader.View(
    (s) => <p>{s.status === 'success' ? `got ${s.data}` : s.status}</p>,
    { errorFallback: opts.errorFallback }
  );
  const app = createServerEntry({
    routes: defineRoutes([
      {
        path: '/r',
        use: opts.route,
        server: async () => ({
          __moduleKey: 'm',
          serverLoaders: { l: loader },
        }),
        view: async () => ({ default: () => <View /> }),
      },
    ]),
    layout: Layout,
    appConfig: defineApp({ use: opts.app }),
  });
  return () => app.request('/r');
}

const bare = (use?: Limits) => serverRoute().loader(slow, { use });
const bound = (use?: Limits) =>
  _defineRouteLoader('/r', slow, {
    use,
    __moduleKey: 'm',
    __loaderName: 'l',
  });

describe('timeout() during the document render', () => {
  it("renders the loader's errorFallback with a TimeoutError at 504", async () => {
    const get = serve(bound([timeout(20)]), { errorFallback: fallback });
    // The first render learns the manifest; the second settles the route
    // before it renders. Both have to honour the limit.
    for (const _ of [1, 2]) {
      const res = await get();
      const html = await res.text();
      expect(res.status).toBe(504);
      expect(html).toContain('<!doctype html>');
      expect(html).toContain('timed out: 20');
      expect(html).toContain('&quot;timeoutMs&quot;:20');
    }
  });

  it('answers a plain-text 504 without an errorFallback', async () => {
    const res = await serve(bound([timeout(20)]))();
    expect(res.status).toBe(504);
    expect(await res.text()).toBe('Request timed out after 20ms');
  });

  it('applies the app limit to route-bound and bare loaders', async () => {
    for (const loader of [bound(), bare()]) {
      const get = serve(loader, {
        app: [timeout(20)],
        errorFallback: fallback,
      });
      expect((await get()).status).toBe(504);
      expect((await get()).status).toBe(504);
    }
  });

  it("applies the route limit to that route's loaders only", async () => {
    const route = [timeout(20)];
    const boundGet = serve(bound(), { route, errorFallback: fallback });
    const bareGet = serve(bare(), { route, errorFallback: fallback });
    for (const _ of [1, 2]) {
      expect((await boundGet()).status).toBe(504);
      expect((await bareGet()).status).toBe(200);
    }
  });

  it('lets the closest entry replace the inherited limit', async () => {
    const app = [timeout(20)];
    expect(
      (await serve(bound(), { app, route: [timeout(1_000)] })()).status
    ).toBe(200);
    const res = await serve(bound([timeout(false)]), { app })();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('got data');
  });

  it('answers 504 when app middleware throws the timeout on', async () => {
    let seen: unknown;
    const outer = defineServerMiddleware(async (_ctx, next) => {
      try {
        await next();
      } catch (e) {
        seen = e;
        throw e;
      }
    });
    const res = await serve(bound([timeout(20)]), { app: [outer] })();
    expect(res.status).toBe(504);
    expect(isTimeout(seen)).toBe(true);
  });

  it('limits the wait for a streaming loader first value, not its stream', async () => {
    const render = async (firstMs: number, gapMs: number) => {
      const log: string[] = [];
      const stream = serverRoute().loader<number>(
        async function* () {
          try {
            await sleep(firstMs);
            yield 1;
            await sleep(gapMs);
            yield 2;
          } finally {
            log.push('closed');
          }
        },
        {
          use: [
            timeout(30),
            defineStreamObserver({
              onEnd: () => log.push('end'),
              onAbort: () => log.push('abort'),
            }),
          ],
        }
      );
      const app = new Hono().get('*', (c) =>
        renderPage(
          c,
          <Layout>
            <Loader mode={{ kind: 'single' }} loader={stream}>
              <p>view</p>
            </Loader>
          </Layout>
        )
      );
      const res = await app.request('/');
      const body = await res.text();
      await sleep(80);
      return { status: res.status, body, log };
    };

    const late = await render(70, 0);
    expect(late.status).toBe(504);
    expect(late.log).toEqual(['closed', 'abort']);

    const onTime = await render(0, 70);
    expect(onTime.status).toBe(200);
    expect(onTime.log).toEqual(['closed', 'end']);
  });
});
