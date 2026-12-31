// @vitest-environment happy-dom
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { makeActionRef, useAction } from '../action.js';
import { toInternalActionRef } from '../internal/action-ref.js';

function renderHook(hook: () => void) {
  const Host = () => {
    hook();
    return null;
  };
  render(<Host />, document.createElement('div'));
}

describe('toInternalActionRef', () => {
  it('returns the same server function', () => {
    const ref = makeActionRef(async () => 1, {
      __module: 'pages/movies',
      __action: 'add',
    });
    const internal = toInternalActionRef(ref);
    expect(internal).toBe(ref);
    expect(internal.__module).toBe('pages/movies');
    expect(internal.__action).toBe('add');
  });

  it('returns the same client stub object', () => {
    // What the Vite plugin emits for `serverActions.add` in the browser.
    const stub = {
      __module: 'pages/movies',
      __action: 'add',
      useAction: () => ({
        mutate: async () => ({ ok: true, kind: 'navigated' }) as const,
        pending: false,
        error: null,
        data: null,
      }),
    };
    expect(toInternalActionRef(stub)).toBe(stub);
  });
});

describe('a value that is not an action', () => {
  it('names serverRoute().action when passed to useAction', () => {
    // @ts-expect-error untyped callers can pass anything
    expect(() => renderHook(() => useAction({}))).toThrow(
      /serverRoute\(\)\.action\(\)/
    );
  });
});
