// What a streaming loader's host does during a server render:
//
//   1. it projects `connecting` rather than a settled `success`
//   2. it bakes NO value
//   3. it provides `LoaderStreamContext` (seeded empty), so a
//      `useData(initial, reduce)` consumer renders instead of hitting the
//      "must be called inside a `loader.Boundary` host" throw
import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { renderPage } from '../render.js';
import {
  defineServerMiddleware,
  defineStreamObserver,
  serverRoute,
} from '@hono-preact/iso';
import {
  Loader,
  VALUE_MODE,
  type LoaderMode,
  LoaderDataContext,
} from '@hono-preact/iso/internal';
import { useContext } from 'preact/hooks';
import type { RouteLocation } from '@hono-preact/iso/internal/router';

async function readBody(res: Response): Promise<string> {
  if (!res.body) return await res.text();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

const loc = {
  path: '/',
  pathParams: {},
  searchParams: {},
} as unknown as RouteLocation;

function streamingLoader() {
  return serverRoute().loader<{ count: number }>(async function* () {
    yield { count: 1 };
    yield { count: 2 };
  });
}

describe('renderPage: a streaming loader', () => {
  it('bakes NO value into data-loader, unlike a single-value host', async () => {
    const app = new Hono();
    app.get('/', (c) =>
      renderPage(
        c,
        <Loader mode={VALUE_MODE} loader={streamingLoader()} location={loc}>
          <p>collected</p>
        </Loader>
      )
    );
    const body = await readBody(await app.request('/'));

    expect(body).toContain('collected');
    // The browser opens the stream and folds it itself, so a baked first chunk
    // would be a value the client then contradicts.
    expect(body).not.toContain('data-loader-payload');
    expect(body).not.toContain('"count":1');
  });

  // The loader's `use` still runs, which is also what stops the no-bake
  // assertion above from passing for a host that never ran the loader.
  const modes: [string, LoaderMode][] = [
    ['value', VALUE_MODE],
    ['fold', { kind: 'fold', initial: 0, reduce: (acc) => acc }],
  ];
  for (const [name, mode] of modes) {
    it(`${name}: runs the loader's use but neither the generator nor its observers`, async () => {
      const events: string[] = [];
      const loader = serverRoute().loader<{ count: number }>(
        async function* () {
          try {
            events.push('start');
            yield { count: 1 };
            events.push('resumed');
            yield { count: 2 };
          } finally {
            events.push('cleanup');
          }
        },
        {
          use: [
            defineServerMiddleware<'loader'>(async (_ctx, next) => {
              events.push('use');
              await next();
            }),
            defineStreamObserver({
              onChunk: (_ctx, _chunk, index) => events.push(`chunk ${index}`),
              onEnd: () => events.push('end'),
              onAbort: (_ctx, info) => events.push(`abort ${info.chunks}`),
            }),
          ],
        }
      );
      const app = new Hono();
      app.get('/', (c) =>
        renderPage(
          c,
          <Loader mode={mode} loader={loader} location={loc}>
            <p>streamed</p>
          </Loader>
        )
      );
      const body = await readBody(await app.request('/'));

      expect(body).toContain('<p>streamed</p>');
      expect(events).toEqual(['use']);
    });
  }

  it('projects `connecting` onto the loader channel, not a settled success', async () => {
    const loader = streamingLoader();
    function Peek() {
      const v = useContext(LoaderDataContext)?.value as
        | { status?: string }
        | null
        | undefined;
      return <p>channel:{v ? String(v.status) : 'null'}</p>;
    }
    const app = new Hono();
    app.get('/', (c) =>
      renderPage(
        c,
        <Loader mode={VALUE_MODE} loader={loader} location={loc}>
          <Peek />
        </Loader>
      )
    );
    const body = await readBody(await app.request('/'));

    expect(body).toContain('channel:connecting');
    // A settled `success` here would claim the load completed and bake a value
    // the client is about to contradict by reconnecting.
    expect(body).not.toContain('channel:success');
  });

  it('lets a useData(initial, reduce) descendant render under SSR', async () => {
    // The host seeds `LoaderStreamContext` with an empty log on the server
    // specifically so this consumer sees `connecting` structurally instead of
    // throwing "must be called inside a `loader.Boundary` host". Without that
    // provision this render is a 500.
    const loader = streamingLoader();
    function Total() {
      const s = loader.useData(0, (acc: number, chunk) => acc + chunk.count);
      return <p data-testid="total">{s.value.status}</p>;
    }
    const app = new Hono();
    app.get('/', (c) =>
      renderPage(
        c,
        <Loader mode={VALUE_MODE} loader={loader} location={loc}>
          <Total />
        </Loader>
      )
    );
    const res = await app.request('/');
    const body = await readBody(res);

    expect(res.status).toBe(200);
    // `connecting`, not a folded number: the server never delivers chunks to a
    // collect consumer, and the arm carries no data by contract.
    expect(body).toContain('connecting');
    expect(body).not.toContain('must be called inside');
  });
});
