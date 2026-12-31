// @vitest-environment happy-dom
// The fold host behind `.View(render, { initial, reduce })`, over a loader that
// settles to ONE value. The types keep the two apart, but the browser's stub
// cannot, so both sides have to agree: the server bakes no value and the client
// folds the one it fetches.
import { serverRoute } from '../server-route.js';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/preact';
import type { RouteLocation } from '@hono-preact/iso/internal/router';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import prerender from 'preact-iso/prerender';
import { makeLoaderRef } from '../define-loader.js';
import { useLoaderRunner } from '../internal/use-loader-runner.js';
import { Loader } from '../internal/loader.js';
import { env } from '../is-browser.js';

const LOC = {
  path: '/',
  pathParams: {},
  searchParams: {},
} as unknown as RouteLocation;
const originalEnv = env.current;

const accumulate = {
  initial: [] as unknown,
  reduce: (acc: unknown, chunk: unknown) =>
    (acc as number[]).concat(chunk as number),
};

afterEach(() => {
  env.current = originalEnv;
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('single value under a fold host: SSR', () => {
  it('bakes NO value into the envelope', async () => {
    const ref = serverRoute().loader<number>(async () => 41);
    const App = () => (
      <LocationProvider>
        <Loader mode={{ kind: 'fold', ...accumulate }} loader={ref}>
          <p>child</p>
        </Loader>
      </LocationProvider>
    );

    env.current = 'server';
    const { html } = await prerender(<App />);

    // A fold host renders only what its own subscription delivers, so a baked
    // value would contradict the client's first render.
    expect(html).toContain('<p>child</p>');
    expect(html).not.toContain('data-loader');
  });
});

describe('single value under a fold host: client', () => {
  it('projects the StreamState and folds the resolved value through reduce', async () => {
    const ref = makeLoaderRef<number>(async () => 41);
    type Captured = ReturnType<typeof useLoaderRunner<number>>;
    let captured: Captured;

    // Drive the runner directly with the mode `.View` builds, so the
    // assertion is about the projected union itself rather than about what a
    // particular consumer hook narrows it back down to.
    function Probe() {
      captured = useLoaderRunner<number>(ref, LOC, 'acc-probe', {
        kind: 'fold',
        ...accumulate,
      });
      return null;
    }

    render(<Probe />);

    // First render: the streaming lifecycle's cold arm, NOT the single-value
    // `loading` arm that a value host would have produced here.
    if (captured!.view.kind !== 'render') throw new Error('expected render');
    expect(captured!.view.state.status).toBe('connecting');

    // Once the loader settles, the value has been folded through `reduce`: the
    // view carries `[41]`, not the raw `41` a single-value host would surface.
    await waitFor(() => {
      if (captured!.view.kind !== 'render') throw new Error('expected render');
      expect(captured!.view.state.status).toBe('open');
    });
    if (captured!.view.kind !== 'render') throw new Error('expected render');
    expect(captured!.view.state.data).toEqual([41]);
  });
});

// R8, fold-mode half. The aliasing guard `foldStream` got for `useData`
// applies to this engine too: `openFold` resets with
// `session.acc = mode.initial`, so a reducer that mutates its accumulator and
// returns it makes that reset restore an object it has already filled, and the
// next stream folds onto the last one.
describe('single value under a fold host: a mutating reducer is rejected', () => {
  it('surfaces the mutation as a stream error, not a silent duplication', async () => {
    const ref = makeLoaderRef<number>(async () => 41);
    const mutating = {
      initial: [] as unknown,
      reduce: (acc: unknown, chunk: unknown) => {
        (acc as number[]).push(chunk as number);
        return acc;
      },
    };
    type Captured = ReturnType<typeof useLoaderRunner<number>>;
    let captured: Captured;
    function Probe() {
      captured = useLoaderRunner<number>(ref, LOC, 'acc-mutating', {
        kind: 'fold',
        ...mutating,
      });
      return null;
    }

    render(<Probe />);

    // The fold runs in the reader's `open`, whose rejection routes a
    // throw into the loader's own error channel. So the guard surfaces the way
    // any other stream failure does -- in-view, named -- rather than crashing
    // the render or silently duplicating history on the next reconnect.
    await waitFor(() => {
      if (captured!.view.kind !== 'render') throw new Error('expected render');
      expect(captured!.view.state.status).toBe('error');
    });
    if (captured!.view.kind !== 'render') throw new Error('expected render');
    const state = captured!.view.state;
    if (state.status !== 'error') throw new Error('expected error');
    expect(state.error.message).toMatch(/must not mutate its accumulator/);
  });
});

// T2, fold-mode half. The identity-based guard rejected an ordinary filtering
// reducer whose first chunk does not match; only an actual mutation of
// `initial` should be rejected.
describe('single value under a fold host: a filtering reducer is legal', () => {
  it('folds normally when the first chunk is filtered out', async () => {
    const ref = makeLoaderRef<number>(async () => 41);
    const filtering = {
      initial: [] as unknown,
      reduce: (acc: unknown, chunk: unknown) =>
        (chunk as number) % 2 === 0
          ? [...(acc as number[]), chunk as number]
          : acc,
    };
    type Captured = ReturnType<typeof useLoaderRunner<number>>;
    let captured: Captured;
    function Probe() {
      captured = useLoaderRunner<number>(ref, LOC, 'acc-filtering', {
        kind: 'fold',
        ...filtering,
      });
      return null;
    }

    render(<Probe />);

    // Wait for `open`, which is only reached AFTER the chunk has been folded.
    // Waiting on `not.toBe('error')` instead would pass on the FIRST render at
    // `connecting`, before `reduce` has run at all, and so would pass against a
    // guard that rejects every filtering reducer. (It did; the mutation check
    // caught it.)
    await waitFor(() => {
      if (captured!.view.kind !== 'render') throw new Error('expected render');
      expect(captured!.view.state.status).toBe('open');
    });
    if (captured!.view.kind !== 'render') throw new Error('expected render');
    const state = captured!.view.state;
    if (state.status !== 'open') throw new Error('expected open');
    // 41 is odd, so `reduce` returned the `[]` it was handed: the exact shape
    // the old guard mistook for a mutation. The empty fold IS the observation.
    expect(state.data).toEqual([]);
  });
});
