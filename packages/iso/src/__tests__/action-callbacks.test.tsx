// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  waitFor,
} from '@testing-library/preact';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  useAction,
  type UseActionOptions,
  type UseActionResult,
} from '../action.js';
import { Form } from '../form.js';
import { getActionInternals } from '../internal/action-internals.js';
import { useOptimistic } from '../optimistic.js';
import { ReloadContext } from '../reload-context.js';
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
  const reload = vi.fn();
  const { container } = render(
    <ReloadContext.Provider value={{ reload, reloading: false }}>
      <List />
    </ReloadContext.Provider>
  );
  return {
    reload,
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

  it('still invalidates, and rejects mutate, when onSuccess throws', async () => {
    const onError = vi.fn();
    const rejection = catchRejection();
    try {
      const list = renderList({
        invalidate: { refetchActive: true },
        onSuccess: failsWith('bug in onSuccess'),
        onError,
      });
      await list.submit();
      expect(list.fieldset.disabled).toBe(true);
      await sent[0]!.answer(answers.success());

      expect(list.reload).toHaveBeenCalledOnce();
      expect(list.rows).toEqual(['saved', 'a']);
      expect(list.fieldset.disabled).toBe(false);
      expect(list.action.pending).toBe(false);
      // The server saved it, so nothing may report a failed mutation.
      expect(list.action.error).toBeNull();
      expect(onError).not.toHaveBeenCalled();
      expect(rejection.seen).toEqual([
        expect.objectContaining({ message: 'bug in onSuccess' }),
      ]);
    } finally {
      rejection.restore();
    }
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

describe('a submission that outlives a render', () => {
  const heldSchema = <T,>(output: (value: unknown) => T) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const schema: StandardSchemaV1<unknown, T> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: async (value) => {
          await held;
          return { value: output(value) };
        },
      },
    };
    return { schema, release };
  };

  it('goes to the action it was submitted to when the action changes during validation', async () => {
    const { schema, release } = heldSchema((value) => value as Payload);
    const create = uniqueStub<Payload>();
    const update = uniqueStub<Payload>();
    const created = vi.fn();
    const updated = vi.fn();
    const { result, rerender } = renderHook(
      ({ editing }: { editing: boolean }) =>
        useAction(editing ? update : create, {
          schema,
          onSuccess: editing ? updated : created,
        }),
      { initialProps: { editing: false } }
    );
    const submittedTo = getActionInternals(result.current.mutate).action;
    void result.current.mutate({ title: 'a' });
    rerender({ editing: true });
    release();
    await waitFor(() => expect(sent).toHaveLength(1));

    const { action } = JSON.parse(String(sent[0]!.init.body));
    expect(action).toBe(submittedTo);
    await sent[0]!.answer(answers.success());
    expect(created).toHaveBeenCalledOnce();
    expect(updated).not.toHaveBeenCalled();
  });

  it('sends nothing when the component unmounts during validation', async () => {
    const { schema, release } = heldSchema((value) => value as Payload);
    const { result, unmount } = renderHook(() =>
      useAction(uniqueStub<Payload>(), { schema })
    );
    const outcome = result.current.mutate({ title: 'a' });
    unmount();
    release();
    expect((await outcome).kind).toBe('aborted');
    expect(sent).toHaveLength(0);
  });

  it('is not pending while only validation is running', async () => {
    const { schema, release } = heldSchema((value) => value as Payload);
    const stub = uniqueStub<Payload>();
    const { result, rerender } = renderHook(
      ({ validate }: { validate: boolean }) =>
        useAction(stub, { schema: validate ? schema : undefined }),
      { initialProps: { validate: false } }
    );
    await act(async () => void result.current.mutate({ title: 'sent' }));
    rerender({ validate: true });
    await act(async () => void result.current.mutate({ title: 'validating' }));
    await sent[0]!.answer(answers.success());
    expect(result.current.pending).toBe(false);
    release();
    await waitFor(() => expect(sent).toHaveLength(2));
  });

  it('clears an older error when an overlapping stream ends without a result', async () => {
    const stub = uniqueStub<Payload>();
    const { result } = renderHook(() => useAction(stub));
    await act(async () => {
      void result.current.mutate({ title: 'a' });
      void result.current.mutate({ title: 'b' });
    });
    await sent[0]!.answer(answers.error());
    expect(result.current.error?.message).toBe('boom');
    await sent[1]!.answer(answers.emptyStream());
    // The stream decoder loads on first use.
    await waitFor(() => expect(result.current.error).toBeNull());
  });

  it('gives callbacks and projections the schema output, and sends the raw form', async () => {
    type Order = { count: number; tags: string[] };
    const schema: StandardSchemaV1<unknown, Order> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: (value) => {
          const raw = value as { count: string; tags: string | string[] };
          return {
            value: { count: Number(raw.count), tags: [raw.tags].flat() },
          };
        },
      },
    };
    const onMutate = vi.fn();
    const onSuccess = vi.fn();
    const stub = uniqueStub<Order>();
    let shown: readonly Order[] = [];
    function OrderForm() {
      const action = useAction(stub, { schema, onMutate, onSuccess });
      shown = useOptimistic(action, [] as Order[], (list, order) => [
        ...list,
        order,
      ]).value;
      return (
        <Form action={action}>
          <input name="count" value="5" />
          <input name="tags" value="red" />
        </Form>
      );
    }
    const { container } = render(<OrderForm />);
    await act(async () => {
      fireEvent.submit(container.querySelector('form')!);
      await waitFor(() => expect(sent).toHaveLength(1));
    });
    const order = { count: 5, tags: ['red'] };
    expect(shown).toEqual([order]);
    expect(onMutate).toHaveBeenCalledWith(order);
    expect((sent[0]!.init.body as FormData).get('count')).toBe('5');
    await sent[0]!.answer(answers.success({ id: 1 }));
    expect(onSuccess).toHaveBeenCalledWith({ id: 1 }, order);
  });
});
