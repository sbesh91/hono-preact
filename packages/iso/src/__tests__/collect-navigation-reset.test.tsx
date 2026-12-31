// @vitest-environment happy-dom
// Collect-mode retains its chunks across a resubscribe on purpose: a failed
// reconnect must not take the user's fold with it. But `subscribeCollect` runs
// for a NAVIGATION too, and there retaining is wrong: `/stock/AAPL` ->
// `/stock/MSFT` kept serving AAPL's chunks, labelled `reconnecting`, until
// MSFT's first chunk landed, which for a quiet stream is indefinitely.
//
// Fold-mode never had this, because `subscribeFold` reseeds `session.acc =
// mode.initial` on every subscribe. The two streaming modes disagreed, which is
// the recurring shape of defects in this data layer: one branch carries a reset
// the other does not.
import { serverRoute } from '../server-route.js';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/preact';

import { useLoaderRunner } from '../internal/use-loader-runner.js';
import { resolveLoaderMode } from '../internal/loader-mode.js';
import type { RouteLocation } from '@hono-preact/iso/internal/router';

afterEach(cleanup);

const COLLECT = resolveLoaderMode(undefined, true);
const locFor = (path: string) =>
  ({ path, pathParams: {}, searchParams: {} }) as unknown as RouteLocation;

describe('a collect host that navigates to a new target', () => {
  it('drops the previous location’s retained chunks', async () => {
    // Never ends, and yields only for the first location, so a retained chunk
    // from AAPL would sit on screen forever under the defect.
    const ref = serverRoute().loader<string>(async function* (ctx) {
      const path = (ctx as unknown as { location?: { path?: string } }).location
        ?.path;
      if (path === '/stock/AAPL') yield 'AAPL-1';
      await new Promise(() => {});
    });

    type Captured = ReturnType<typeof useLoaderRunner<string>>;
    let captured: Captured;
    function Probe({ path }: { path: string }) {
      captured = useLoaderRunner<string>(
        ref as never,
        locFor(path),
        'collect-nav',
        COLLECT
      );
      return null;
    }

    const { rerender } = render(<Probe path="/stock/AAPL" />);

    await waitFor(() => {
      expect(captured!.collect!.run.value.length).toBe(1);
    });
    expect(captured!.collect!.run.value.chunks[0]).toBe('AAPL-1');

    rerender(<Probe path="/stock/MSFT" />);

    // The new target has produced nothing, so a consumer must see an empty,
    // cold run rather than AAPL's chunk dressed as a reconnect.
    expect(captured!.collect!.run.value.length).toBe(0);
    expect(captured!.collect!.run.value.chunks).toHaveLength(0);
    expect(captured!.collect!.run.value.status).toBe('connecting');
  });
});

// A stream still connecting when its host navigates is aborted, and its first
// chunk can arrive after that. It belongs to the old target: it must not enter
// the new target's run, and the host must stay able to reconnect.
describe('a streaming host whose connecting stream is interrupted by a navigation', () => {
  /** A streaming loader whose Nth call yields once `release[N]` is called. */
  function gatedStream() {
    const release: Array<(chunk: string) => void> = [];
    const ref = serverRoute().loader<string>(async function* () {
      yield await new Promise<string>((r) => {
        release.push(r);
      });
      await new Promise(() => {});
    });
    return { ref, release };
  }
  const settle = () => new Promise((r) => setTimeout(r, 20));

  it('collect: the old target’s late first chunk never enters the new run', async () => {
    const { ref, release } = gatedStream();
    type Captured = ReturnType<typeof useLoaderRunner<string>>;
    let captured: Captured;
    function Probe({ path }: { path: string }) {
      captured = useLoaderRunner<string>(
        ref as never,
        locFor(path),
        'collect-interrupt',
        COLLECT
      );
      return null;
    }

    const { rerender } = render(<Probe path="/stock/AAPL" />);
    await waitFor(() => expect(release).toHaveLength(1));
    rerender(<Probe path="/stock/MSFT" />);
    await waitFor(() => expect(release).toHaveLength(2));

    release[0]('AAPL-late');
    await settle();
    expect(captured!.collect!.run.value.length).toBe(0);
    expect(captured!.collect!.run.value.status).toBe('connecting');

    release[1]('MSFT-1');
    await waitFor(() =>
      expect(captured!.collect!.run.value.chunks).toEqual(['MSFT-1'])
    );

    // Not queued behind the interrupted connect, which never settles.
    captured!.reload();
    await waitFor(() => expect(release).toHaveLength(3));
  });

  it('fold: the old target’s late first chunk never enters the new fold', async () => {
    const { ref, release } = gatedStream();
    const FOLD = resolveLoaderMode(
      {
        initial: [] as string[],
        reduce: (acc, c) => (Array.isArray(acc) ? [...acc, c] : [c]),
      },
      true
    );
    type Captured = ReturnType<typeof useLoaderRunner<string[]>>;
    let captured: Captured;
    const folded = (): unknown =>
      captured!.view.kind === 'render' && 'data' in captured!.view.state
        ? captured!.view.state.data
        : undefined;
    function Probe({ path }: { path: string }) {
      captured = useLoaderRunner<string[]>(
        ref as never,
        locFor(path),
        'fold-interrupt',
        FOLD
      );
      return null;
    }

    const { rerender } = render(<Probe path="/stock/AAPL" />);
    await waitFor(() => expect(release).toHaveLength(1));
    rerender(<Probe path="/stock/MSFT" />);
    await waitFor(() => expect(release).toHaveLength(2));

    release[0]('AAPL-late');
    await settle();
    expect(folded()).toBeUndefined();

    release[1]('MSFT-1');
    await waitFor(() => expect(folded()).toEqual(['MSFT-1']));

    captured!.reload();
    await waitFor(() => expect(release).toHaveLength(3));
  });
});
