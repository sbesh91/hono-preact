// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  render,
  screen,
  act,
  cleanup,
  waitFor,
  renderHook,
} from '@testing-library/preact';
import { makeActionRef } from '../action.js';
import { useOptimisticAction, OPTIMISTIC_BRAND } from '../optimistic-action.js';
import { ReloadContext } from '../reload-context.js';
import type { ActionRef } from '../action.js';

const stub = {
  __module: 'movies',
  __action: 'create',
} as unknown as ActionRef<{ title: string }, { id: number; title: string }>;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useOptimisticAction', () => {
  it('shows optimistic value while mutation is in flight', async () => {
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

    function TestComponent({ base }: { base: string[] }) {
      const { mutate, value } = useOptimisticAction(stub, {
        base,
        apply: (current, payload) => [...current, payload.title],
        invalidate: { refetchActive: true },
      });
      return (
        <div>
          <button onClick={() => mutate({ title: 'Dune' })}>go</button>
          <ul data-testid="list">
            {value.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      );
    }

    render(<TestComponent base={['Alien']} />);
    await act(async () => {
      screen.getByRole('button').click();
    });

    expect(screen.getByTestId('list')).toHaveTextContent('Alien');
    expect(screen.getByTestId('list')).toHaveTextContent('Dune');

    // Cleanup the in-flight fetch so the test can finish
    await act(async () => {
      resolveFetch(
        new Response(
          JSON.stringify({
            __outcome: 'success',
            data: { id: 1, title: 'Dune' },
          }),
          { status: 200 }
        )
      );
    });
  });

  it('reverts to base on mutation failure', async () => {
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
      const { mutate, value, error } = useOptimisticAction(stub, {
        base: ['Alien'],
        apply: (current, payload) => [...current, payload.title],
        invalidate: { refetchActive: true },
      });
      return (
        <div>
          <button onClick={() => mutate({ title: 'Dune' })}>go</button>
          <ul data-testid="list">
            {value.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <span data-testid="err">{error?.message ?? 'none'}</span>
        </div>
      );
    }

    render(<TestComponent />);
    await act(async () => {
      screen.getByRole('button').click();
    });

    await screen.findByText('DB error');
    expect(screen.getByTestId('list')).toHaveTextContent('Alien');
    expect(screen.getByTestId('list')).not.toHaveTextContent('Dune');
  });

  it('calls user-supplied onSuccess(data) without exposing snapshot', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            __outcome: 'success',
            data: { id: 1, title: 'Dune' },
          }),
          { status: 200 }
        )
      )
    );
    const onSuccess = vi.fn();

    function TestComponent() {
      const { mutate } = useOptimisticAction(stub, {
        base: ['Alien'],
        apply: (current, payload) => [...current, payload.title],
        invalidate: { refetchActive: true },
        onSuccess,
      });
      return <button onClick={() => mutate({ title: 'Dune' })}>go</button>;
    }

    render(
      <ReloadContext.Provider value={{ reload: vi.fn(), reloading: false }}>
        <TestComponent />
      </ReloadContext.Provider>
    );
    await act(async () => {
      screen.getByRole('button').click();
    });

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess).toHaveBeenCalledWith({ id: 1, title: 'Dune' });
    // Verify only one argument was passed (no snapshot leak)
    expect(onSuccess.mock.calls[0]).toHaveLength(1);
  });

  it('threads TChunk through to onChunk for a streaming action stub', async () => {
    // Smoke test for the TChunk generic. Previously the optimistic wrapper
    // hard-coded TChunk = never, so a streaming action could not be wrapped
    // with typed onChunk. Now `TChunk` is inferred from the stub's third
    // generic and propagates into the onChunk callback signature.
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

    type Chunk = { progress: number };
    const streamStub = {
      __module: 'movies',
      __action: 'upload',
    } as unknown as ActionRef<
      { title: string },
      { id: number; title: string },
      Chunk
    >;
    const onChunk = vi.fn<(chunk: Chunk) => void>();

    function TestComponent() {
      const { mutate, value } = useOptimisticAction<
        { title: string },
        { id: number; title: string },
        string[],
        Chunk
      >(streamStub, {
        base: ['Alien'],
        apply: (current, payload) => [...current, payload.title],
        onChunk,
      });
      return (
        <>
          <button onClick={() => mutate({ title: 'Dune' })}>go</button>
          <span data-testid="value">{value.join(',')}</span>
        </>
      );
    }

    render(<TestComponent />);
    await act(async () => {
      screen.getByRole('button').click();
    });

    await waitFor(() => expect(onChunk).toHaveBeenCalledTimes(2));
    expect(onChunk).toHaveBeenNthCalledWith(1, { progress: 50 });
    expect(onChunk).toHaveBeenNthCalledWith(2, { progress: 100 });
  });

  it('calls user-supplied onError(err) without exposing snapshot', async () => {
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
    const onError = vi.fn();

    function TestComponent() {
      const { mutate } = useOptimisticAction(stub, {
        base: ['Alien'],
        apply: (current, payload) => [...current, payload.title],
        invalidate: { refetchActive: true },
        onError,
      });
      return <button onClick={() => mutate({ title: 'Dune' })}>go</button>;
    }

    render(<TestComponent />);
    await act(async () => {
      screen.getByRole('button').click();
    });

    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    expect(onError).toHaveBeenCalledWith(expect.any(Error));
    expect(onError.mock.calls[0]).toHaveLength(1);
  });

  it('handles concurrent mutations: first settles, second still optimistic', async () => {
    const resolvers: Array<(v: Response) => void> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((r) => {
            resolvers.push(r);
          })
      )
    );

    function TestComponent({ base }: { base: string[] }) {
      const { mutate, value } = useOptimisticAction(stub, {
        base,
        apply: (current, payload) => [...current, payload.title],
        invalidate: { refetchActive: true },
      });
      return (
        <div>
          <button data-testid="add-a" onClick={() => mutate({ title: 'A' })}>
            A
          </button>
          <button data-testid="add-b" onClick={() => mutate({ title: 'B' })}>
            B
          </button>
          <ul data-testid="list">
            {value.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      );
    }

    const { rerender } = render(<TestComponent base={['Alien']} />);

    await act(async () => {
      screen.getByTestId('add-a').click();
    });
    await act(async () => {
      screen.getByTestId('add-b').click();
    });

    // Both optimistic
    expect(screen.getByTestId('list')).toHaveTextContent('Alien');
    expect(screen.getByTestId('list')).toHaveTextContent('A');
    expect(screen.getByTestId('list')).toHaveTextContent('B');

    // Resolve A
    await act(async () => {
      resolvers[0]!(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { id: 1, title: 'A' } }),
          { status: 200 }
        )
      );
    });

    // Simulate the loader refetch by rerendering with a new base reference (A confirmed)
    rerender(<TestComponent base={['Alien', 'A']} />);

    // A is now from base (server-confirmed); B is still optimistic
    expect(screen.getByTestId('list')).toHaveTextContent('Alien');
    expect(screen.getByTestId('list')).toHaveTextContent('A');
    expect(screen.getByTestId('list')).toHaveTextContent('B');

    // Resolve B
    await act(async () => {
      resolvers[1]!(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { id: 2, title: 'B' } }),
          { status: 200 }
        )
      );
    });

    // Refetch reflects both
    rerender(<TestComponent base={['Alien', 'A', 'B']} />);
    expect(screen.getByTestId('list')).toHaveTextContent('Alien');
    expect(screen.getByTestId('list')).toHaveTextContent('A');
    expect(screen.getByTestId('list')).toHaveTextContent('B');
  });
});

describe('useOptimisticAction stub-compatibility', () => {
  const stubWithMeta = makeActionRef(
    async (_ctx, p: { text: string }) => ({ id: 1, ...p }),
    {
      __module: 'pages/test.server',
      __action: 'addTodo',
    }
  );
  const apply = (current: { text: string }[], payload: { text: string }) => [
    ...current,
    payload,
  ];

  it('return value carries __module and __action from the stub', () => {
    vi.stubGlobal('fetch', vi.fn());
    const { result } = renderHook(() =>
      useOptimisticAction(stubWithMeta, { base: [], apply })
    );
    expect(result.current.__module).toBe('pages/test.server');
    expect(result.current.__action).toBe('addTodo');
  });

  it('return value carries the OPTIMISTIC_BRAND with apply and addOptimistic', () => {
    vi.stubGlobal('fetch', vi.fn());
    const { result } = renderHook(() =>
      useOptimisticAction(stubWithMeta, { base: [], apply })
    );
    const brand = (result.current as unknown as Record<symbol, unknown>)[
      OPTIMISTIC_BRAND
    ];
    expect(brand).toBeTruthy();
    const binding = brand as {
      apply: typeof apply;
      addOptimistic: (p: { text: string }) => unknown;
    };
    expect(typeof binding.apply).toBe('function');
    expect(typeof binding.addOptimistic).toBe('function');
    expect(binding.apply([], { text: 'a' })).toEqual([{ text: 'a' }]);
  });

  it('return value still satisfies the imperative UseActionResult shape', () => {
    vi.stubGlobal('fetch', vi.fn());
    const { result } = renderHook(() =>
      useOptimisticAction(stubWithMeta, { base: [], apply })
    );
    expect(typeof result.current.mutate).toBe('function');
    expect(result.current.pending).toBe(false);
    expect(result.current.value).toEqual([]);
  });
});
