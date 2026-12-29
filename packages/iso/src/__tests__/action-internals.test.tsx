// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/preact';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { useAction } from '../action.js';
import {
  getActionInternals,
  type Submission,
} from '../internal/action-internals.js';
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
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(
  options?: Parameters<typeof useAction<Payload, { id: number }>>[1]
) {
  const stub = uniqueStub<Payload>();
  const hook = renderHook(() => useAction(stub, options));
  const internals = getActionInternals(hook.result.current.mutate);
  const log: string[] = [];
  internals.subscribe({
    begin: (s: Submission<Payload>) => log.push(`begin ${s.payload.title}`),
    end: (_id, outcome) => log.push(outcome),
  });
  return { ...hook, internals, log };
}

describe('action internals', () => {
  it('mutate and submit announce the same submission', async () => {
    const { result, internals, log } = mount();
    await act(() => void result.current.mutate({ title: 'a' }));
    await sent[0]!.answer(answers.success());
    await act(() => void internals.submit({ title: 'b' }));
    await sent[1]!.answer(answers.success());
    expect(log).toEqual(['begin a', 'settled', 'begin b', 'settled']);
  });

  it.each([
    ['success', 'settled'],
    ['redirect', 'settled'],
    ['emptyStream', 'settled'],
    ['crossOriginRedirect', 'reverted'],
    ['deny', 'reverted'],
    ['error', 'reverted'],
    ['timeout', 'reverted'],
    ['malformed', 'reverted'],
  ] as const)('%s ends the submission as %s', async (outcome, expected) => {
    const { result, log } = mount();
    let finished: Promise<unknown> | undefined;
    await act(() => {
      finished = result.current.mutate({ title: 'a' });
    });
    await sent[0]!.answer(answers[outcome]());
    // The stream decoder loads on demand, so wait for the mutation, not a tick.
    await act(async () => void (await finished));
    expect(log).toEqual(['begin a', expected]);
  });

  it('an unmount reverts the submission', async () => {
    const { result, log, unmount } = mount();
    await act(() => void result.current.mutate({ title: 'a' }));
    unmount();
    await settle();
    expect(log).toEqual(['begin a', 'reverted']);
  });

  it('a schema rejection announces nothing and never starts', async () => {
    const schema: StandardSchemaV1<unknown, Payload> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: () => ({ issues: [{ message: 'bad', path: ['title'] }] }),
      },
    };
    const { internals, log } = mount({ schema });
    const onStart = vi.fn();
    let result: unknown;
    await act(async () => {
      result = await internals.submit({ title: '' }, { onStart });
    });
    expect(result).toMatchObject({ ok: false, kind: 'deny' });
    expect(onStart).not.toHaveBeenCalled();
    expect(log).toEqual([]);
    expect(sent).toHaveLength(0);
  });

  it('lists only the submissions still running', async () => {
    const { result, internals } = mount();
    await act(() => {
      void result.current.mutate({ title: 'a' });
      void result.current.mutate({ title: 'b' });
    });
    expect(internals.inFlight().map((s) => s.payload.title)).toEqual([
      'a',
      'b',
    ]);
    await sent[0]!.answer(answers.success());
    expect(internals.inFlight().map((s) => s.payload.title)).toEqual(['b']);
  });

  it('reverts every listener inside one wrapper, and settles without it', async () => {
    const { result, internals } = mount();
    const order: string[] = [];
    const wrapRevert = vi.fn((run: () => void) => {
      order.push('open');
      run();
      order.push('close');
    });
    internals.subscribe({ begin() {}, end: () => order.push('1'), wrapRevert });
    internals.subscribe({ begin() {}, end: () => order.push('2'), wrapRevert });
    await act(() => void result.current.mutate({ title: 'a' }));
    await sent[0]!.answer(answers.success());
    expect(order).toEqual(['1', '2']);

    order.length = 0;
    await act(() => void result.current.mutate({ title: 'b' }));
    await sent[1]!.answer(answers.error());
    expect(order).toEqual(['open', '1', '2', 'close']);
    expect(wrapRevert).toHaveBeenCalledTimes(1);
  });

  it('stops announcing after unsubscribe', async () => {
    const { result, internals } = mount();
    const begin = vi.fn();
    internals.subscribe({ begin, end() {} })();
    await act(() => void result.current.mutate({ title: 'a' }));
    expect(begin).not.toHaveBeenCalled();
  });

  it('sends the given FormData with every repeated entry', async () => {
    const { internals } = mount();
    const body = new FormData();
    body.append('title', 'a');
    body.append('files', new File(['1'], 'one.txt'));
    body.append('files', new File(['2'], 'two.txt'));
    await act(() => void internals.submit({ title: 'a' }, { body }));
    const posted = sent[0]!.init.body;
    if (!(posted instanceof FormData)) throw new Error('expected FormData');
    expect(posted.getAll('files')).toHaveLength(2);
    expect(posted.get('__module')).toBe(internals.module);
    expect(posted.get('__action')).toBe(internals.action);
  });

  it('stays pending until the last overlapping submission finishes', async () => {
    const { result } = mount();
    await act(() => {
      void result.current.mutate({ title: 'a' });
      void result.current.mutate({ title: 'b' });
    });
    await sent[0]!.answer(answers.success());
    expect(result.current.pending).toBe(true);
    await sent[1]!.answer(answers.success());
    expect(result.current.pending).toBe(false);
  });

  it('rejects a mutate that useAction did not create', () => {
    expect(() =>
      getActionInternals(async () => ({ ok: true, kind: 'navigated' }))
    ).toThrow(/useAction/);
  });
});
