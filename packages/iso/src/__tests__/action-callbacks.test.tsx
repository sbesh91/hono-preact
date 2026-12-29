// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/preact';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  useAction,
  type UseActionOptions,
  type UseActionResult,
} from '../action.js';
import { Form } from '../form.js';
import { useOptimistic } from '../optimistic.js';
import {
  answers,
  holdRequests,
  settle,
  uniqueStub,
  type SentRequest,
} from './submission-harness.js';

type Payload = { title: string };
type Result = { id: number };
let sent: SentRequest[];

beforeEach(() => {
  sent = holdRequests();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A list with one optimistic row per submission, and a form that adds one. */
function renderList(options: UseActionOptions<Payload, Result>) {
  const stub = uniqueStub<Payload>();
  let action!: UseActionResult<Payload, Result>;
  let rows: readonly string[] = [];
  function List() {
    action = useAction(stub, options);
    rows = useOptimistic(action, ['saved'], (list, payload) => [
      ...list,
      payload.title,
    ]).value;
    return (
      <Form action={action}>
        <input name="title" value="a" />
      </Form>
    );
  }
  const { container } = render(<List />);
  return {
    get action() {
      return action;
    },
    get rows() {
      return rows;
    },
    fieldset: container.querySelector('fieldset')!,
    submit: () =>
      act(async () => {
        fireEvent.submit(container.querySelector('form')!);
        await waitFor(() => expect(sent).toHaveLength(1));
      }),
  };
}

const failsWith = (message: string) => () => {
  throw new Error(message);
};

/** A rejection the app's own bug causes, kept from failing the test run. */
function catchRejection() {
  const seen: unknown[] = [];
  const listener = (reason: unknown) => void seen.push(reason);
  const others = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  process.on('unhandledRejection', listener);
  return {
    seen,
    restore() {
      process.off('unhandledRejection', listener);
      for (const other of others) process.on('unhandledRejection', other);
    },
  };
}

describe('useAction callbacks', () => {
  it('gives onSuccess and onError their own payload when submissions overlap', async () => {
    const onSuccess = vi.fn();
    const onError = vi.fn();
    const { action } = renderList({ onSuccess, onError });
    await act(async () => {
      void action.mutate({ title: 'first' });
      void action.mutate({ title: 'second' });
      void action.mutate({ title: 'third' });
    });

    await sent[2]!.answer(answers.success({ id: 3 }));
    await sent[1]!.answer(answers.error());
    await sent[0]!.answer(answers.success({ id: 1 }));

    expect(onSuccess.mock.calls).toEqual([
      [{ id: 3 }, { title: 'third' }],
      [{ id: 1 }, { title: 'first' }],
    ]);
    expect(onError.mock.calls).toEqual([
      [expect.objectContaining({ kind: 'error' }), { title: 'second' }],
    ]);
  });

  for (const kind of ['deny', 'error', 'aborted'] as const) {
    it(`gives onError the ${kind} arm mutate resolves to`, async () => {
      const onError = vi.fn();
      const { action } = renderList({ onError });
      const caller = new AbortController();
      const result = action.mutate({ title: 'a' }, { signal: caller.signal });
      await settle();
      if (kind === 'aborted') caller.abort();
      else await sent[0]!.answer(answers[kind]());
      await settle();

      expect((await result).kind).toBe(kind);
      expect(onError).toHaveBeenCalledOnce();
      expect(onError.mock.calls[0]![0]).toBe(await result);
    });
  }

  it('runs onMutate after validation and before the request', async () => {
    const order: string[] = [];
    const schema: StandardSchemaV1<unknown, Payload> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value) => {
          order.push('validate');
          return { value: value as Payload };
        },
      },
    };
    const { action } = renderList({
      schema,
      onMutate: (payload) =>
        void order.push(`mutate ${payload.title}, ${sent.length} sent`),
    });
    await act(async () => void action.mutate({ title: 'a' }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(order).toEqual(['validate', 'mutate a, 0 sent']);
  });
});

describe('a callback that throws', () => {
  it('fails the submission without a request when onMutate throws', async () => {
    const list = renderList({ onMutate: failsWith('bug in onMutate') });
    let result!: Awaited<ReturnType<typeof list.action.mutate>>;
    await act(async () => {
      result = await list.action.mutate({ title: 'a' });
    });
    expect(result.kind).toBe('error');
    expect(sent).toHaveLength(0);
    expect(list.rows).toEqual(['saved']);
    expect(list.action.pending).toBe(false);
  });

  it('keeps the settled entry and unlocks the form when onSuccess throws', async () => {
    const list = renderList({ onSuccess: failsWith('bug in onSuccess') });
    await list.submit();
    expect(list.fieldset.disabled).toBe(true);
    await sent[0]!.answer(answers.success());

    expect(list.rows).toEqual(['saved', 'a']);
    expect(list.fieldset.disabled).toBe(false);
    expect(list.action.pending).toBe(false);
    expect(list.action.error?.message).toBe('bug in onSuccess');
  });

  it('reverts the entry and unlocks the form when onError throws', async () => {
    const rejection = catchRejection();
    try {
      const list = renderList({ onError: failsWith('bug in onError') });
      await list.submit();
      await sent[0]!.answer(answers.deny());

      expect(list.rows).toEqual(['saved']);
      expect(list.fieldset.disabled).toBe(false);
      expect(list.action.pending).toBe(false);
      expect(rejection.seen).toEqual([
        expect.objectContaining({ message: 'bug in onError' }),
      ]);
    } finally {
      rejection.restore();
    }
  });
});
