import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import { renderPage } from '../render.js';
import { defineServerMiddleware, deny, serverRoute } from '@hono-preact/iso';
import { Loader } from '@hono-preact/iso/internal';
import type { RouteLocation } from '@hono-preact/iso/internal/router';

// Helper: read a streaming response body fully to a string.
async function readBody(res: Response): Promise<string> {
  if (!res.body) return await res.text();
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  while (true) {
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

describe('renderPage: loaders', () => {
  it('bakes a single value into the page', async () => {
    const loader = serverRoute().loader(async () => ({ msg: 'hi' }));
    const app = new Hono();
    app.get('/', (c) =>
      renderPage(
        c,
        <Loader mode={{ kind: 'value' }} loader={loader} location={loc}>
          <p>static</p>
        </Loader>
      )
    );
    const res = await app.request('/');
    const body = await readBody(res);
    expect(body).toContain('<!doctype html>');
    expect(body).toContain('static');
  });

  it('wraps loader output with a data-loader element carrying the first-chunk JSON', async () => {
    const loader = serverRoute().loader(async () => ({ msg: 'hello-preload' }));
    const app = new Hono();
    app.get('/', (c) =>
      renderPage(
        c,
        <Loader mode={{ kind: 'value' }} loader={loader} location={loc}>
          <p>static</p>
        </Loader>
      )
    );
    const res = await app.request('/');
    const body = await readBody(res);
    // The loader's rendered output must be inside a `data-loader` element
    // whose last child is the JSON payload script. Client hydration relies on
    // this for preload pickup; without it Suspense kicks the SSR'd children
    // out during hydration.
    expect(body).toMatch(
      /<section id="[^"]+" data-loader data-loader-search(="")?><p>static<\/p><script type="application\/json" data-loader-payload>\{"msg":"hello-preload"\}<\/script><\/section>/
    );
  });

  it('starts no generator and marks the element for the browser to open', async () => {
    let ran = false;
    const signals: AbortSignal[] = [];
    // Endless and never yielding: a render that waited on it would hang.
    async function* rows(signal: AbortSignal): AsyncGenerator<number> {
      ran = true;
      await new Promise((r) => signal.addEventListener('abort', r));
    }
    const loader = serverRoute().loader((ctx) => {
      signals.push(ctx.signal);
      return rows(ctx.signal);
    });
    const app = new Hono();
    app.get('/', (c) =>
      renderPage(
        c,
        <Loader mode={{ kind: 'value' }} loader={loader} location={loc}>
          <p>streaming</p>
        </Loader>
      )
    );
    const res = await app.request('/');
    const body = await readBody(res);
    expect(body).toMatch(
      /<section id="[^"]+" data-loader="stream"><p>streaming<\/p><\/section>/
    );
    expect(ran).toBe(false);
    // Whatever the function subscribed to before returning its stream is let go.
    expect(signals.map((s) => s.aborted)).toEqual([true]);
    expect(res.headers.get('Transfer-Encoding')).toBeNull();
  });

  it('cancels a returned ReadableStream', async () => {
    const cancel = vi.fn();
    const loader = serverRoute().loader(
      async () => new ReadableStream<number>({ cancel })
    );
    const app = new Hono();
    app.get('/', (c) =>
      renderPage(
        c,
        <Loader mode={{ kind: 'value' }} loader={loader} location={loc}>
          <p>streaming</p>
        </Loader>
      )
    );
    const body = await readBody(await app.request('/'));
    expect(body).toContain('data-loader="stream"');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("gives the page a deny from the loader's `use` or from before the stream is returned", async () => {
    async function* rows(): AsyncGenerator<number> {
      yield 1;
    }
    const refuse = defineServerMiddleware<'loader'>(async () => {
      throw deny(403, 'members only');
    });
    const loaders = [
      serverRoute().loader(rows, { use: [refuse] }),
      serverRoute().loader((): AsyncGenerator<number> => {
        throw deny(403, 'members only');
      }),
    ];
    for (const loader of loaders) {
      const app = new Hono();
      app.get('/', (c) =>
        renderPage(
          c,
          <Loader mode={{ kind: 'value' }} loader={loader} location={loc}>
            <p>streaming</p>
          </Loader>
        )
      );
      expect((await app.request('/')).status).toBe(403);
    }
  });
});
