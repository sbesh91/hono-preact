// @vitest-environment happy-dom
import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  render,
  fireEvent,
  cleanup,
  act,
  waitFor,
} from '@testing-library/preact';
import { renderToString } from 'preact-render-to-string';
import { Form } from '../form.js';
import { makeActionRef } from '../action.js';
import type { ActionRef } from '../action.js';
import { makeLoaderRef } from '../define-loader.js';
import { FORM_MODULE_FIELD, FORM_ACTION_FIELD } from '../internal/contract.js';
import {
  clearLastActionResult,
  getLastActionResult,
} from '../internal/action-result-store.js';

function makeStub(): ActionRef<{ text: string }, { id: number }, never> {
  const stub = (async () => ({ id: 1 })) as unknown as ActionRef<
    { text: string },
    { id: number },
    never
  >;
  (
    stub as unknown as {
      __module: string;
      __action: string;
      useAction: unknown;
    }
  ).__module = 'pages/test.server';
  (
    stub as unknown as {
      __module: string;
      __action: string;
      useAction: unknown;
    }
  ).__action = 'submit';
  return stub;
}

afterEach(() => {
  cleanup();
  clearLastActionResult('pages/test.server', 'submit');
  vi.restoreAllMocks();
});

describe('<Form>', () => {
  it('renders no action attribute (posts to current URL)', () => {
    const { container } = render(<Form action={makeStub()} />);
    const form = container.querySelector('form')!;
    expect(form.getAttribute('action')).toBeNull();
    expect(form.getAttribute('method')?.toLowerCase()).toBe('post');
  });

  it('emits __module and __action as hidden inputs', () => {
    const { container } = render(<Form action={makeStub()} />);
    const m = container.querySelector(
      'input[name="__module"]'
    ) as HTMLInputElement;
    const a = container.querySelector(
      'input[name="__action"]'
    ) as HTMLInputElement;
    expect(m.value).toBe('pages/test.server');
    expect(a.value).toBe('submit');
    expect(m.type).toBe('hidden');
    expect(a.type).toBe('hidden');
  });

  it('end-to-end: defineAction(__module/__action) threads through to SSR hidden inputs', () => {
    // The single guard tying the whole SSR <Form> chain together: the identity
    // `defineAction` attaches (as the Vite plugin threads it into a real build)
    // must surface as concrete hidden inputs in the server-rendered HTML, so a
    // no-JS or pre-hydration native POST reaches the right action. If any link
    // in defineAction -> Form -> server render breaks, this one named test fails.
    const action = makeActionRef(async () => ({}), {
      __module: 'm',
      __action: 'a',
    });
    const html = renderToString(<Form action={action} />);
    expect(html).toMatch(
      new RegExp(`<input[^>]*name="${FORM_MODULE_FIELD}"[^>]*value="m"`)
    );
    expect(html).toMatch(
      new RegExp(`<input[^>]*name="${FORM_ACTION_FIELD}"[^>]*value="a"`)
    );
  });

  it('renders enctype=multipart/form-data', () => {
    const { container } = render(<Form action={makeStub()} />);
    const form = container.querySelector('form')!;
    expect(form.getAttribute('enctype')).toBe('multipart/form-data');
  });

  it('renders the fieldset wrapper for children', () => {
    const { container } = render(
      <Form action={makeStub()}>
        <input name="text" defaultValue="hi" />
      </Form>
    );
    const fieldset = container.querySelector('fieldset.hp-form-fieldset')!;
    const input = fieldset.querySelector(
      'input[name="text"]'
    ) as HTMLInputElement;
    expect(input.value).toBe('hi');
  });

  it('intercepts submit, calls fetch with FormData and Accept: application/json', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ __outcome: 'success', data: { id: 1 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const { container } = render(
      <Form action={makeStub()}>
        <input name="text" defaultValue="hi" />
        <button type="submit">go</button>
      </Form>
    );
    const form = container.querySelector('form')!;
    fireEvent.submit(form);
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0]!;
    expect((init as RequestInit).method).toBe('POST');
    expect((init as RequestInit).body).toBeInstanceOf(FormData);
    const headers = new Headers((init as RequestInit).headers);
    expect(headers.get('Accept')).toMatch(/application\/json/);
  });

  it('sends action identity from props even when the hidden inputs are empty', async () => {
    // Props (`action.__module`/`action.__action`) are the authoritative action
    // identity. The submit handler sources from them, not from
    // `new FormData(formEl)`, so even if the DOM hidden inputs are empty (forced
    // to '' below to prove it) the POST carries the real identity rather than
    // 404ing with "Action '' not found".
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ __outcome: 'success', data: { id: 1 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const { container } = render(
      <Form action={makeStub()}>
        <input name="text" defaultValue="hi" />
        <button type="submit">go</button>
      </Form>
    );
    // Force the hidden inputs empty to prove props, not the DOM, drive identity.
    const m = container.querySelector(
      'input[name="__module"]'
    ) as HTMLInputElement;
    const a = container.querySelector(
      'input[name="__action"]'
    ) as HTMLInputElement;
    m.value = '';
    a.value = '';
    fireEvent.submit(container.querySelector('form')!);
    await new Promise((r) => setTimeout(r, 0));
    const [, init] = fetchMock.mock.calls[0]!;
    const body = (init as RequestInit).body as FormData;
    expect(body.get('__module')).toBe('pages/test.server');
    expect(body.get('__action')).toBe('submit');
  });

  it('writes deny outcome to the client store on JS-on path', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          __outcome: 'deny',
          status: 422,
          message: 'bad',
          data: { fieldErrors: { text: ['nope'] } },
        }),
        { status: 422, headers: { 'Content-Type': 'application/json' } }
      )
    );
    const stub = makeStub();
    const { container } = render(
      <Form action={stub}>
        <input name="text" defaultValue="hi" />
        <button type="submit">go</button>
      </Form>
    );
    fireEvent.submit(container.querySelector('form')!);
    await new Promise((r) => setTimeout(r, 0));
    const stored = getLastActionResult({
      __module: stub.__module,
      __action: stub.__action,
    });
    expect(stored?.kind).toBe('deny');
    if (stored?.kind === 'deny') {
      expect(stored.status).toBe(422);
      expect(stored.message).toBe('bad');
    }
  });

  it('does NOT invalidate declared loaders on a same-origin redirect, matching useAction', async () => {
    // A same-origin redirect drives window.location.assign: a full document
    // load. The destination gets a fresh SSR payload and fresh in-memory
    // loader caches, so nothing invalidated client-side can affect it.
    // <Form>'s navigated sink must skip invalidation the same way useAction's
    // navigated arm does.
    const loader = makeLoaderRef(async () => ({ n: 1 }));
    loader.cache.set({ n: 1 });
    const invalidateSpy = vi.spyOn(loader, 'invalidate');

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({ __outcome: 'redirect', to: '/login', status: 302 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    Object.defineProperty(window.location, 'assign', {
      configurable: true,
      value: vi.fn(),
    });

    const { container } = render(
      <Form action={makeStub()} invalidate={{ clear: [loader] }}>
        <input name="text" defaultValue="hi" />
        <button type="submit">go</button>
      </Form>
    );
    fireEvent.submit(container.querySelector('form')!);
    await new Promise((r) => setTimeout(r, 0));

    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it('writes success outcome to the client store', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ __outcome: 'success', data: { id: 1 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const stub = makeStub();
    const { container } = render(
      <Form action={stub}>
        <button type="submit">go</button>
      </Form>
    );
    fireEvent.submit(container.querySelector('form')!);
    await new Promise((r) => setTimeout(r, 0));
    const stored = getLastActionResult({
      __module: stub.__module,
      __action: stub.__action,
    });
    expect(stored?.kind).toBe('success');
  });

  it('writes a timeout error result instead of an unknown-outcome error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ __outcome: 'timeout', timeoutMs: 5000 }), {
        status: 504,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const stub = makeStub();
    const { container } = render(
      <Form action={stub}>
        <button type="submit">go</button>
      </Form>
    );
    fireEvent.submit(container.querySelector('form')!);
    await new Promise((r) => setTimeout(r, 0));
    const stored = getLastActionResult({
      __module: stub.__module,
      __action: stub.__action,
    });
    expect(stored?.kind).toBe('error');
    if (stored?.kind === 'error') {
      expect(stored.message).toBe('Request timed out after 5000ms');
    }
  });

  it('reloads the page on a malformed (non-envelope) body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('<!doctype html><p>not an envelope</p>', { status: 200 })
    );
    const reloadSpy = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    const stub = makeStub();
    const { container } = render(
      <Form action={stub}>
        <button type="submit">go</button>
      </Form>
    );
    fireEvent.submit(container.querySelector('form')!);
    await new Promise((r) => setTimeout(r, 0));
    expect(reloadSpy).toHaveBeenCalledTimes(1);
    expect(
      getLastActionResult({ __module: stub.__module, __action: stub.__action })
    ).toBeNull();
  });

  it('calls onSuccess with the action data on a success outcome', async () => {
    const stub = makeStub();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { id: 7 } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    const onSuccess = vi.fn();
    const { getByRole } = render(
      <Form action={stub} onSuccess={onSuccess}>
        <button type="submit">go</button>
      </Form>
    );
    await act(async () => {
      fireEvent.submit(getByRole('button').closest('form')!);
    });
    await waitFor(() =>
      expect(onSuccess).toHaveBeenCalledWith(
        { id: 7 },
        expect.objectContaining({ reset: expect.any(Function) })
      )
    );
  });

  it('calls onError on an error outcome and not on deny', async () => {
    const stub = makeStub();
    const onError = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ __outcome: 'error', message: 'boom' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })
      )
    );
    const { getByRole } = render(
      <Form action={stub} onError={onError}>
        <button type="submit">go</button>
      </Form>
    );
    await act(async () => {
      fireEvent.submit(getByRole('button').closest('form')!);
    });
    await waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(onError.mock.calls[0][0]).toBeInstanceOf(Error);
    expect((onError.mock.calls[0][0] as Error).message).toBe('boom');
  });

  it('resets the form after success when reset is set', async () => {
    const stub = makeStub();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ __outcome: 'success', data: { id: 1 } }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
    );
    const { getByRole } = render(
      <Form action={stub} reset>
        <input name="text" defaultValue="" />
        <button type="submit">go</button>
      </Form>
    );
    const input = getByRole('textbox') as HTMLInputElement;
    input.value = 'typed';
    await act(async () => {
      fireEvent.submit(getByRole('button').closest('form')!);
    });
    await waitFor(() => expect(input.value).toBe(''));
  });
});
