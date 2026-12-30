import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import {
  defineServerMiddleware,
  defineStreamObserver,
  isTimeout,
  timeout,
  type AppConfig,
} from '@hono-preact/iso';
import { makeLoaderRef, readSSE } from '@hono-preact/iso/internal';
import { loadersHandler } from '../loaders-handler.js';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type Loader = Parameters<typeof makeLoaderRef>[0];
type Opts = {
  app?: AppConfig['use'];
  route?: ReadonlyArray<unknown>;
  unit?: ReadonlyArray<ReturnType<typeof timeout>>;
  routeId?: string;
};

/** POST the loader RPC for one loader, with `use` entries at each tier. */
function callLoader(fn: Loader, opts: Opts = {}) {
  const ref = makeLoaderRef(fn, {
    __moduleKey: 'm',
    __loaderName: 'l',
    __routeId: opts.routeId,
    use: opts.unit,
  });
  const app = new Hono().post(
    '/__loaders',
    loadersHandler(
      [async () => ({ __moduleKey: 'm', serverLoaders: { l: ref } })],
      {
        appConfig: { use: opts.app },
        resolvePageUse: async () => opts.route ?? [],
      }
    )
  );
  return app.request('http://localhost/__loaders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      module: 'm',
      loader: 'l',
      location: { path: '/', pathParams: {}, searchParams: {} },
    }),
  });
}

async function events(res: Response) {
  const out: { event: string; data: string }[] = [];
  if (res.body) for await (const ev of readSSE(res.body)) out.push(ev);
  return out;
}

describe('loadersHandler with timeout()', () => {
  it('answers 504 on time when the loader ignores its signal', async () => {
    const started = performance.now();
    const res = await callLoader(() => sleep(600), { unit: [timeout(40)] });
    expect(performance.now() - started).toBeLessThan(500);
    expect(res.status).toBe(504);
    const body: unknown = await res.json();
    expect(isTimeout(body)).toBe(true);
    expect(body).toMatchObject({ timeoutMs: 40 });
  });

  it('answers 504 when the loader rejects with the abort reason', async () => {
    const res = await callLoader(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        }),
      { unit: [timeout(30)] }
    );
    expect(res.status).toBe(504);
  });

  it('applies no limit unless the app sets one', async () => {
    let signal: AbortSignal | undefined;
    const res = await callLoader(async (ctx) => {
      signal = ctx.signal;
      return 'ok';
    });
    expect(res.status).toBe(200);
    expect(signal?.aborted).toBe(false);
  });

  it('applies the app limit, and the closest entry replaces it', async () => {
    const slow = () => sleep(80).then(() => 'ok');
    const app = [timeout(25)];
    expect((await callLoader(slow, { app })).status).toBe(504);
    expect(
      (await callLoader(slow, { app, unit: [timeout(1_000)] })).status
    ).toBe(200);
    expect(
      (await callLoader(slow, { app, unit: [timeout(false)] })).status
    ).toBe(200);
    expect(
      (
        await callLoader(slow, {
          app: [timeout(1_000)],
          route: [timeout(25)],
          routeId: '/r',
        })
      ).status
    ).toBe(504);
  });

  it('does not apply a route limit to a bare loader', async () => {
    const res = await callLoader(() => sleep(60).then(() => 'ok'), {
      route: [timeout(20)],
    });
    expect(res.status).toBe(200);
  });

  it('shows the timeout to app middleware listed before it', async () => {
    let seen: unknown;
    const outer = defineServerMiddleware(async (_ctx, next) => {
      try {
        await next();
      } catch (e) {
        seen = e;
        throw e;
      }
    });
    await callLoader(() => sleep(100), { app: [outer, timeout(20)] });
    expect(isTimeout(seen)).toBe(true);
  });

  it('does not cut off a stream that outlives the limit', async () => {
    let signal: AbortSignal | undefined;
    const ended: unknown[] = [];
    const res = await callLoader(
      async function* (ctx) {
        signal = ctx.signal;
        yield 'first';
        await sleep(80);
        yield 'second';
      },
      {
        app: [
          timeout(25),
          defineStreamObserver({ onEnd: (_ctx, info) => ended.push(info) }),
        ],
      }
    );
    expect((await events(res)).map((e) => e.data)).toEqual([
      '"first"',
      '"second"',
    ]);
    expect(signal?.aborted).toBe(false);
    expect(ended).toHaveLength(1);
  });

  it('applies the calling loader deadline to work it started with ctx.call', async () => {
    let innerReason: unknown;
    const inner = makeLoaderRef(async ({ signal }) => {
      signal.addEventListener('abort', () => (innerReason = signal.reason));
      await sleep(100);
      return 'inner';
    });
    const res = await callLoader(({ call }) => call(inner), {
      unit: [timeout(25)],
    });
    expect(res.status).toBe(504);
    expect(innerReason).toMatchObject({ name: 'TimeoutError' });
  });
});
