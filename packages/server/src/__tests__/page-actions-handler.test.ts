import type { RoutelessBinder } from '@hono-preact/iso';
import { describe, expect, it, vi } from 'vitest';
import { h } from 'preact';
import { Hono, type MiddlewareHandler } from 'hono';
import { getRequestHonoContext } from '@hono-preact/iso/internal';
import { pageActionsHandler } from '../page-actions-handler.js';
import {
  deny,
  redirect,
  timeout,
  defineServerMiddleware,
  type AppConfig,
  serverRoute,
} from '@hono-preact/iso';
import type { StandardSchemaV1 } from '@hono-preact/iso';
import { VALIDATION_ISSUES_KEY } from '@hono-preact/iso/internal/runtime';

const failing: StandardSchemaV1<unknown, unknown> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: () => ({ issues: [{ message: 'Required', path: ['title'] }] }),
  },
};
const coercing: StandardSchemaV1<unknown, { count: number }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (v) => ({
      value: { count: Number((v as { count: unknown }).count) },
    }),
  },
};

type PageUseResolver = (
  path: string
) => ReadonlyArray<unknown> | Promise<ReadonlyArray<unknown>>;

/** The JSON envelope the action handler answers with on its deny/error paths. */
type ActionErrorBody = {
  __outcome?: string;
  message: string;
  data?: Record<string, unknown>;
};

/**
 * Read a deny/error response body. `Response.json()` is typed `unknown` (it is
 * an untrusted-JSON boundary); asserting the wire shape once here keeps the
 * per-test assertions readable and single-sources what they may index into.
 */
async function readErrorBody(res: Response): Promise<ActionErrorBody> {
  return (await res.json()) as ActionErrorBody;
}

function buildHandler(
  actions: Record<
    string,
    | ((ctx: unknown, payload: unknown) => Promise<unknown>)
    | {
        fn: (ctx: unknown, payload: unknown) => Promise<unknown>;
        input?: StandardSchemaV1;
        use?: ReadonlyArray<unknown>;
        routeId?: string;
      }
  >,
  pageUse?: { byPattern?: PageUseResolver },
  extra?: {
    dev?: boolean;
    appConfig?: AppConfig;
    onError?: (
      err: unknown,
      ctx: { module: string; action: string; routeId?: string }
    ) => void;
  }
) {
  const resolverByPath = async () => {
    const map = new Map();
    for (const [name, val] of Object.entries(actions)) {
      const entry = typeof val === 'function' ? { fn: val } : val;
      map.set(name, {
        fn: entry.fn,
        use: 'use' in entry ? (entry.use ?? []) : [],
        moduleKey: 'pages/test.server',
        input: 'input' in entry ? entry.input : undefined,
        routeId: 'routeId' in entry ? entry.routeId : undefined,
      });
    }
    return map;
  };
  const renderPage = vi.fn(
    async (c: { html: (s: string) => unknown }, _node: unknown) =>
      c.html('<!doctype html><body>RENDERED</body>')
  );
  return pageActionsHandler({
    resolverByPath,
    // No page-level middleware in the default fixture. Bare actions get no page
    // tier at all; the byPattern branch tests below inject a resolver to observe
    // the route-bound path.
    resolvePageUseByPattern: pageUse?.byPattern ?? (async () => []),
    renderPage: renderPage as never,
    resolvePageNode: () => h('div', null),
    appConfig: { use: [] },
    ...extra,
  });
}

describe('pageActionsHandler', () => {
  it('returns __outcome=success JSON envelope on Accept: application/json', async () => {
    const handler = buildHandler({
      submit: async () => ({ id: 42 }),
    });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'submit',
        payload: { x: 1 },
      }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ __outcome: 'success', data: { id: 42 } });
  });

  // A src/server registry action is not in any route's byPath map; it resolves
  // through the moduleKey fallback the handler tries when byPath misses. A bare
  // registry action (no routeId) is route-independent, so it gets no page tier.
  const registryHandler = (actionUse: ReadonlyArray<unknown> = []) => {
    const entry = {
      fn: async () => ({ ran: 'registry' }),
      use: actionUse,
      moduleKey: 'src/server/reports.server',
      routeId: undefined as string | undefined,
    };
    return pageActionsHandler({
      resolverByPath: async () => new Map(), // no route action map
      resolverByModuleKey: async (moduleKey, name) =>
        moduleKey === entry.moduleKey && name === 'export' ? entry : undefined,
      resolvePageUseByPattern: async () => [],
      renderPage: (async (c: { html: (s: string) => unknown }) =>
        c.html('x')) as never,
      resolvePageNode: () => h('div', null),
      appConfig: { use: [] },
    });
  };

  const postRegistry = (handler: ReturnType<typeof pageActionsHandler>) =>
    new Hono().post('*', handler).request('/some/page', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'src/server/reports.server',
        action: 'export',
        payload: {},
      }),
    });

  it('dispatches a route-less src/server action via the byModuleKey fallback', async () => {
    const res = await postRegistry(registryHandler());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      __outcome: 'success',
      data: { ran: 'registry' },
    });
  });

  it('does NOT gate a route-less registry action by the invoking page', async () => {
    // A bare (route-independent) registry action gets no page tier, so the
    // invoking page's guards never run against it. This is the whole point of
    // route-independence: the client picks the POST URL, so the page it posts
    // from must not be a security boundary. Guard such an action at the unit
    // level instead (next test).
    const res = await postRegistry(registryHandler());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      __outcome: 'success',
      data: { ran: 'registry' },
    });
  });

  it('gates a route-less registry action by its own unit-level use', async () => {
    // The supported way to protect a bare action: an action-level `use` is
    // always composed, regardless of the POST URL.
    const res = await postRegistry(
      registryHandler([denyGuard(401, 'unit-gate')])
    );
    expect(res.status).toBe(401);
  });

  it('does not let the moduleKey fallback reach a route-attached action', async () => {
    // byPath has the action for its route, but the client posts from a URL
    // whose route map misses it; a registry-only byModuleKey must NOT rescue
    // it (that would bypass the route's gates). Here byModuleKey returns
    // undefined for the route module, so the miss is a 404.
    const handler = pageActionsHandler({
      resolverByPath: async () => new Map(), // wrong URL: no match
      resolverByModuleKey: async () => undefined, // route actions are not indexed
      resolvePageUseByPattern: async () => [],
      renderPage: (async (c: { html: (s: string) => unknown }) =>
        c.html('x')) as never,
      resolvePageNode: () => h('div', null),
      appConfig: { use: [] },
    });
    const res = await new Hono().post('*', handler).request('/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/gated.server',
        action: 'deleteProject',
        payload: {},
      }),
    });
    expect(res.status).toBe(404);
  });

  it('gates a route-bound registry action by its pattern, not the request URL', async () => {
    // A serverRoute()-bound registry action (routeId set) resolves via the
    // moduleKey fallback but must gate on byPattern(routeId), independent of the
    // page it was invoked from.
    const entry = {
      fn: async () => ({ ok: true }),
      use: [] as ReadonlyArray<unknown>,
      moduleKey: 'src/server/reports.server',
      routeId: '/reports/:id',
    };
    const byPattern = vi.fn(async () => [denyGuard(403, 'via-pattern')]);
    const handler = pageActionsHandler({
      resolverByPath: async () => new Map(),
      resolverByModuleKey: async () => entry,
      resolvePageUseByPattern: byPattern,
      renderPage: (async (c: { html: (s: string) => unknown }) =>
        c.html('x')) as never,
      resolvePageNode: () => h('div', null),
      appConfig: { use: [] },
    });
    const res = await new Hono().post('*', handler).request('/anywhere', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'src/server/reports.server',
        action: 'archive',
        payload: {},
      }),
    });
    expect(res.status).toBe(403); // pattern guard fired
    expect(byPattern).toHaveBeenCalledWith('/reports/:id');
  });

  it('404s a moduleKey miss (no registry entry)', async () => {
    const handler = pageActionsHandler({
      resolverByPath: async () => new Map(),
      resolverByModuleKey: async () => undefined,
      resolvePageUseByPattern: async () => [],
      renderPage: (async (c: { html: (s: string) => unknown }) =>
        c.html('x')) as never,
      resolvePageNode: () => h('div', null),
      appConfig: { use: [] },
    });
    const res = await postRegistry(handler);
    expect(res.status).toBe(404);
  });

  // A page-use middleware that denies with a distinct status, so the response
  // status reveals WHICH resolver (byPattern vs byPath) supplied the chain.
  const denyGuard = (status: 401 | 403 | 418, message: string) =>
    defineServerMiddleware<'action'>(async () => {
      throw deny(status, message);
    });

  it('route-bound action resolves page-use by its pattern, not the request URL', async () => {
    const byPattern = vi.fn(async () => [denyGuard(403, 'via-pattern')]);
    const handler = buildHandler(
      { submit: { fn: async () => ({ ok: true }), routeId: '/foo/:id' } },
      { byPattern }
    );
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo/42', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'submit',
        payload: {},
      }),
    });
    // The byPattern guard for the DECLARED pattern '/foo/:id' fired (403), not
    // the concrete request URL '/foo/42'.
    expect(res.status).toBe(403);
    expect(byPattern).toHaveBeenCalledWith('/foo/:id');
  });

  it('bare (route-independent) action gets NO page tier (sibling-route bypass is impossible)', async () => {
    // Security regression: a bare action must not resolve any page-use chain
    // from the request URL. Previously the handler fuzzy-matched the POST URL,
    // so an attacker could POST a guarded action to a weaker sibling route to
    // pick up that route's (empty) guards. Now a bare action never consults a
    // page-use resolver: byPattern is not called, and the injected guard (which
    // would deny 403 if it ran) never fires. The action runs to success.
    const byPattern = vi.fn(async () => [denyGuard(403, 'via-pattern')]);
    const handler = buildHandler(
      { submit: async () => ({ ok: true }) }, // no routeId -> not route-bound
      { byPattern }
    );
    const app = new Hono().post('*', handler);
    // POST to a route that is NOT where the action is declared; under the old
    // fuzzy behavior this is exactly the attacker's lever.
    const res = await app.request('/orgs/new', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'submit',
        payload: {},
      }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      __outcome: 'success',
      data: { ok: true },
    });
    expect(byPattern).not.toHaveBeenCalled();
  });

  it('fails closed (500) when a route-bound action cannot resolve its pattern chain', async () => {
    const byPattern = vi.fn(async () => {
      throw new Error('resolver boom');
    });
    const onError = vi.fn();
    // Built inline (not via buildHandler) so we can wire onError and assert the
    // fail-closed side channel fires.
    const wrapped = pageActionsHandler({
      resolverByPath: async () =>
        new Map([
          [
            'submit',
            {
              fn: async () => ({ ok: true }),
              use: [],
              moduleKey: 'pages/test.server',
              routeId: '/foo/:id',
            },
          ],
        ]) as never,
      resolvePageUseByPattern: byPattern,
      renderPage: (async () => new Response('x')) as never,
      resolvePageNode: () => h('div', null),
      appConfig: { use: [] },
      onError,
    });
    const app = new Hono().post('*', wrapped);
    const res = await app.request('/foo/42', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'submit',
        payload: {},
      }),
    });
    // Guard resolution threw: the action must NOT run guard-less; 500 + onError.
    expect(res.status).toBe(500);
    expect(onError).toHaveBeenCalled();
  });

  it('returns real 303 on Accept: text/html when action returns data', async () => {
    const handler = buildHandler({ submit: async () => ({ id: 42 }) });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'multipart/form-data; boundary=----b',
        Accept: 'text/html',
      },
      body: '------b\r\nContent-Disposition: form-data; name="__module"\r\n\r\npages/test.server\r\n------b\r\nContent-Disposition: form-data; name="__action"\r\n\r\nsubmit\r\n------b--\r\n',
    });
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/foo');
  });

  it('returns real 30x on Accept: text/html when action throws redirect()', async () => {
    const handler = buildHandler({
      submit: async () => {
        throw redirect('/next');
      },
    });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'multipart/form-data; boundary=----b',
        Accept: 'text/html',
      },
      body: '------b\r\nContent-Disposition: form-data; name="__module"\r\n\r\npages/test.server\r\n------b\r\nContent-Disposition: form-data; name="__action"\r\n\r\nsubmit\r\n------b--\r\n',
    });
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/next');
  });

  it('re-renders the page with deny outcome injected on Accept: text/html', async () => {
    const handler = buildHandler({
      submit: async () => {
        throw deny(422, 'bad', { data: { fieldErrors: { x: ['nope'] } } });
      },
    });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'multipart/form-data; boundary=----b',
        Accept: 'text/html',
      },
      body: '------b\r\nContent-Disposition: form-data; name="__module"\r\n\r\npages/test.server\r\n------b\r\nContent-Disposition: form-data; name="__action"\r\n\r\nsubmit\r\n------b--\r\n',
    });
    expect(res.status).toBe(422);
    expect(res.headers.get('Content-Type')).toMatch(/text\/html/);
    const body = await res.text();
    expect(body).toContain('RENDERED');
  });

  it('returns 405 text when streaming action invoked with Accept: text/html', async () => {
    async function* gen() {
      yield { tick: 1 };
    }
    const handler = buildHandler({ stream: async () => gen() });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/html' },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'stream',
        payload: {},
      }),
    });
    expect(res.status).toBe(405);
    expect(res.headers.get('Content-Type')).toMatch(/text\/plain/);
    const body = await res.text();
    expect(body).toContain(
      'Streaming actions require Accept: text/event-stream'
    );
  });

  it('returns 405 JSON envelope when streaming action invoked with Accept: application/json', async () => {
    async function* gen() {
      yield { tick: 1 };
    }
    const handler = buildHandler({ stream: async () => gen() });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'stream',
        payload: {},
      }),
    });
    expect(res.status).toBe(405);
    const body = await res.json();
    expect(body).toEqual({
      __outcome: 'error',
      message: 'Streaming actions require Accept: text/event-stream',
    });
  });

  it("streams a streaming action invoked with useAction's dual Accept header (json;q=1, event-stream;q=0.9)", async () => {
    async function* gen() {
      yield { tick: 1 };
      yield { tick: 2 };
    }
    const handler = buildHandler({ stream: async () => gen() });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream;q=0.9',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'stream',
        payload: {},
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/text\/event-stream/);
    const body = await res.text();
    expect(body).toContain('data: {"tick":1}');
    expect(body).toContain('data: {"tick":2}');
  });

  it('returns 404 when the action is not declared on the page chain', async () => {
    const handler = buildHandler({ submit: async () => 'ok' });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'missing',
        payload: {},
      }),
    });
    expect(res.status).toBe(404);
  });

  it('returns deny(422) JSON envelope with issues when input schema fails', async () => {
    const fn = vi.fn(async () => ({ id: 1 }));
    const handler = buildHandler({ submit: { fn, input: failing } });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'submit',
        payload: {},
      }),
    });
    expect(res.status).toBe(422);
    const body = await readErrorBody(res);
    expect(body.__outcome).toBe('deny');
    expect(body.data).toBeDefined();
    expect(body.data?.[VALIDATION_ISSUES_KEY]).toEqual([
      { path: ['title'], message: 'Required' },
    ]);
    expect(fn).not.toHaveBeenCalled(); // handler never ran
  });

  it('passes the coerced output to the handler when the schema passes', async () => {
    let seen: unknown;
    const fn = vi.fn(async (_ctx: unknown, payload: unknown) => {
      seen = payload;
      return 'ok';
    });
    const handler = buildHandler({ submit: { fn, input: coercing } });
    const app = new Hono().post('*', handler);
    const res = await app.request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'submit',
        payload: { count: '3' },
      }),
    });
    expect(res.status).toBe(200);
    expect(seen).toEqual({ count: 3 }); // coercion observable to the handler
  });

  it('gates the streaming action error frame on dev', async () => {
    const make = (dev: boolean) =>
      pageActionsHandler({
        resolverByPath: async () =>
          new Map([
            [
              'stream',
              {
                fn: async () =>
                  (async function* () {
                    yield { tick: 1 };
                    throw new Error('secret detail');
                  })(),
                use: [],
                moduleKey: 'pages/test.server',
              },
            ],
          ]) as never,
        resolvePageUseByPattern: async () => [],
        renderPage: (async () => new Response('x')) as never,
        resolvePageNode: () => h('div', null),
        appConfig: { use: [] },
        dev,
      });
    const post = (handler: ReturnType<typeof pageActionsHandler>) =>
      new Hono().post('*', handler).request('/foo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify({
          module: 'pages/test.server',
          action: 'stream',
          payload: {},
        }),
      });
    const prodBody = await (await post(make(false))).text();
    expect(prodBody).toContain('"message":"Stream failed"');
    expect(prodBody).not.toContain('secret detail');
    const devBody = await (await post(make(true))).text();
    expect(devBody).toContain('"message":"secret detail"');
  });

  describe('streaming response', () => {
    const stream = async (fn: (ctx: never) => unknown, extra = {}) =>
      new Hono()
        .post('*', buildHandler({ stream: { fn: fn as never, ...extra } }))
        .request('/foo', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream;q=0.9',
          },
          body: JSON.stringify({
            module: 'pages/test.server',
            action: 'stream',
            payload: {},
          }),
        });

    it.each([
      [
        'generator',
        async function* () {
          yield 1;
        },
      ],
      [
        'ReadableStream',
        () =>
          new ReadableStream({
            start(controller) {
              controller.enqueue(1);
              controller.close();
            },
          }),
      ],
    ])(
      'carries headers and cookies set on the context (%s)',
      async (_, source) => {
        const res = await stream(async () => source(), {
          use: [
            defineServerMiddleware<'action'>(async (ctx, next) => {
              ctx.c.header('X-Trace', 'abc');
              ctx.c.header('Set-Cookie', 'a=1', { append: true });
              ctx.c.header('Set-Cookie', 'b=2', { append: true });
              await next();
            }),
          ],
        });
        expect(res.headers.get('Content-Type')).toContain('text/event-stream');
        expect(res.headers.get('X-Trace')).toBe('abc');
        expect(res.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
        expect(await res.text()).toBe('data: 1\n\n');
      }
    );

    it.each([
      [
        'a thrown deny',
        () => deny(409, 'Seat taken', { data: { seat: 4 } }),
        {
          __outcome: 'deny',
          status: 409,
          message: 'Seat taken',
          data: { seat: 4 },
        },
      ],
      [
        'a thrown redirect',
        () => redirect('/login'),
        {
          __outcome: 'redirect',
          to: '/login',
          status: 302,
        },
      ],
      [
        'a thrown timeout',
        () => ({ __outcome: 'timeout', timeoutMs: 50 }),
        {
          __outcome: 'timeout',
          timeoutMs: 50,
        },
      ],
    ])(
      'sends %s as the envelope a JSON response carries',
      async (_, outcome, envelope) => {
        const res = await stream(async function* () {
          yield 1;
          throw outcome();
        });
        const frames = (await res.text()).trim().split('\n\n');
        expect(frames[1]).toMatch(/^event: error\n/);
        expect(JSON.parse(frames[1].split('data: ')[1])).toEqual(envelope);
      }
    );

    it('treats a deny the generator returns as one it throws', async () => {
      const res = await stream(async function* () {
        yield 1;
        return deny(403, 'No more');
      });
      const text = await res.text();
      expect(text).toContain('event: error');
      expect(text).not.toContain('event: result');
      expect(text).toContain('"__outcome":"deny"');
    });
  });

  describe('error masking and the dev deny() hint', () => {
    const postSubmit = (handler: ReturnType<typeof pageActionsHandler>) =>
      new Hono().post('*', handler).request('/foo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          module: 'pages/test.server',
          action: 'submit',
          payload: { x: 1 },
        }),
      });

    it('masks a thrown non-outcome error as Action failed by default (production)', async () => {
      const handler = buildHandler({
        submit: async () => {
          throw new Error('DB error: connection refused at 10.0.0.5');
        },
      });
      const res = await postSubmit(handler);
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({ __outcome: 'error', message: 'Action failed' });
    });

    it('passes the thrown error message through when dev: true', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const handler = buildHandler(
          {
            submit: async () => {
              throw new Error('DB error: hostname leaked');
            },
          },
          undefined,
          { dev: true }
        );
        const res = await postSubmit(handler);
        expect(res.status).toBe(500);
        const body = await res.json();
        expect(body).toEqual({
          __outcome: 'error',
          message: 'DB error: hostname leaked',
        });
      } finally {
        warn.mockRestore();
      }
    });

    it('hints at deny(status, message) on the console when dev: true', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const handler = buildHandler(
          {
            submit: async () => {
              throw new Error('email is required');
            },
          },
          undefined,
          { dev: true }
        );
        await postSubmit(handler);
        const hints = warn.mock.calls.filter((call) =>
          String(call[0]).includes('deny(status, message)')
        );
        expect(hints).toHaveLength(1);
        expect(String(hints[0]![0])).toContain('pages/test.server::submit');
        expect(String(hints[0]![0])).toContain('email is required');
      } finally {
        warn.mockRestore();
      }
    });

    it('does not hint on the console in production (dev omitted)', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const handler = buildHandler({
          submit: async () => {
            throw new Error('boom');
          },
        });
        await postSubmit(handler);
        const hints = warn.mock.calls.filter((call) =>
          String(call[0]).includes('deny(status, message)')
        );
        expect(hints).toHaveLength(0);
      } finally {
        warn.mockRestore();
      }
    });

    it('includes the resolver error detail in the fail-closed message only when dev: true', async () => {
      const byPattern = async () => {
        throw new Error('resolver boom: internal path /srv/gates.ts');
      };
      const routeBound = {
        submit: {
          fn: async () => ({ ok: true }),
          routeId: '/foo/:id',
        },
      };
      const prodRes = await postSubmit(buildHandler(routeBound, { byPattern }));
      expect(prodRes.status).toBe(500);
      const prodBody = await readErrorBody(prodRes);
      expect(prodBody.message).toBe(
        "Route-bound action '/foo/:id' could not compose its middleware chain"
      );
      const devRes = await postSubmit(
        buildHandler(routeBound, { byPattern }, { dev: true })
      );
      const devBody = await readErrorBody(devRes);
      expect(devBody.message).toContain(
        'resolver boom: internal path /srv/gates.ts'
      );
    });

    it('fails closed inside the handler when a bare action has an unclassifiable app-level `use`', async () => {
      // A bare action gets no page tier, but the app-level and unit-level
      // layers still apply to it. An entry the framework cannot classify makes
      // composition throw for those layers too, and the throw must become the
      // handler's own 500 envelope (plus onError) rather than escaping to
      // Hono's default error handler.
      const onError = vi.fn();
      const gate = defineServerMiddleware<'action'>(async (_c, next) => {
        await next();
      });
      const actionFn = vi.fn().mockResolvedValue({ ok: true });
      // AppConfig['use'] cannot express an invalid entry, which is the point of
      // the test (a bad import lands as `undefined` at runtime); go through
      // `unknown` to build one.
      const appConfig = { use: [gate, undefined] } as unknown as AppConfig;
      const res = await postSubmit(
        buildHandler({ submit: actionFn }, undefined, {
          dev: true,
          appConfig,
          onError,
        })
      );

      expect(res.status).toBe(500);
      expect(actionFn).not.toHaveBeenCalled();
      const body = await readErrorBody(res);
      // Named as the bare action it is, not as a page-use resolver failure.
      expect(body.message).toContain(
        "Action 'pages/test.server.submit' could not compose its middleware chain"
      );
      expect(body.message).toContain('Invalid `use` entry at index 1');
      expect(onError).toHaveBeenCalledOnce();
      expect(onError).toHaveBeenCalledWith(expect.any(Error), {
        module: 'pages/test.server',
        action: 'submit',
        routeId: undefined,
      });
    });
  });

  // A guard that reports the action-scope location it received, so a test can
  // assert exactly what the framework populated (denies 400 with the location
  // serialized as JSON).
  const locationReporter = () =>
    defineServerMiddleware<'action'>(async (ctx) => {
      throw deny(400, JSON.stringify(ctx.location ?? null));
    });

  const postAction = (
    handler: ReturnType<typeof buildHandler>,
    url: string,
    action = 'submit'
  ) =>
    new Hono().post('*', handler).request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action,
        payload: {},
      }),
    });

  it('populates a route-authoritative location for a route-bound action', async () => {
    const handler = buildHandler(
      {
        submit: {
          fn: async () => ({ ok: true }),
          routeId: '/projects/:projectId',
        },
      },
      { byPattern: async () => [locationReporter()] }
    );
    const res = await postAction(handler, '/projects/p1');
    expect(res.status).toBe(400);
    const loc = JSON.parse((await readErrorBody(res)).message);
    expect(loc.path).toBe('/projects/p1');
    expect(loc.pathParams).toEqual({ projectId: 'p1' });
  });

  it('gives a bare action no location', async () => {
    const handler = buildHandler({
      submit: { fn: async () => ({ ok: true }), use: [locationReporter()] },
    });
    const res = await postAction(handler, '/projects/p1');
    expect(res.status).toBe(400);
    expect(JSON.parse((await readErrorBody(res)).message)).toBeNull();
  });

  it('denies a route-bound action whose URL does not match its pattern (403)', async () => {
    const handler = buildHandler(
      {
        submit: {
          fn: async () => ({ ok: true }),
          routeId: '/projects/:projectId',
        },
      },
      { byPattern: async () => [] }
    );
    const res = await postAction(handler, '/totally/unrelated');
    expect(res.status).toBe(403);
  });

  it("runs a subtree-bound action, and its guards, from the subtree's index page", async () => {
    const handler = buildHandler(
      {
        submit: {
          fn: async () => ({ ok: true }),
          routeId: '/projects/:projectId/*',
        },
      },
      {
        byPattern: async () => [
          defineServerMiddleware<'action'>(async (ctx, next) => {
            if (ctx.location?.pathParams.projectId === 'legacy')
              throw deny(410, 'archived');
            await next();
          }),
        ],
      }
    );
    expect((await postAction(handler, '/projects/p1')).status).toBe(200);
    expect((await postAction(handler, '/projects/legacy')).status).toBe(410);
    expect((await postAction(handler, '/projects')).status).toBe(403);
  });

  it('lets a route-node guard gate a route-bound action by its route params', async () => {
    const archivedGuard = defineServerMiddleware<'action'>(
      async (ctx, next) => {
        if (ctx.location?.pathParams.projectId === 'legacy')
          throw deny(403, 'archived');
        await next();
      }
    );
    const handler = buildHandler(
      {
        mutate: {
          fn: async () => ({ ok: true }),
          routeId: '/projects/:projectId',
        },
      },
      { byPattern: async () => [archivedGuard] }
    );
    expect(
      (await postAction(handler, '/projects/legacy', 'mutate')).status
    ).toBe(403);
    expect(
      (await postAction(handler, '/projects/active', 'mutate')).status
    ).toBe(200);
  });

  describe('request scope seeding', () => {
    // getRequestHonoContext() throws when a request scope is active but was
    // never seeded with { honoContext }. Both scope entries in this handler
    // (the action chain and the deny re-render) must seed it like the other
    // runRequestScope call sites do.
    const post = (handler: MiddlewareHandler, accept: string) =>
      new Hono().post('*', handler).request('/foo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: accept,
        },
        body: JSON.stringify({
          module: 'pages/test.server',
          action: 'submit',
          payload: {},
        }),
      });

    it('seeds honoContext for the action chain', async () => {
      let seen: unknown;
      const handler = buildHandler({
        submit: async () => {
          seen = getRequestHonoContext();
          return { ok: true };
        },
      });
      const res = await post(handler, 'application/json');
      expect(res.status).toBe(200);
      expect(seen).toBeDefined();
    });

    it('seeds honoContext for the deny re-render', async () => {
      let seen: unknown;
      const handler = pageActionsHandler({
        resolverByPath: async () =>
          new Map([
            [
              'submit',
              {
                fn: async () => {
                  throw deny(422, 'bad');
                },
                use: [],
                moduleKey: 'pages/test.server',
              },
            ],
          ]),
        resolvePageUseByPattern: async () => [],
        renderPage: (async (c: { html: (s: string) => unknown }) => {
          seen = getRequestHonoContext();
          return c.html('RENDERED');
        }) as never,
        resolvePageNode: () => h('div', null),
        appConfig: { use: [] },
      });
      const res = await post(handler, 'text/html');
      expect(res.status).toBe(422);
      expect(seen).toBeDefined();
    });
  });
});

// Wires a single serverRoute().action fn through pageActionsHandler, with `use`
// entries at the app tier and on the action itself.
function buildTimedApp(
  actionFn: Parameters<RoutelessBinder['action']>[0],
  opts: {
    app?: AppConfig['use'];
    unit?: ReadonlyArray<ReturnType<typeof timeout>>;
  }
) {
  const unit = opts.unit ?? [];
  const action = serverRoute().action(actionFn, { use: unit });
  const handler = pageActionsHandler({
    resolverByPath: async () =>
      new Map([
        [
          'create',
          {
            fn: action as unknown as (
              ctx: unknown,
              payload: unknown
            ) => Promise<unknown>,
            use: unit,
            moduleKey: 'pages/timed',
          },
        ],
      ]),
    resolvePageUseByPattern: async () => [], // no page-level middleware in this fixture
    renderPage: (async () => new Response('', { status: 200 })) as never,
    resolvePageNode: () => null,
    appConfig: { use: opts.app },
  });
  const app = new Hono().post('*', handler);
  return () =>
    app.request('http://localhost/page', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/timed',
        action: 'create',
        payload: {},
      }),
    });
}

describe('pageActionsHandler with timeout()', () => {
  const slow = async () => {
    await new Promise((resolve) => setTimeout(resolve, 80));
    return { ok: true };
  };

  it('answers with a timeout envelope when the action ignores its signal', async () => {
    const res = await buildTimedApp(slow, { unit: [timeout(25)] })();
    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({ __outcome: 'timeout', timeoutMs: 25 });
  });

  it('applies the app limit, and the action can lift it', async () => {
    const app = [timeout(25)];
    expect((await buildTimedApp(slow, { app })()).status).toBe(504);
    expect(
      (await buildTimedApp(slow, { app, unit: [timeout(false)] })()).status
    ).toBe(200);
  });

  it('applies no limit unless the app sets one', async () => {
    expect((await buildTimedApp(slow, {})()).status).toBe(200);
  });

  it('aborts ctx.signal with a TimeoutError DOMException', async () => {
    let reason: unknown;
    await buildTimedApp(
      async ({ signal }) => {
        signal.addEventListener('abort', () => (reason = signal.reason));
        await slow();
      },
      { unit: [timeout(25)] }
    )();
    expect(reason).toBeInstanceOf(DOMException);
    expect(reason).toMatchObject({ name: 'TimeoutError' });
  });
});

describe('pageActionsHandler missing-input-schema dev warning', () => {
  const schemaWarnings = (calls: ReadonlyArray<ReadonlyArray<unknown>>) =>
    calls.filter((call) => String(call[0]).includes('input schema'));

  const postSubmit = (
    handler: ReturnType<typeof pageActionsHandler>,
    payload: unknown
  ) =>
    new Hono().post('*', handler).request('/foo', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        module: 'pages/test.server',
        action: 'submit',
        payload,
      }),
    });

  it('warns once per action when an object payload arrives with no input schema (dev)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const handler = buildHandler(
        { submit: async () => ({ ok: true }) },
        undefined,
        { dev: true }
      );
      await postSubmit(handler, { title: 'a' });
      await postSubmit(handler, { title: 'b' });
      const warnings = schemaWarnings(warn.mock.calls);
      expect(warnings).toHaveLength(1);
      expect(String(warnings[0]![0])).toContain('pages/test.server::submit');
      expect(String(warnings[0]![0])).toContain('{ input: schema }');
    } finally {
      warn.mockRestore();
    }
  });

  it('warns when a string payload arrives with no input schema (dev)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const handler = buildHandler(
        { submit: async () => ({ ok: true }) },
        undefined,
        { dev: true }
      );
      await postSubmit(handler, 'raw-string-payload');
      const warnings = schemaWarnings(warn.mock.calls);
      expect(warnings).toHaveLength(1);
      expect(String(warnings[0]![0])).toContain('pages/test.server::submit');
      // The message describes any unvalidated payload, not just objects.
      expect(String(warnings[0]![0])).not.toContain('object payload');
    } finally {
      warn.mockRestore();
    }
  });

  it('warns when an array payload arrives with no input schema (dev)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const handler = buildHandler(
        { submit: async () => ({ ok: true }) },
        undefined,
        { dev: true }
      );
      await postSubmit(handler, [1, 2, 3]);
      const warnings = schemaWarnings(warn.mock.calls);
      expect(warnings).toHaveLength(1);
      expect(String(warnings[0]![0])).toContain('pages/test.server::submit');
      expect(String(warnings[0]![0])).not.toContain('object payload');
    } finally {
      warn.mockRestore();
    }
  });

  it('does not warn when the action declares an input schema', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const handler = buildHandler(
        { submit: { fn: async () => 'ok', input: coercing } },
        undefined,
        { dev: true }
      );
      await postSubmit(handler, { count: '3' });
      expect(schemaWarnings(warn.mock.calls)).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('does not warn for an empty object payload', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const handler = buildHandler(
        { submit: async () => ({ ok: true }) },
        undefined,
        { dev: true }
      );
      await postSubmit(handler, {});
      expect(schemaWarnings(warn.mock.calls)).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('does not warn for a null or undefined payload', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const handler = buildHandler(
        { submit: async () => ({ ok: true }) },
        undefined,
        { dev: true }
      );
      await postSubmit(handler, null);
      await postSubmit(handler, undefined);
      expect(schemaWarnings(warn.mock.calls)).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('does not warn in production (dev omitted)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const handler = buildHandler({ submit: async () => ({ ok: true }) });
      await postSubmit(handler, { title: 'a' });
      expect(schemaWarnings(warn.mock.calls)).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });
});
