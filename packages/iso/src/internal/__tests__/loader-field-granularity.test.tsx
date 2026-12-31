// @vitest-environment happy-dom
import { serverRoute } from '../../server-route.js';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act, cleanup, waitFor } from '@testing-library/preact';
import { useComputed } from '@preact/signals';
import type { JSX } from 'preact';

import { Loader } from '../loader.js';
import { useReload } from '../../reload-context.js';
import type { RouteLocation } from '@hono-preact/iso/internal/router';

const loc = {
  path: '/',
  pathParams: {},
  searchParams: {},
} as unknown as RouteLocation;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('loader field granularity through <Loader> (signal mode)', () => {
  it('a field change re-renders only the bound field node, not a sibling field', async () => {
    // A loader whose value changes across reloads.
    let n = 1;
    const loader = serverRoute().loader<{ a: number; b: number }>(async () => ({
      a: n,
      b: 100,
    }));

    const titleRenders = vi.fn();
    const otherRenders = vi.fn();
    let doReload: () => void = () => {};

    function TitleField(): JSX.Element {
      titleRenders();
      const state = loader.useData();
      const a = useComputed(() =>
        state.value.status === 'loading' ? 0 : state.value.data.a
      );
      return <p data-testid="a">{a.value}</p>;
    }
    function OtherField(): JSX.Element {
      otherRenders();
      const state = loader.useData();
      const b = useComputed(() =>
        state.value.status === 'loading' ? 0 : state.value.data.b
      );
      return <p data-testid="b">{b.value}</p>;
    }
    function ReloadButton(): JSX.Element {
      doReload = useReload().reload;
      return <span />;
    }

    render(
      <Loader mode={{ kind: 'single' }} loader={loader} location={loc}>
        <TitleField />
        <OtherField />
        <ReloadButton />
      </Loader>
    );

    // The direct-fn dispatch path resolves through a dynamic import (kept off
    // client bundles), a real task turn rather than a single microtask, so the
    // settle wait must poll (as the rest of this suite does) rather than await
    // one `Promise.resolve()` tick.
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('1'));
    expect(screen.getByTestId('b').textContent).toBe('100');
    const otherBefore = otherRenders.mock.calls.length;

    // Change only field `a`, then reload.
    n = 2;
    act(() => {
      doReload();
    });

    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('2'));
    // `b` is unchanged; its bound component must NOT have re-rendered from the
    // field-`a` change (it subscribed only to `b`'s projection).
    expect(screen.getByTestId('b').textContent).toBe('100');
    expect(otherRenders.mock.calls.length).toBe(otherBefore);
  });
});
