// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { Hono } from 'hono';
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { render, screen, act, cleanup, waitFor } from '@testing-library/preact';
import { z } from 'zod';
import {
  defineServerMiddleware,
  prefetch,
  serverRoute,
  useReload,
  type AnyLoaderRef,
  type LoaderRef,
  type ServerMiddleware,
} from '@hono-preact/iso';
import { Loader } from '@hono-preact/iso/internal';
import {
  __$createLoaderStub_hpiso as createLoaderStub,
  env,
} from '@hono-preact/iso/internal/runtime';
import { loadersHandler } from '../loaders-handler.js';

// The browser's refetch decision, end to end: the real loader handler behind
// `fetch`, and the client stub the Vite plugin emits in front of it.

type Query = Record<string, string>;
const at = (searchParams: Query) => ({
  path: '/list',
  pathParams: {},
  searchParams,
});
const route = serverRoute('/list');

/** The query string of every request, and what each response said it read. */
let requests: string[] = [];
let reads: (string | null)[] = [];
/** Holds a request back, so a test can navigate while it is in flight. */
let hold: (query: Query) => Promise<unknown> = async () => {};
let served = 0;

/**
 * Serve `loader`, and return the browser's ref to it. As in an app, the stub
 * the browser runs is typed by the loader it stands in for.
 */
function serve<Ref extends AnyLoaderRef>(
  loader: Ref,
  pageUse: ServerMiddleware[] = []
): Ref {
  const key = `list-${served++}`;
  const app = new Hono().post(
    '/__loaders',
    loadersHandler(
      { './list.server.ts': { __moduleKey: key, serverLoaders: { loader } } },
      { resolvePageUse: async () => pageUse }
    )
  );
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const query: Query = JSON.parse(String(init.body)).location.searchParams;
    requests.push(new URLSearchParams(query).toString());
    await hold(query);
    const res = await app.request(url, init);
    reads.push(res.headers.get('X-HP-Search'));
    return res;
  });
  return createLoaderStub({
    __moduleKey: key,
    __loaderName: 'loader',
  }) as AnyLoaderRef as Ref;
}

/** Mount a page around `loader` at `query`; `go` is a navigation that only moves the query. */
function mount<T, Live extends boolean>(
  ref: LoaderRef<T, Live>,
  query: Query,
  children: ComponentChildren
) {
  let navigate: (next: Query) => void = () => {};
  const Page = () => {
    const [current, setCurrent] = useState(query);
    navigate = setCurrent;
    return (
      <Loader
        loader={ref}
        location={at(current)}
        mode={{ kind: 'value' }}
        errorFallback={() => <p data-testid="out">failed</p>}
      >
        {children}
      </Loader>
    );
  };
  render(<Page />);
  return { go: (next: Query) => act(async () => navigate(next)) };
}

/** {@link mount}, with a child that shows the loader's value. */
function open<T>(ref: LoaderRef<T>, query: Query) {
  return mount(ref, query, <Shown loader={ref} />);
}

let seen: string[] = [];
let reload: () => void = () => {};
function Shown<T>({ loader }: { loader: LoaderRef<T> }) {
  const state = loader.useData().value;
  reload = useReload().reload;
  const text = state.data === undefined ? state.status : String(state.data);
  seen.push(text);
  return <p data-testid="out">{text}</p>;
}

const shows = (text: string) =>
  waitFor(() => expect(screen.getByTestId('out').textContent).toBe(text));
/** Long enough for a request this navigation should not have made to land. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 30)));

const originalEnv = env.current;
beforeEach(() => {
  env.current = 'browser';
  requests = [];
  reads = [];
  seen = [];
  hold = async () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  env.current = originalEnv;
});

describe('a loader refetches for the search params it read', () => {
  it('ignores a param the loader did not read', async () => {
    const page = open(
      serve(
        route.loader(async ({ location }) => `p${location.searchParams.page}`)
      ),
      { page: '1' }
    );
    await shows('p1');
    seen = [];

    await page.go({ page: '1', tab: 'x' });
    await settle();
    expect(requests).toEqual(['page=1']);
    expect(seen).not.toContain('loading');

    await page.go({ page: '2', tab: 'x' });
    await shows('p2');
    expect(requests).toEqual(['page=1', 'page=2&tab=x']);
    expect(reads).toEqual(['page', 'page']);
  });

  it('counts the params a schema reads, present or not', async () => {
    const page = open(
      serve(
        route.loader(async ({ location }) => location.searchParams.genre, {
          searchSchema: z.object({
            page: z.coerce.number().default(1),
            genre: z.string().default('any'),
          }),
        })
      ),
      {}
    );
    await shows('any');
    await page.go({ tab: 'x' });
    await settle();
    expect(requests).toHaveLength(1);
    await page.go({ tab: 'x', genre: 'drama' });
    await shows('drama');
  });

  it('depends on every param once the loader lists them', async () => {
    const page = open(
      serve(
        route.loader(async ({ location }) =>
          Object.keys(location.searchParams).join()
        )
      ),
      { a: '1' }
    );
    await shows('a');
    await page.go({ a: '1', b: '2' });
    await shows('a,b');
    expect(reads).toEqual(['*', '*']);
  });

  it('follows a loader that reads a param only in one branch', async () => {
    const page = open(
      serve(
        route.loader(async ({ location: { searchParams } }) =>
          searchParams.tab === 'list' ? `list${searchParams.page}` : 'home'
        )
      ),
      { tab: 'home', page: '1' }
    );
    await shows('home');
    await page.go({ tab: 'home', page: '2' });
    await settle();
    expect(requests).toHaveLength(1);
    await page.go({ tab: 'list', page: '2' });
    await shows('list2');
    await page.go({ tab: 'list', page: '3' });
    await shows('list3');
  });

  it('counts what a page middleware reads', async () => {
    const team = defineServerMiddleware(async (ctx, next) => {
      ctx.c.header('x-team', ctx.location?.searchParams.team ?? '');
      await next();
    });
    let version = 0;
    const page = open(
      serve(
        route.loader(async () => `v${++version}`),
        [team]
      ),
      { team: 'a' }
    );
    await shows('v1');
    await page.go({ team: 'b' });
    await shows('v2');
    expect(reads).toEqual(['team', 'team']);
  });

  it('recovers from a failed schema when the param it rejected changes', async () => {
    const page = open(
      serve(
        route.loader(async ({ location }) => location.searchParams.page, {
          searchSchema: z.object({ page: z.coerce.number() }),
        })
      ),
      { page: 'abc' }
    );
    await shows('failed');
    await page.go({ page: 'abc', tab: 'x' });
    await settle();
    expect(requests).toHaveLength(1);
    await page.go({ page: '2' });
    await shows('2');
  });

  it('recovers from a loader that threw when a param it read changes', async () => {
    const page = open(
      serve(
        route.loader(async ({ location: { searchParams } }) => {
          if (searchParams.id === 'bad') throw new Error('no such id');
          return `id ${searchParams.id}`;
        })
      ),
      { id: 'bad' }
    );
    await shows('failed');
    await page.go({ id: 'bad', tab: 'x' });
    await settle();
    expect(requests).toHaveLength(1);
    await page.go({ id: 'good' });
    await shows('id good');
  });
});

describe('a navigation while a request is in flight', () => {
  it('never shows the answer for a query the page has left', async () => {
    const page = open(
      serve(
        route.loader(async ({ location: { searchParams } }) =>
          searchParams.tab === 'list' ? `list${searchParams.page}` : 'home'
        )
      ),
      { tab: 'home', page: '1' }
    );
    await shows('home');
    hold = (query) =>
      new Promise((r) => setTimeout(r, query.page === '2' ? 40 : 5));
    await page.go({ tab: 'list', page: '2' });
    await page.go({ tab: 'list', page: '3' });
    await shows('list3');
    await act(() => new Promise<void>((r) => setTimeout(r, 60)));
    await shows('list3');
    expect(seen).not.toContain('list2');
  });

  it('refetches when the new answer read a param the old one did not', async () => {
    let listing = false;
    const ref = serve(
      route.loader(async ({ location }) =>
        listing ? `list${location.searchParams.page}` : 'home'
      )
    );
    const page = open(ref, { page: '1' });
    await shows('home');

    listing = true;
    hold = () => new Promise((r) => setTimeout(r, 20));
    await act(async () => reload());
    // The value on screen did not read `page`, so this alone asks for nothing.
    await page.go({ page: '2' });
    expect(requests).toEqual(['page=1', 'page=1']);

    await shows('list2');
    expect(requests).toEqual(['page=1', 'page=1', 'page=2']);
    expect(seen).not.toContain('list1');
  });
});

describe('the browser cache', () => {
  const pageLoader = () =>
    serve(
      route.loader(async ({ location }) => `p${location.searchParams.page}`)
    );

  it('finds a prefetched value by the params it read', async () => {
    const ref = pageLoader();
    await prefetch(ref, { location: at({ page: '2', from: 'link' }) });
    open(ref, { page: '2' });
    expect(seen[0]).toBe('p2');
    await settle();
  });

  it('finds data handed to prefetch only under its exact query', async () => {
    const ref = pageLoader();
    await prefetch(ref, { location: at({ page: '2' }), data: 'given' });
    hold = () => new Promise((r) => setTimeout(r, 5));
    const page = open(ref, { page: '2', tab: 'x' });
    expect(seen).toEqual(['loading']);
    await shows('p2');
    await page.go({ page: '3' });
    await shows('p3');
  });

  it('renders a page already visited without a loading state', async () => {
    const page = open(pageLoader(), { page: '1' });
    await shows('p1');
    await page.go({ page: '2' });
    await shows('p2');
    seen = [];
    await page.go({ page: '1', tab: 'x' });
    await shows('p1');
    expect(seen).not.toContain('loading');
    await settle();
  });

  it('keeps a cached page, and its one refetch, through an unrelated param', async () => {
    const page = open(pageLoader(), { page: '1' });
    await shows('p1');
    await page.go({ page: '2' });
    await shows('p2');
    hold = () => new Promise((r) => setTimeout(r, 20));
    await page.go({ page: '1' });
    await page.go({ page: '1', tab: 'x' });
    await settle();
    expect(requests).toEqual(['page=1', 'page=2', 'page=1']);
  });
});

describe('a streaming loader', () => {
  function Log({ loader }: { loader: LoaderRef<string, true> }) {
    const state = loader.useData([], (all: string[], one: string) => [
      ...all,
      one,
    ]).value;
    return (
      <p data-testid="out">
        {state.status === 'error' ? 'failed' : (state.data ?? []).join('|')}
      </p>
    );
  }

  it('reconnects when a running stream reads a param that has since moved', async () => {
    let resume: () => void = () => {};
    const ref = serve(
      route.loader(async function* ({ location: { searchParams } }) {
        yield `room ${searchParams.room}`;
        await new Promise<void>((r) => (resume = r));
        yield `filter ${searchParams.filter}`;
        await new Promise(() => {});
      })
    );
    const page = mount(ref, { room: '1', filter: 'a' }, <Log loader={ref} />);
    await shows('room 1');

    await page.go({ room: '1', filter: 'b' });
    await settle();
    expect(requests).toHaveLength(1);

    // The open stream now reads `filter`, and would answer for the old one.
    await act(async () => resume());
    await waitFor(() => expect(requests).toHaveLength(2));
    await shows('room 1');
    await act(async () => resume());
    await shows('room 1|filter b');
  });

  it('reconnects out of a failure when the param behind it changes', async () => {
    let resume: () => void = () => {};
    const ref = serve(
      route.loader(async function* ({ location: { searchParams } }) {
        yield 'open';
        await new Promise<void>((r) => (resume = r));
        if (searchParams.filter === 'bad') throw new Error('no such filter');
        yield `filter ${searchParams.filter}`;
      })
    );
    const page = mount(ref, { filter: 'bad' }, <Log loader={ref} />);
    await shows('open');
    await act(async () => resume());
    await shows('failed');

    await page.go({ filter: 'good' });
    await shows('open');
    await act(async () => resume());
    await shows('open|filter good');
  });
});
