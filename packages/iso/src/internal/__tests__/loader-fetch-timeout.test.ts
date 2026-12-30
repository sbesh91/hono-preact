// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchLoaderData } from '../loader-fetch.js';
import { TimeoutError } from '../../action.js';

const originalFetch = globalThis.fetch;
const location = { path: '/', pathParams: {}, searchParams: {} };

describe('fetchLoaderData timeout handling', () => {
  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('throws TimeoutError when the server returns a 504 timeout envelope', async () => {
    globalThis.fetch = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'timeout', timeoutMs: 7000 }),
          { status: 504, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const controller = new AbortController();
    let thrown: unknown;
    try {
      await fetchLoaderData('m', 'l', location, controller.signal).first;
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(TimeoutError);
    if (thrown instanceof TimeoutError) {
      expect(thrown.timeoutMs).toBe(7000);
      expect(thrown.name).toBe('TimeoutError');
    }
  });
});
