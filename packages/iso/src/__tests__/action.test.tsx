// @vitest-environment happy-dom
import { serverRoute } from '../server-route.js';
import { describe, it, expect } from 'vitest';

const HERE = { path: '/x', pathParams: {}, searchParams: {} };

describe('serverRoute().action', () => {
  it('returns the function unchanged at runtime', () => {
    const fn = async (_ctx: unknown, _payload: { name: string }) => ({
      ok: true,
    });
    const stub = serverRoute().action(fn);
    expect(stub).toBe(fn as unknown);
  });

  it('attaches `use` via defineProperty so frozen modules do not throw', () => {
    const fn = async (_ctx: unknown, _payload: { name: string }) => ({
      ok: true,
    });
    // Simulate a strict-ESM frozen module export by freezing the function
    // before serverRoute().action wraps it. Direct assignment would throw on a
    // frozen object; defineProperty with `configurable: true` on a fresh
    // property succeeds.
    const use = [{ kind: 'middleware' as const, runs: 'server' as const }];
    const stub = serverRoute().action(fn, { use: use as never });
    expect((stub as unknown as { use?: unknown }).use).toBe(use);
    // Verify the property is non-enumerable (we set enumerable: false).
    const descriptor = Object.getOwnPropertyDescriptor(stub, 'use');
    expect(descriptor?.enumerable).toBe(false);
    expect(descriptor?.configurable).toBe(true);
  });

  it('leaves `use` unset when no opts are passed', () => {
    const fn = async (_ctx: unknown, _payload: unknown) => null;
    const stub = serverRoute().action(fn);
    expect((stub as unknown as { use?: unknown }).use).toBeUndefined();
  });
});

import {
  render,
  screen,
  act,
  cleanup,
  waitFor,
  renderHook,
  fireEvent,
} from '@testing-library/preact';
import { afterEach, vi } from 'vitest';
import { useEffect } from 'preact/hooks';
import { TimeoutError, useAction } from '../action.js';
import { ReloadContext } from '../reload-context.js';
import { ActiveLoaderIdContext } from '../internal/contexts.js';
import type { ActionRef, MutateResult, UseActionOptions } from '../action.js';
import type { Serialize } from '../internal/serialize.js';
import { makeLoaderRef } from '../define-loader.js';
import { effect } from '@preact/signals';
import { pendingSignal } from '../internal/form-submit-store.js';
import {
  getLastActionResult,
  clearLastActionResult,
} from '../internal/action-result-store.js';
import { getValidationIssues } from '../get-validation-issues.js';
import {
  denyArm,
  errorArm,
  isNavigatedArm,
  isAbortedArm,
} from './mutate-arm-helpers.js';
import {
  VALIDATION_ISSUES_KEY,
  VALIDATION_FAILED_MESSAGE,
} from '../internal/contract.js';
import type { InternalActionRef } from '../internal/action-ref.js';
import type { StandardSchemaV1 } from '@standard-schema/spec';

const stub = {
  __module: 'movies',
  __action: 'create',
} as unknown as InternalActionRef<{ title: string }, { ok: boolean }>;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useAction', () => {
  it('sets pending true during fetch and false after', async () => {
    let resolveFetch!: (v: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((r) => {
            resolveFetch = r;
          })
      )
    );

    let capturedPending: boolean[] = [];
    function TestComponent() {
      const { mutate, pending } = useAction(stub);
      capturedPending.push(pending);
      return <button onClick={() => mutate({ title: 'Dune' })}>go</button>;
    }

    render(<TestComponent />);
    await act(async () => {
      screen.getByRole('button').click();
    });
    expect(capturedPending).toContain(true);

    await act(async () => {
      resolveFetch(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { ok: true } }),
          {
            status: 200,
          }
        )
      );
    });
    await waitFor(() => expect(capturedPending.at(-1)).toBe(false));
  });

  it('posts the correct JSON body to the current page URL', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { ok: true } }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    function TestComponent() {
      const { mutate } = useAction(stub);
      return <button onClick={() => mutate({ title: 'Dune' })}>go</button>;
    }

    render(<TestComponent />);
    await act(async () => {
      screen.getByRole('button').click();
    });

    expect(fetchMock).toHaveBeenCalledWith(window.location.pathname, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream;q=0.9',
      },
      body: JSON.stringify({
        module: 'movies',
        action: 'create',
        payload: { title: 'Dune' },
      }),
      signal: expect.any(AbortSignal),
    });
  });

  it('sets data on success and calls onSuccess', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'success', data: { ok: true } }),
            { status: 200 }
          )
        )
    );
    const onSuccess = vi.fn();

    function TestComponent() {
      const { mutate, data } = useAction(stub, { onSuccess });
      return (
        <div>
          <button onClick={() => mutate({ title: 'Dune' })}>go</button>
          <span data-testid="data">{data ? 'has-data' : 'no-data'}</span>
        </div>
      );
    }

    render(<TestComponent />);
    await act(async () => {
      screen.getByRole('button').click();
    });

    await screen.findByText('has-data');
    expect(screen.getByTestId('data')).toHaveTextContent('has-data');
    expect(onSuccess).toHaveBeenCalledWith({ ok: true }, { title: 'Dune' });
  });

  it('sets error on failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'error', message: 'DB error' }),
            { status: 500 }
          )
        )
    );

    function TestComponent() {
      const { mutate, error } = useAction(stub);
      return (
        <div>
          <button onClick={() => mutate({ title: 'Dune' })}>go</button>
          <span data-testid="error">{error?.message ?? 'none'}</span>
        </div>
      );
    }

    render(<TestComponent />);
    await act(async () => {
      screen.getByRole('button').click();
    });

    await screen.findByText('DB error');
    expect(screen.getByTestId('error')).toHaveTextContent('DB error');
  });

  it('calls reload when invalidate is { refetchActive: true }', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'success', data: { ok: true } }),
            { status: 200 }
          )
        )
    );
    const reload = vi.fn();

    function TestComponent() {
      const { mutate } = useAction(stub, {
        invalidate: { refetchActive: true },
      });
      return <button onClick={() => mutate({ title: 'Dune' })}>go</button>;
    }

    render(
      <ReloadContext.Provider value={{ reload, reloading: false }}>
        <TestComponent />
      </ReloadContext.Provider>
    );
    await act(async () => {
      screen.getByRole('button').click();
    });

    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('does not call reload when invalidate is omitted', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'success', data: { ok: true } }),
            { status: 200 }
          )
        )
    );
    const reload = vi.fn();

    function TestComponent() {
      const { mutate } = useAction(stub);
      return <button onClick={() => mutate({ title: 'Dune' })}>go</button>;
    }

    render(
      <ReloadContext.Provider value={{ reload, reloading: false }}>
        <TestComponent />
      </ReloadContext.Provider>
    );
    await act(async () => {
      screen.getByRole('button').click();
    });

    expect(reload).not.toHaveBeenCalled();
  });

  it('triggers reloadCtx.reload() when invalidate includes the active loader', async () => {
    const active = makeLoaderRef(async () => ({ value: 1 }), {
      __moduleKey: 'reload-active-test',
    });
    const other = makeLoaderRef(async () => ({ value: 2 }), {
      __moduleKey: 'reload-other-test',
    });
    const reload = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { ok: true } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );

    const refStub = {
      __module: 'm',
      __action: 'go',
    } as unknown as ActionRef<Record<string, never>, { ok: true }>;

    function TestComponent() {
      const { mutate } = useAction(refStub, {
        invalidate: { clear: [active, other] },
      });
      return <button onClick={() => mutate({})}>go</button>;
    }

    render(
      <ActiveLoaderIdContext.Provider value={active.__id}>
        <ReloadContext.Provider value={{ reload, reloading: false }}>
          <TestComponent />
        </ReloadContext.Provider>
      </ActiveLoaderIdContext.Provider>
    );
    await act(async () => {
      screen.getByRole('button').click();
    });

    await waitFor(() => expect(reload).toHaveBeenCalledOnce());
  });

  it('does not call reloadCtx.reload() when invalidate refs do not include the active loader', async () => {
    const active = makeLoaderRef(async () => ({ value: 1 }), {
      __moduleKey: 'reload-active-test-2',
    });
    const other = makeLoaderRef(async () => ({ value: 2 }), {
      __moduleKey: 'reload-other-test-2',
    });
    const reload = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { ok: true } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );

    const refStub = {
      __module: 'm',
      __action: 'go',
    } as unknown as ActionRef<Record<string, never>, { ok: true }>;

    function TestComponent() {
      const { mutate } = useAction(refStub, { invalidate: { clear: [other] } });
      return <button onClick={() => mutate({})}>go</button>;
    }

    render(
      <ActiveLoaderIdContext.Provider value={active.__id}>
        <ReloadContext.Provider value={{ reload, reloading: false }}>
          <TestComponent />
        </ReloadContext.Provider>
      </ActiveLoaderIdContext.Provider>
    );
    await act(async () => {
      screen.getByRole('button').click();
    });

    // Wait long enough for the action to settle.
    await new Promise((r) => setTimeout(r, 50));
    expect(reload).not.toHaveBeenCalled();
  });

  it('calls .invalidate() on each loader ref after a successful mutation', async () => {
    const a = makeLoaderRef(async () => ({ a: 1 }));
    const b = makeLoaderRef(async () => ({ b: 2 }));
    a.cache.put({ a: 1 }, HERE, '*');
    b.cache.put({ b: 2 }, HERE, '*');
    expect(a.cache.find(HERE)).toBeDefined();
    expect(b.cache.find(HERE)).toBeDefined();

    const refStub = {
      __module: 'm',
      __action: 'go',
    } as unknown as ActionRef<Record<string, never>, { ok: true }>;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { ok: true } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );

    function TestComponent() {
      const { mutate } = useAction(refStub, { invalidate: { clear: [a, b] } });
      return <button onClick={() => mutate({})}>go</button>;
    }

    render(<TestComponent />);
    await act(async () => {
      screen.getByRole('button').click();
    });

    await waitFor(() => {
      expect(a.cache.find(HERE)).toBeUndefined();
      expect(b.cache.find(HERE)).toBeUndefined();
    });
  });

  it('mutate resolves to { ok: true, data } on success so callers can chain', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'success', data: { id: 'i-42' } }),
            { status: 200 }
          )
        )
    );

    type Result = { id: string };
    let captured: Awaited<ReturnType<typeof mutateRef.current>> | undefined;
    const mutateRef = {
      current: null as unknown as (
        p: { x: number },
        opts?: { signal?: AbortSignal }
      ) => Promise<MutateResult<Result>>,
    };

    function TestComponent() {
      const { mutate } = useAction(
        stub as unknown as ActionRef<{ x: number }, Result>
      );
      mutateRef.current = mutate;
      return null;
    }
    render(<TestComponent />);

    await act(async () => {
      captured = await mutateRef.current({ x: 1 });
    });
    expect(captured).toEqual({
      ok: true,
      kind: 'success',
      data: { id: 'i-42' },
    });
  });

  it('mutate resolves to { ok: false, error } on failure (no throw)', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'error', message: 'nope' }),
            { status: 500 }
          )
        )
    );

    let captured: MutateResult<{ id: string }> | undefined;
    const mutateRef = {
      current: null as unknown as (p: {
        x: number;
      }) => Promise<MutateResult<{ id: string }>>,
    };

    function TestComponent() {
      const { mutate } = useAction(
        stub as unknown as ActionRef<{ x: number }, { id: string }>
      );
      mutateRef.current = mutate;
      return null;
    }
    render(<TestComponent />);

    await act(async () => {
      captured = await mutateRef.current({ x: 1 });
    });
    expect(captured?.ok).toBe(false);
    if (captured) {
      expect(errorArm(captured).message).toBe('nope');
    }
  });

  it('exposes useAction as a method on the stub', async () => {
    // Mimic the shape produced by serverOnlyPlugin's client-side Proxy.
    const methodStub: InternalActionRef<{ x: number }, { ok: true }> = {
      __module: 'm',
      __action: 'go',
      // `ActionRef.useAction` is overloaded (see the note on the type), so an
      // implementation of it gets no single contextual signature and annotates
      // its parameter. Call sites, which are the common case, keep inference.
      useAction(opts?: UseActionOptions<{ x: number }, { ok: true }>) {
        return useAction(this as ActionRef<{ x: number }, { ok: true }>, opts);
      },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ __outcome: 'success', data: { ok: true } }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          )
      )
    );

    const captured: Array<{ pending: boolean; data: unknown }> = [];
    function Probe() {
      const { mutate, pending, data } = methodStub.useAction();
      captured.push({ pending, data });
      useEffect(() => {
        void mutate({ x: 1 });
      }, [mutate]);
      return null;
    }
    render(<Probe />);

    await waitFor(() => {
      expect(captured.some((c) => c.data && (c.data as { ok: true }).ok)).toBe(
        true
      );
    });
  });

  it('toggles the submit store around the fetch', async () => {
    const observed: boolean[] = [];
    // `effect` fires once immediately (the initial run) plus once per
    // `pendingSignal` write; beginSubmit/endSubmit each write a fresh Map.
    const unsub = effect(() => {
      pendingSignal.value;
      observed.push(true);
    });

    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'success', data: { ok: true } }),
            { status: 200 }
          )
        )
    );

    const { result } = renderHook(() => useAction(stub));
    await act(async () => {
      await result.current.mutate({ title: 'Dune' });
    });

    unsub();
    // beginSubmit fires one notification, endSubmit fires another.
    expect(observed.length).toBeGreaterThanOrEqual(2);
  });
});

describe('useAction — outcome envelope decoding', () => {
  it('throws an Error carrying the deny message when the response is a deny outcome (C7)', async () => {
    // body.message takes precedence over body.error: the action handler
    // emits `{ __outcome: 'deny', message }` and the client should surface
    // that message (not "Action failed with status 403") so users see the
    // descriptive copy attached to the deny.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'deny', message: 'Forbidden' }),
          {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({ title: 'Dune' });
    });
    expect(denyArm(mutateResult!).message).toBe('Forbidden');
  });

  it('falls back to a deny-aware label when the envelope lacks a message (C7 defense in depth)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ __outcome: 'deny' }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({ title: 'Dune' });
    });
    expect(denyArm(mutateResult!).message).toMatch(/Request denied \(403\)/);
  });

  it('calls window.location.assign and settles with the navigated arm when the response is a redirect outcome (C8)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'redirect', to: '/login', status: 302 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );

    const assignSpy = vi.fn();
    Object.defineProperty(window.location, 'assign', {
      configurable: true,
      value: assignSpy,
    });

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({ title: 'Dune' });
    });
    expect(mutateResult!).toEqual({ ok: true, kind: 'navigated' });
    expect(assignSpy).toHaveBeenCalledWith('/login');
  });

  it('decodes a redirect outcome from a FormData submission (C9)', async () => {
    // The clean-path verification: FormData submissions go through the
    // same peek-at-json + window.location.assign path as JSON submissions.
    // Pin this so a future refactor doesn't regress the symmetry.
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'redirect', to: '/login', status: 302 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    const assignSpy = vi.fn();
    Object.defineProperty(window.location, 'assign', {
      configurable: true,
      value: assignSpy,
    });

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({
        title: 'Dune',
        // Including a File forces the FormData branch.
        poster: new File(['data'], 'poster.jpg') as never,
      } as never);
    });
    expect(mutateResult!).toEqual({ ok: true, kind: 'navigated' });
    expect(assignSpy).toHaveBeenCalledWith('/login');
  });

  it('decodes a deny outcome from a FormData submission (C9)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'deny', message: 'Upload forbidden' }),
          {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({
        title: 'Dune',
        poster: new File(['data'], 'poster.jpg') as never,
      } as never);
    });
    expect(denyArm(mutateResult!).message).toBe('Upload forbidden');
  });

  it('mutate settles with the navigated arm on a same-origin redirect', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'redirect', to: '/login', status: 302 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    Object.defineProperty(window.location, 'assign', {
      configurable: true,
      value: vi.fn(),
    });

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({ title: 'Dune' });
    });
    expect(isNavigatedArm(mutateResult!)).toBe(true);
  });

  it('pending is false after a redirecting mutate resolves', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'redirect', to: '/login', status: 302 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    Object.defineProperty(window.location, 'assign', {
      configurable: true,
      value: vi.fn(),
    });

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({ title: 'Dune' });
    });
    expect(isNavigatedArm(mutateResult!)).toBe(true);
    expect(result.current.pending).toBe(false);
  });

  it('onSuccess does not fire for the navigated arm', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'redirect', to: '/login', status: 302 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    Object.defineProperty(window.location, 'assign', {
      configurable: true,
      value: vi.fn(),
    });
    const onSuccess = vi.fn();

    const { result } = renderHook(() => useAction(stub, { onSuccess }));
    await act(async () => {
      await result.current.mutate({ title: 'Dune' });
    });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('a redirecting mutation does NOT invalidate its declared loaders', async () => {
    // The navigated arm is only reachable via a same-origin redirect, which
    // drives window.location.assign: a full document load. The destination
    // gets a fresh SSR payload and fresh in-memory loader caches, so nothing
    // invalidated client-side can affect it, and doing so would race the
    // document teardown with a redundant fetch.
    const loader = makeLoaderRef(async () => ({ n: 1 }));
    loader.cache.put({ n: 1 }, HERE, '*');
    expect(loader.cache.find(HERE)).toBeDefined();
    const invalidateSpy = vi.spyOn(loader, 'invalidate');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'redirect', to: '/login', status: 302 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    Object.defineProperty(window.location, 'assign', {
      configurable: true,
      value: vi.fn(),
    });

    const refStub = {
      __module: 'm',
      __action: 'go',
    } as unknown as ActionRef<Record<string, never>, { ok: true }>;

    const { result } = renderHook(() =>
      useAction(refStub, { invalidate: { clear: [loader] } })
    );
    await act(async () => {
      await result.current.mutate({});
    });

    expect(loader.cache.find(HERE)).toBeDefined();
    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it('the success arm carries kind: success', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'success', data: { id: '1' } }),
            { status: 200 }
          )
        )
    );

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({ title: 'Dune' });
    });
    expect(mutateResult!).toEqual({
      ok: true,
      kind: 'success',
      data: { id: '1' },
    });
  });

  it('cross-origin redirect error names the same-origin fix', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            __outcome: 'redirect',
            to: 'https://evil.example.com/steal',
            status: 302,
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({ title: 'Dune' });
    });
    expect(errorArm(mutateResult!).message).toContain(
      'redirect() must target a same-origin path (e.g. "/dashboard"), not an absolute URL to another origin.'
    );
  });

  it('surfaces a non-envelope body as a malformed-envelope error', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response('<!doctype html><p>bad gateway</p>', { status: 502 })
        )
    );

    const { result } = renderHook(() => useAction(stub));
    let mutateResult: Awaited<ReturnType<typeof result.current.mutate>>;
    await act(async () => {
      mutateResult = await result.current.mutate({ title: 'Dune' });
    });
    expect(errorArm(mutateResult!).message).toMatch(
      /Malformed envelope \(HTTP 502\)/
    );
  });
});

describe('useAction — streaming (onChunk)', () => {
  it('calls onChunk for each SSE data event with parsed JSON', async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"progress":50}\n\n'));
        controller.enqueue(encoder.encode('data: {"progress":100}\n\n'));
        controller.close();
      },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      )
    );

    const onChunk = vi.fn();
    const { result } = renderHook(() => useAction(stub, { onChunk }));

    await act(async () => {
      await result.current.mutate({} as { title: string });
    });

    expect(onChunk).toHaveBeenCalledTimes(2);
    expect(onChunk).toHaveBeenNthCalledWith(1, { progress: 50 });
    expect(onChunk).toHaveBeenNthCalledWith(2, { progress: 100 });
  });
});

const mockStub = {
  __module: 'test-module',
  __action: 'test-action',
} as unknown as ActionRef<Record<string, unknown>, unknown>;

describe('useAction — FormData (file upload)', () => {
  it('sends FormData when payload contains a File', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ __outcome: 'success', data: { stored: true } }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useAction(mockStub));

    await act(async () => {
      await result.current.mutate({ poster: new File(['data'], 'poster.jpg') });
    });

    const call = fetchMock.mock.calls[0];
    expect(call[1]?.body).toBeInstanceOf(FormData);
    const fd = call[1]?.body as FormData;
    expect(fd.get('__module')).toBe('test-module');
    expect(fd.get('__action')).toBe('test-action');
    expect(fd.get('poster')).toBeInstanceOf(File);
  });

  it('serializes non-string non-File values as JSON strings', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ __outcome: 'success', data: { ok: true } }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useAction(mockStub));

    await act(async () => {
      await result.current.mutate({
        poster: new File(['data'], 'p.jpg'),
        count: 5,
      });
    });

    const fd = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(fd.get('count')).toBe('5'); // number serialized as JSON string
    expect(fd.get('poster')).toBeInstanceOf(File);
  });

  it('sends JSON when payload has no File values', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ __outcome: 'success', data: { ok: true } }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const { result } = renderHook(() => useAction(mockStub));

    await act(async () => {
      await result.current.mutate({ title: 'Dune' });
    });

    const call = fetchMock.mock.calls[0];
    expect(call[1]?.body).not.toBeInstanceOf(FormData);
    expect(call[1]?.headers).toMatchObject({
      'Content-Type': 'application/json',
    });
  });
});

describe('useAction: streaming via SSE', () => {
  it('routes each data event to onChunk and the event:result to onSuccess/data', async () => {
    const chunks: Array<{ count: number }> = [];
    let final: { imported: number } | null = null;

    const sse =
      'data: {"count":1}\n\n' +
      'data: {"count":2}\n\n' +
      'event: result\ndata: {"imported":2}\n\n';

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(sse, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const streamingStub = {
      __module: 'x',
      __action: 'go',
    } as unknown as ActionRef<unknown, { imported: number }, { count: number }>;

    function Probe() {
      const { mutate } = useAction(streamingStub, {
        onChunk: (c) => {
          chunks.push(c);
        },
        onSuccess: (r: Serialize<{ imported: number }>) => {
          final = r;
        },
      });
      return (
        <button data-testid="go" onClick={() => mutate({})}>
          go
        </button>
      );
    }

    const { findByTestId } = render(<Probe />);
    fireEvent.click(await findByTestId('go'));
    await waitFor(() => expect(final).not.toBeNull());

    expect(chunks).toEqual([{ count: 1 }, { count: 2 }]);
    expect(final).toEqual({ imported: 2 });
  });

  it('routes event: error to onError and rejects the mutate', async () => {
    const sse =
      'data: {"count":1}\n\n' +
      'event: error\ndata: {"message":"boom","name":"Error"}\n\n';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      )
    );

    const streamingStub = {
      __module: 'x',
      __action: 'go',
    } as unknown as ActionRef<unknown, unknown, { count: number }>;
    let caught = null as Error | null;
    let chunks = 0;

    function Probe() {
      const { mutate } = useAction(streamingStub, {
        onChunk: () => {
          chunks++;
        },
        onError: (failure) => {
          caught = errorArm(failure);
        },
      });
      return (
        <button data-testid="go" onClick={() => mutate({})}>
          go
        </button>
      );
    }

    const { findByTestId } = render(<Probe />);
    fireEvent.click(await findByTestId('go'));
    await waitFor(() => expect(caught).not.toBeNull());
    expect(caught?.message).toBe('boom');
    expect(chunks).toBe(1);
  });

  it('surfaces a malformed event: result as an error via onError', async () => {
    const sse =
      'data: {"count":1}\n\n' + 'event: result\ndata: this-is-not-json\n\n';

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(sse, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      )
    );

    const streamingStub = {
      __module: 'x',
      __action: 'go',
    } as unknown as ActionRef<unknown, { ok: boolean }, { count: number }>;
    let caught = null as Error | null;

    function Probe() {
      const { mutate } = useAction(streamingStub, {
        onError: (failure) => {
          caught = errorArm(failure);
        },
      });
      return (
        <button data-testid="go" onClick={() => mutate({})}>
          go
        </button>
      );
    }

    const { findByTestId } = render(<Probe />);
    fireEvent.click(await findByTestId('go'));
    await waitFor(() => expect(caught).not.toBeNull());
    expect(caught?.message).toMatch(/Malformed result event/);
  });
});

describe('useAction — client store writes', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    clearLastActionResult('movies', 'create');
  });

  it('useAction mutate writes deny outcome to the client store', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            __outcome: 'deny',
            message: 'Forbidden',
            status: 403,
          }),
          {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );

    const { result } = renderHook(() => useAction(stub));
    await act(async () => {
      await result.current.mutate({ title: 'Dune' });
    });

    const stored = getLastActionResult({
      __module: stub.__module,
      __action: stub.__action,
    });
    expect(stored?.kind).toBe('deny');
    if (stored?.kind === 'deny') {
      expect(stored.status).toBe(403);
      expect(stored.message).toBe('Forbidden');
    }
  });

  it('useAction mutate writes success outcome to the client store', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'success', data: { ok: true } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        )
    );

    const { result } = renderHook(() => useAction(stub));
    await act(async () => {
      await result.current.mutate({ title: 'Dune' });
    });

    const stored = getLastActionResult({
      __module: stub.__module,
      __action: stub.__action,
    });
    expect(stored?.kind).toBe('success');
    if (stored?.kind === 'success') {
      expect(stored.data).toEqual({ ok: true });
    }
  });

  it('useAction mutate writes error outcome to the client store', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ __outcome: 'error', message: 'DB error' }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }
          )
        )
    );

    const { result } = renderHook(() => useAction(stub));
    await act(async () => {
      await result.current.mutate({ title: 'Dune' });
    });

    const stored = getLastActionResult({
      __module: stub.__module,
      __action: stub.__action,
    });
    expect(stored?.kind).toBe('error');
    if (stored?.kind === 'error') {
      expect(stored.message).toBe('DB error');
    }
  });
});

// A hand-rolled Standard Schema: `title` must be a non-empty string.
const titleSchema: StandardSchemaV1<unknown, { title: string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: (input: unknown) => {
      const v = input as { title?: unknown };
      return typeof v?.title === 'string' && v.title.length > 0
        ? { value: { title: v.title } }
        : { issues: [{ message: 'title is required', path: ['title'] }] };
    },
  },
};

const throwingSchema: StandardSchemaV1<unknown, { title: string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: () => {
      throw new Error('schema exploded');
    },
  },
};

const asyncRejectSchema: StandardSchemaV1<unknown, { title: string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate: () => Promise.reject(new Error('async schema exploded')),
  },
};

describe('useAction client pre-validation (schema)', () => {
  afterEach(() => clearLastActionResult('movies', 'create'));

  it('rejects an invalid payload locally without a fetch, as a deny(422)+issues', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const onMutate = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useAction(stub, { schema: titleSchema, onMutate, onError })
    );

    let outcome!: MutateResult<{ ok: boolean }>;
    await act(async () => {
      outcome = await result.current.mutate({ title: '' });
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    // The client gate reports the same arm the server's authoritative 422
    // would, so a caller's `kind === 'deny'` branch is not spelling-dependent.
    const record = denyArm(outcome);
    expect(record.data).toBeUndefined();
    expect(record).toEqual({
      status: 422,
      message: 'Validation failed',
      issues: [{ path: ['title'], message: 'title is required' }],
    });
    expect(result.current.pending).toBe(false);
    expect(result.current.error?.message).toBe('Validation failed');
    expect(onMutate).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    const recorded = getLastActionResult({
      __module: stub.__module,
      __action: stub.__action,
    });
    expect(recorded?.kind).toBe('deny');
    if (recorded?.kind === 'deny') {
      expect(recorded.status).toBe(422);
    }
    const issues = getValidationIssues(recorded);
    expect(issues).toEqual([{ message: 'title is required', path: ['title'] }]);
  });

  it('sends the original payload when the schema passes', async () => {
    // Declare fetch's parameters so `mock.calls[0][1]` is the RequestInit.
    const fetchSpy = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({ __outcome: 'success', data: { ok: true } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
    );
    vi.stubGlobal('fetch', fetchSpy);
    const { result } = renderHook(() =>
      useAction(stub, { schema: titleSchema })
    );
    await act(async () => {
      await result.current.mutate({ title: 'Dune' });
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const sent = fetchSpy.mock.calls[0][1]?.body;
    if (typeof sent !== 'string') throw new Error('expected a JSON body');
    const body = JSON.parse(sent);
    expect(body.payload).toEqual({ title: 'Dune' });
  });

  it('fails open when the schema throws (request proceeds to the server)', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ __outcome: 'success', data: { ok: true } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
    );
    vi.stubGlobal('fetch', fetchSpy);
    const { result } = renderHook(() =>
      useAction(stub, { schema: throwingSchema })
    );
    await act(async () => {
      await result.current.mutate({ title: '' });
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it('fails open when the schema returns a rejected promise (request proceeds to the server)', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchSpy = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ __outcome: 'success', data: { ok: true } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
    );
    vi.stubGlobal('fetch', fetchSpy);
    const { result } = renderHook(() =>
      useAction(stub, { schema: asyncRejectSchema })
    );
    await act(async () => {
      await result.current.mutate({ title: '' });
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();
  });

  it('clears a stale gate error once a concurrent valid mutate succeeds (F1)', async () => {
    // Mutate A: a valid payload whose fetch is held open until we resolve it
    // manually (mirrors the "sets pending true during fetch" deferred-fetch
    // pattern at the top of this describe block).
    let resolveFetch!: (v: Response) => void;
    const fetchSpy = vi.fn(
      () =>
        new Promise<Response>((r) => {
          resolveFetch = r;
        })
    );
    vi.stubGlobal('fetch', fetchSpy);

    const { result } = renderHook(() =>
      useAction(stub, { schema: titleSchema })
    );

    let mutateAPromise!: Promise<MutateResult<{ ok: boolean }>>;
    await act(async () => {
      mutateAPromise = result.current.mutate({ title: 'Valid' });
      // Flush the gate's microtasks (schema validate + runClientSchemaGate)
      // so the request is actually dispatched before we move on.
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Mutate B: a concurrent invalid payload, rejected locally by the gate
    // (no fetch), which sets the hook's error.
    await act(async () => {
      await result.current.mutate({ title: '' });
    });
    expect(result.current.error?.message).toBe('Validation failed');

    // Resolve A successfully; its success branch must clear the stale error
    // B left behind, alongside writing A's data.
    await act(async () => {
      resolveFetch(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { ok: true } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
      await mutateAPromise;
    });

    expect(result.current.error).toBeNull();
    expect(result.current.data).toEqual({ ok: true });
  });

  it('skips the gate and records no validation deny for an already-aborted signal (F2)', async () => {
    // A real fetch rejects an already-aborted signal with an AbortError; mimic
    // that instead of relying on an untyped mock return so the mutate's own
    // abort handling (not the mock) is what's under test.
    const fetchSpy = vi.fn((_url: string, init?: RequestInit) => {
      if (init?.signal?.aborted) {
        return Promise.reject(new DOMException('Aborted', 'AbortError'));
      }
      return new Promise<Response>(() => {});
    });
    vi.stubGlobal('fetch', fetchSpy);

    const { result } = renderHook(() =>
      useAction(stub, { schema: titleSchema })
    );

    let outcome!: MutateResult<{ ok: boolean }>;
    await act(async () => {
      outcome = await result.current.mutate(
        { title: '' },
        { signal: AbortSignal.abort() }
      );
    });

    expect(outcome.ok).toBe(false);
    if (!isAbortedArm(outcome)) {
      throw new Error(
        `expected an aborted arm, got ${JSON.stringify(outcome)}`
      );
    }
    expect(outcome.error.message).not.toBe('Validation failed');
    expect(result.current.error?.message).not.toBe('Validation failed');

    const recorded = getLastActionResult({
      __module: stub.__module,
      __action: stub.__action,
    });
    expect(getValidationIssues(recorded)).toBeNull();
  });

  it('records no validation deny when the caller aborts DURING async validation', async () => {
    // An async schema that resolves INVALID after a tick, so the caller can abort
    // while validation is in flight (the gate's entry check has already passed).
    const asyncInvalidSchema: StandardSchemaV1<unknown, { title: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate: async () => {
          await Promise.resolve();
          return { issues: [{ message: 'too short', path: ['title'] }] };
        },
      },
    };
    const fetchSpy = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchSpy);

    const { result } = renderHook(() =>
      useAction(stub, { schema: asyncInvalidSchema })
    );

    const controller = new AbortController();
    let outcome!: MutateResult<{ ok: boolean }>;
    await act(async () => {
      const p = result.current.mutate(
        { title: '' },
        { signal: controller.signal }
      );
      controller.abort(); // lands while the async validate is still awaiting
      outcome = await p;
    });

    // Cancelled: no spurious validation error, no deny recorded, no request.
    expect(outcome.ok).toBe(false);
    if (!isAbortedArm(outcome)) {
      throw new Error(
        `expected an aborted arm, got ${JSON.stringify(outcome)}`
      );
    }
    expect(outcome.error.message).not.toBe('Validation failed');
    expect(result.current.error?.message).not.toBe('Validation failed');
    expect(fetchSpy).not.toHaveBeenCalled();

    const recorded = getLastActionResult({
      __module: stub.__module,
      __action: stub.__action,
    });
    expect(getValidationIssues(recorded)).toBeNull();
  });
});

describe('mutate result arms', () => {
  afterEach(() => clearLastActionResult('movies', 'create'));

  function jsonResponse(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  it('returns a structural deny arm preserving status, message, code and data', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(403, {
          __outcome: 'deny',
          status: 403,
          message: 'Nope',
          code: 'FORBIDDEN',
          data: { reason: 'quota' },
        })
      )
    );

    const { result } = renderHook(() => useAction(stub));
    let outcome!: MutateResult<{ ok: boolean }>;
    await act(async () => {
      outcome = await result.current.mutate({ title: 'Dune' });
    });

    expect(outcome).toEqual({
      ok: false,
      kind: 'deny',
      deny: {
        status: 403,
        message: 'Nope',
        code: 'FORBIDDEN',
        data: { reason: 'quota' },
      },
    });
  });

  it('keeps the hook error state and onError firing on a deny (behavior parity)', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(403, { __outcome: 'deny', status: 403, message: 'Nope' })
        )
    );

    const onError = vi.fn();
    const { result } = renderHook(() => useAction(stub, { onError }));
    await act(async () => {
      await result.current.mutate({ title: 'Dune' });
    });

    expect(onError).toHaveBeenCalledOnce();
    expect(denyArm(onError.mock.calls[0]?.[0]).message).toBe('Nope');
    expect(result.current.error?.message).toBe('Nope');
    // ...and the action-result store still records the deny for
    // useActionResult / <FieldError> readers.
    expect(
      getLastActionResult({ __module: 'movies', __action: 'create' })
    ).toMatchObject({ kind: 'deny', status: 403, message: 'Nope' });
  });

  it('returns the error arm for a server error envelope', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(500, { __outcome: 'error', message: 'Boom' })
        )
    );

    const { result } = renderHook(() => useAction(stub));
    let outcome!: MutateResult<{ ok: boolean }>;
    await act(async () => {
      outcome = await result.current.mutate({ title: 'Dune' });
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) throw new Error('expected a failure');
    expect(outcome.kind).toBe('error');
    if (outcome.kind !== 'error') throw new Error('expected the error arm');
    expect(outcome.error.message).toBe('Boom');
  });

  it('returns the error arm for a transport failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    const { result } = renderHook(() => useAction(stub));
    let outcome!: MutateResult<{ ok: boolean }>;
    await act(async () => {
      outcome = await result.current.mutate({ title: 'Dune' });
    });

    expect(outcome).toMatchObject({ ok: false, kind: 'error' });
  });

  it('carries kind: success on the success arm', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(200, { __outcome: 'success', data: { ok: true } })
        )
    );

    const { result } = renderHook(() => useAction(stub));
    let outcome!: MutateResult<{ ok: boolean }>;
    await act(async () => {
      outcome = await result.current.mutate({ title: 'Dune' });
    });

    expect(outcome).toEqual({
      ok: true,
      kind: 'success',
      data: { ok: true },
    });
  });
});

describe('the deny arm keeps the validation envelope out of the typed data channel', () => {
  afterEach(() => clearLastActionResult('movies', 'create'));

  // The exact wire shape `pageActionsHandler` emits when an action's `input`
  // schema rejects the payload (pinned server-side by
  // packages/server/src/__tests__/standard-schema-validation.test.ts: a 422
  // deny whose `data` is the reserved issues bag). Nothing about that envelope
  // is derived from the action's guards, so claiming it as the guard-inferred
  // deny data would be a type lie a caller can dereference.
  const serverValidationDeny = {
    __outcome: 'deny',
    status: 422,
    message: VALIDATION_FAILED_MESSAGE,
    data: {
      [VALIDATION_ISSUES_KEY]: [{ path: ['title'], message: 'Required' }],
    },
  };

  it('routes a server-side schema failure to `issues`, leaving `data` unset', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(serverValidationDeny), {
          status: 422,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const { result } = renderHook(() => useAction(stub));
    let outcome!: MutateResult<{ ok: boolean }>;
    await act(async () => {
      outcome = await result.current.mutate({ title: '' });
    });

    const record = denyArm(outcome);
    expect(record.data).toBeUndefined();
    expect(record.issues).toEqual([{ path: ['title'], message: 'Required' }]);
    expect(record).toEqual({
      status: 422,
      message: VALIDATION_FAILED_MESSAGE,
      issues: [{ path: ['title'], message: 'Required' }],
    });
  });

  it('leaves a guard deny in `data` with no `issues`', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            __outcome: 'deny',
            status: 401,
            message: 'auth',
            code: 'UNAUTHORIZED',
            data: { loginUrl: '/login' },
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );

    const { result } = renderHook(() => useAction(stub));
    let outcome!: MutateResult<{ ok: boolean }>;
    await act(async () => {
      outcome = await result.current.mutate({ title: 'Dune' });
    });

    const record = denyArm(outcome);
    expect(record.issues).toBeUndefined();
    expect(record.data).toEqual({ loginUrl: '/login' });
  });

  it('keeps getValidationIssues working off the action-result store (regression)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(serverValidationDeny), {
          status: 422,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );

    const { result } = renderHook(() => useAction(stub));
    await act(async () => {
      await result.current.mutate({ title: '' });
    });

    // The store is a separate, type-erased channel and is deliberately
    // unchanged: <FieldError> / useFieldErrors still read the issues from
    // `data` there.
    const recorded = getLastActionResult({
      __module: 'movies',
      __action: 'create',
    });
    expect(getValidationIssues(recorded)).toEqual([
      { path: ['title'], message: 'Required' },
    ]);
  });
});

describe('useAction: an outcome thrown inside a streaming action', () => {
  const streamingStub = {
    __module: 'x',
    __action: 'go',
  } as unknown as ActionRef<unknown, unknown, number | undefined>;

  async function run(
    envelope: object,
    options: UseActionOptions<unknown, unknown, number | undefined> = {}
  ) {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            `data: 1\n\ndata: \n\nevent: error\ndata: ${JSON.stringify(envelope)}\n\n`,
            { headers: { 'Content-Type': 'text/event-stream' } }
          )
        )
    );
    const hook = renderHook(() => useAction(streamingStub, options));
    let result!: MutateResult<unknown>;
    await act(async () => {
      result = await hook.result.current.mutate({});
    });
    return { result, hook };
  }

  it('resolves a deny to the deny arm, after the chunks', async () => {
    const chunks: unknown[] = [];
    const { result, hook } = await run(
      {
        __outcome: 'deny',
        status: 409,
        message: 'Seat taken',
        data: { seat: 4 },
        code: 'CONFLICT',
      },
      { onChunk: (c) => chunks.push(c) }
    );
    expect(chunks).toEqual([1, undefined]);
    expect(denyArm(result)).toEqual({
      status: 409,
      message: 'Seat taken',
      data: { seat: 4 },
      code: 'CONFLICT',
    });
    expect(hook.result.current.error?.message).toBe('Seat taken');
    expect(getLastActionResult({ __module: 'x', __action: 'go' })?.kind).toBe(
      'deny'
    );
  });

  it('navigates on a redirect', async () => {
    const assign = vi.fn();
    Object.defineProperty(window.location, 'assign', {
      configurable: true,
      value: assign,
    });
    const { result } = await run({
      __outcome: 'redirect',
      to: '/login',
      status: 302,
    });
    expect(assign).toHaveBeenCalledWith('/login');
    expect(isNavigatedArm(result)).toBe(true);
  });

  it('reports a timeout as a TimeoutError', async () => {
    const { result } = await run({ __outcome: 'timeout', timeoutMs: 50 });
    expect(errorArm(result)).toBeInstanceOf(TimeoutError);
  });
});
