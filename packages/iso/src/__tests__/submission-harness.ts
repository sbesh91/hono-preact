import { act } from '@testing-library/preact';
import { vi } from 'vitest';
import { makeActionRef, type UseActionResult } from '../action.js';
import {
  createSubmissionChannel,
  registerActionInternals,
} from '../internal/action-internals.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

/** One server answer per way an action can end. */
export const answers = {
  success: (data: unknown = { id: 1 }) => json({ __outcome: 'success', data }),
  emptyStream: () =>
    new Response(': closed without a result\n\n', {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    }),
  redirect: () => json({ __outcome: 'redirect', to: '/next', status: 302 }),
  crossOriginRedirect: () =>
    json({
      __outcome: 'redirect',
      to: 'https://elsewhere.test/',
      status: 302,
    }),
  deny: (data?: unknown) =>
    json({ __outcome: 'deny', status: 422, message: 'nope', data }, 422),
  error: () => json({ __outcome: 'error', message: 'boom' }, 500),
  timeout: () => json({ __outcome: 'timeout', timeoutMs: 50 }, 504),
  malformed: () => new Response('<html></html>', { status: 200 }),
};

export type SentRequest = {
  readonly init: RequestInit;
  readonly aborted: boolean;
  /** Answer the request, then let the resulting work finish. */
  answer(response: Response): Promise<void>;
  /** Answer the request outside `act`, so renders keep their real order. */
  answerNow(response: Response): void;
};

export const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

/** Replace `fetch` with one that waits until the test answers each request. */
export function holdRequests(): SentRequest[] {
  const sent: SentRequest[] = [];
  vi.stubGlobal(
    'fetch',
    (_url: string, init: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const fail = () => reject(new DOMException('aborted', 'AbortError'));
        if (init.signal?.aborted) fail();
        init.signal?.addEventListener('abort', fail);
        sent.push({
          init,
          get aborted() {
            return init.signal?.aborted === true;
          },
          async answer(response) {
            resolve(response);
            await settle();
          },
          answerNow: resolve,
        });
      })
  );
  return sent;
}

let stubs = 0;
/** A stub with its own identity, so stored results never leak between tests. */
export function uniqueStub<TPayload, TResult = { id: number }>() {
  return makeActionRef<TPayload, TResult>(
    async () => {
      throw new Error('the handler never runs in a client test');
    },
    { __module: 'submission-test', __action: `action-${stubs++}` }
  );
}

export type ManualSubmission = { settle(): void; revert(): void };

/** An action whose submissions the test starts and ends itself. */
export function manualAction<TPayload>() {
  const channel = createSubmissionChannel<TPayload>();
  const mutate = async () => {
    throw new Error('start submissions with begin()');
  };
  const action: UseActionResult<TPayload, unknown> = {
    mutate,
    pending: false,
    error: null,
    data: null,
  };
  registerActionInternals(action.mutate, {
    module: 'submission-test',
    action: 'manual',
    schema: undefined,
    submit: mutate,
    inFlight: channel.inFlight,
    subscribe: channel.subscribe,
  });
  return {
    action,
    begin(payload: TPayload): ManualSubmission {
      const end = channel.begin(payload);
      return { settle: () => end('settled'), revert: () => end('reverted') };
    },
  };
}
