import { describe, it, expect } from 'vitest';
import {
  defineServerMiddleware,
  type ServerLoaderCtx,
  type ServerMiddleware,
} from '../../define-middleware.js';
import { deny, isTimeout } from '../../outcomes.js';
import { timeout } from '../../timeout.js';
import { armTimeout } from '../deadline.js';
import { dispatchServer } from '../middleware-runner.js';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const passThrough = () => defineServerMiddleware((_ctx, next) => next());

/** Arm `use` and run it around `inner`, the way each dispatch site does. */
function run<T>(
  use: ReadonlyArray<ServerMiddleware<'loader'>>,
  inner: (signal: AbortSignal) => Promise<T>,
  request: AbortSignal = new AbortController().signal
) {
  const { middleware, signal } = armTimeout(use, request);
  return dispatchServer<T, 'loader'>({
    middleware,
    ctx: { scope: 'loader', signal } as ServerLoaderCtx,
    inner: () => inner(signal),
  });
}

describe('armTimeout', () => {
  it('leaves a chain without a timeout and its signal alone', () => {
    const use = [passThrough(), passThrough()];
    const request = new AbortController().signal;
    const armed = armTimeout(use, request);
    expect(armed.middleware).toEqual(use);
    expect(armed.signal).toBe(request);
  });

  it('settles at the deadline when the work ignores its signal', async () => {
    const started = performance.now();
    const result = await run([timeout(30)], () => sleep(500));
    expect(result).toEqual({
      kind: 'outcome',
      outcome: { __outcome: 'timeout', timeoutMs: 30 },
    });
    expect(performance.now() - started).toBeLessThan(400);
  });

  it('settles as a timeout when the work rejects because its signal aborted', async () => {
    const result = await run(
      [timeout(20)],
      (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason));
        })
    );
    expect(result).toEqual({
      kind: 'outcome',
      outcome: { __outcome: 'timeout', timeoutMs: 20 },
    });
  });

  it('aborts the signal with a TimeoutError DOMException', async () => {
    let reason: unknown;
    await run([timeout(20)], async (signal) => {
      signal.addEventListener('abort', () => (reason = signal.reason));
      await sleep(60);
    });
    expect(reason).toBeInstanceOf(DOMException);
    expect(reason).toMatchObject({ name: 'TimeoutError' });
  });

  it('still aborts with the request', () => {
    const request = new AbortController();
    const { signal } = armTimeout([timeout(1_000)], request.signal);
    request.abort();
    expect(signal.aborted).toBe(true);
  });

  it.each([
    ['shorter', 1_000, 20, { __outcome: 'timeout', timeoutMs: 20 }],
    ['longer', 20, 1_000, 'value'],
    ['false', 20, false, 'value'],
  ] as const)(
    'the closest entry wins when it is %s',
    async (_name, outer, inner, expected) => {
      const result = await run(
        [timeout(outer), passThrough(), timeout(inner)],
        async () => {
          await sleep(60);
          return 'value';
        }
      );
      expect(result.kind === 'ok' ? result.value : result.outcome).toEqual(
        expected
      );
    }
  );

  it('does not abort the signal once the work has settled', async () => {
    let captured: AbortSignal | undefined;
    const result = await run([timeout(30)], async (signal) => {
      captured = signal;
      return 'value';
    });
    await sleep(60);
    expect(result).toEqual({ kind: 'ok', value: 'value' });
    expect(captured?.aborted).toBe(false);
  });

  it('shows the timeout to middleware listed before it', async () => {
    let seen: unknown;
    const outer = defineServerMiddleware(async (_ctx, next) => {
      try {
        await next();
      } catch (e) {
        seen = e;
        throw e;
      }
    });
    await run([outer, timeout(20)], () => sleep(100));
    expect(isTimeout(seen)).toBe(true);
  });

  it('counts middleware listed after it toward the deadline', async () => {
    const slow = defineServerMiddleware(async (_ctx, next) => {
      await sleep(100);
      await next();
    });
    const result = await run([timeout(20), slow], async () => 'value');
    expect(result.kind).toBe('outcome');
  });

  it('passes an outcome thrown by the work through', async () => {
    const denied = deny(403, 'no');
    const result = await run([timeout(1_000)], () => Promise.reject(denied));
    expect(result).toEqual({ kind: 'outcome', outcome: denied });
  });
});
