// @vitest-environment happy-dom
// Every way an action can end, started once through `mutate` and once through
// `<Form>`. Both must report the same thing to the same callbacks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/preact';
import { useAction } from '../action.js';
import { makeLoaderRef } from '../define-loader.js';
import { Form } from '../form.js';
import { useActionResult } from '../use-action-result.js';
import {
  answers,
  holdRequests,
  settle,
  uniqueStub,
  type SentRequest,
} from './submission-harness.js';

type Payload = { title: string };
let sent: SentRequest[];

beforeEach(() => {
  sent = holdRequests();
  vi.spyOn(window.location, 'assign').mockImplementation(() => {});
  vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function run(route: 'mutate' | 'form', outcome: keyof typeof answers) {
  const stub = uniqueStub<Payload>();
  const loader = makeLoaderRef(async () => 1);
  const invalidate = vi.spyOn(loader, 'invalidate');
  const onSuccess = vi.fn();
  const onError = vi.fn();
  let action!: ReturnType<typeof useAction<Payload, { id: number }>>;
  let stored: unknown;

  function Page() {
    action = useAction(stub, {
      invalidate: { clear: [loader] },
      onSuccess,
      onError,
    });
    stored = useActionResult(stub).value;
    return (
      <Form action={action}>
        <input name="title" value="a" />
      </Form>
    );
  }
  const { container } = render(<Page />);

  await act(() => {
    if (route === 'mutate') void action.mutate({ title: 'a' });
    else fireEvent.submit(container.querySelector('form')!);
  });
  await waitFor(() => expect(sent).toHaveLength(1));
  const pendingWhileRunning = action.pending;
  await sent[0]!.answer(answers[outcome]());
  await waitFor(() => expect(action.pending).toBe(false));
  await settle();

  return {
    pendingWhileRunning,
    data: action.data,
    error: action.error?.message ?? null,
    stored,
    succeeded: onSuccess.mock.calls,
    failed: onError.mock.calls,
    invalidated: invalidate.mock.calls.length,
    reloaded: vi.mocked(window.location.reload).mock.calls.length,
  };
}

const payload = { title: 'a' };
const failure = (kind: 'deny' | 'error', message: unknown) => ({
  data: null,
  error: message,
  succeeded: [],
  failed: [
    [
      kind === 'deny'
        ? { ok: false, kind, deny: { status: 422, message } }
        : { ok: false, kind, error: expect.objectContaining({ message }) },
      payload,
    ],
  ],
  invalidated: 0,
});
const expected = {
  success: {
    data: { id: 1 },
    error: null,
    succeeded: [[{ id: 1 }, payload]],
    failed: [],
    invalidated: 1,
  },
  emptyStream: {
    data: null,
    error: null,
    succeeded: [],
    failed: [],
    invalidated: 1,
  },
  redirect: {
    data: null,
    error: null,
    succeeded: [],
    failed: [],
    invalidated: 0,
  },
  crossOriginRedirect: failure(
    'error',
    expect.stringContaining('cross-origin')
  ),
  deny: failure('deny', 'nope'),
  error: failure('error', 'boom'),
  timeout: failure('error', expect.stringContaining('timed out')),
  malformed: failure('error', expect.stringContaining('Malformed')),
} satisfies Record<keyof typeof answers, object>;

describe('mutate and <Form> report the same outcome', () => {
  for (const outcome of Object.keys(answers) as (keyof typeof answers)[]) {
    it(outcome, async () => {
      const viaMutate = await run('mutate', outcome);
      cleanup();
      sent.length = 0;
      const viaForm = await run('form', outcome);
      expect(viaMutate).toMatchObject({
        ...expected[outcome],
        pendingWhileRunning: true,
        reloaded: 0,
      });
      expect(viaForm).toEqual(viaMutate);
    });
  }
});
