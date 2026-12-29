// @vitest-environment happy-dom
//
// A reactive input captured wrong: a value that can change is read into a
// `useComputed` closure, which only re-evaluates when a TRACKED signal moves, so
// the change is never seen. `useOptimistic`'s `base` and `apply`, and
// `useFormStatus`'s `stub`, have the same shape.
import { describe, it, expect, afterEach } from 'vitest';
import { render, act, cleanup, screen } from '@testing-library/preact';
import { ActionResultContext } from '../action-result-context.js';
import { useActionResult } from '../use-action-result.js';
import type { ActionResultContextValue } from '../action-result-context.js';

afterEach(cleanup);

// The SSR context carries the action's identity alongside the outcome, so the
// hook can tell whether a result belongs to the stub the caller passed.
const deny = (message: string): ActionResultContextValue => ({
  module: 'm',
  action: 'a',
  kind: 'deny',
  status: 422,
  message,
  submittedPayload: {},
});

describe('useActionResult tracks the ActionResultContext value', () => {
  it('picks up a provider value change', async () => {
    function Read() {
      const r = useActionResult().value;
      return <p data-testid="msg">{r?.kind === 'deny' ? r.message : 'none'}</p>;
    }
    const { rerender } = render(
      <ActionResultContext.Provider value={deny('FIRST')}>
        <Read />
      </ActionResultContext.Provider>
    );
    expect(screen.getByTestId('msg').textContent).toBe('FIRST');

    // `ActionResultContext` is a PUBLIC export, so an app can provide it on the
    // client and update it. The hook must follow.
    await act(async () => {
      rerender(
        <ActionResultContext.Provider value={deny('SECOND')}>
          <Read />
        </ActionResultContext.Provider>
      );
    });
    expect(screen.getByTestId('msg').textContent).toBe('SECOND');
  });
});
