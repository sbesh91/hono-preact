// @vitest-environment happy-dom
import { describe, it, expect, afterEach } from 'vitest';
import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { render, cleanup, act } from '@testing-library/preact';
import { signal } from '@preact/signals';
import { ViewRenderer, type ViewState } from '../view-renderer.js';
import {
  isLoaderState,
  type LoaderState,
  type StreamState,
} from '../../loader-state.js';
import { LoaderDataContext, type LoaderData } from '../contexts.js';

afterEach(() => {
  cleanup();
});

// Mounts `ViewRenderer` under a `LoaderDataContext` already carrying the
// PROJECTED union (the projection now happens once in `loader.tsx`, not here).
// The context channel is a signal, so the state goes in as one here too.
// ViewRenderer's job is to read that union and hand it to the render fn as the
// first argument, with the consumer's own props as a separate second argument,
// so these assert both arrive unmerged.
function renderViewRenderer(
  state: LoaderState<unknown> | StreamState<unknown>,
  renderFn: (
    state: ViewState,
    props: Record<string, unknown>
  ) => ComponentChildren,
  props: Record<string, unknown> = {},
  fold = !isLoaderState(state)
) {
  render(
    h(
      LoaderDataContext.Provider,
      { value: signal<LoaderData>(state) },
      h(ViewRenderer, { props, render: renderFn, fold })
    )
  );
}

describe('ViewRenderer', () => {
  it('passes a single-value LoaderState through to the render fn', () => {
    const seen: ViewState[] = [];
    renderViewRenderer({ status: 'success', data: { title: 'Dune' } }, (s) => {
      seen.push(s);
      return null;
    });
    expect(seen[0]).toEqual({ status: 'success', data: { title: 'Dune' } });
  });

  it('passes a StreamState (connecting) through to the render fn', () => {
    const seen: ViewState[] = [];
    renderViewRenderer({ status: 'connecting' }, (s) => {
      seen.push(s);
      return null;
    });
    expect(seen[0]).toEqual({ status: 'connecting' });
  });

  it('passes the single-value loading arm through', () => {
    const seen: ViewState[] = [];
    renderViewRenderer({ status: 'loading' }, (s) => {
      seen.push(s);
      return null;
    });
    expect(seen[0]).toEqual({ status: 'loading' });
  });

  it('passes the revalidating arm through', () => {
    const seen: ViewState[] = [];
    renderViewRenderer(
      { status: 'revalidating', data: { title: 'Dune' } },
      (s) => {
        seen.push(s);
        return null;
      }
    );
    expect(seen[0]).toEqual({
      status: 'revalidating',
      data: { title: 'Dune' },
    });
  });

  it('passes the streaming open arm through', () => {
    const seen: ViewState[] = [];
    renderViewRenderer({ status: 'open', data: { count: 2 } }, (s) => {
      seen.push(s);
      return null;
    });
    expect(seen[0]).toEqual({ status: 'open', data: { count: 2 } });
  });

  it('passes the error arm through', () => {
    const err = new Error('loader failed');
    const seen: ViewState[] = [];
    renderViewRenderer(
      { status: 'error', error: err, data: { title: 'Dune' } },
      (s) => {
        seen.push(s);
        return null;
      }
    );
    expect(seen[0]).toEqual({
      status: 'error',
      error: err,
      data: { title: 'Dune' },
    });
  });

  it('passes the consumer props as a separate second argument, unmerged', () => {
    const seenState: ViewState[] = [];
    const seenProps: Record<string, unknown>[] = [];
    renderViewRenderer(
      { status: 'success', data: { title: 'Dune' } },
      (s, p) => {
        seenState.push(s);
        seenProps.push(p);
        return null;
      },
      { extra: 'x' }
    );
    expect(seenState[0]).toEqual({
      status: 'success',
      data: { title: 'Dune' },
    });
    expect(seenProps[0]).toEqual({ extra: 'x' });
  });

  it('re-renders the render fn when the context signal changes (the read subscribes)', () => {
    // The channel is a signal and `ViewRenderer` reads `.value`, so a write to
    // the cell reaches the render function on its own. Nothing re-provides the
    // context here, so a non-subscribing read would leave `seen` at one entry.
    const cell = signal<LoaderData>({ status: 'loading' });
    const seen: ViewState[] = [];
    render(
      h(
        LoaderDataContext.Provider,
        { value: cell },
        h(ViewRenderer, {
          fold: false,
          props: {},
          render: (s: ViewState) => {
            seen.push(s);
            return null;
          },
        })
      )
    );
    expect(seen).toEqual([{ status: 'loading' }]);

    act(() => {
      cell.value = { status: 'success', data: { title: 'Dune' } };
    });
    expect(seen.at(-1)).toEqual({ status: 'success', data: { title: 'Dune' } });
  });

  it('throws when rendered outside a Loader (no context)', () => {
    expect(() =>
      render(h(ViewRenderer, { fold: false, props: {}, render: () => null }))
    ).toThrow(/loader\.View/);
  });
});
