// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from '@testing-library/preact';
import { renderToString } from 'preact-render-to-string';
import { useState } from 'preact/hooks';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { useAction } from '../action.js';
import { ActionResultContext } from '../action-result-context.js';
import { Form } from '../form.js';
import { VALIDATION_ISSUES_KEY } from '../internal/contract.js';
import { getActionInternals } from '../internal/action-internals.js';
import { FieldError } from '../use-field-errors.js';
import {
  answers,
  holdRequests,
  settle,
  uniqueStub,
  type SentRequest,
} from './submission-harness.js';

type Task = { title: string; done?: string; size?: string };
let sent: SentRequest[];

const titleIssue = {
  [VALIDATION_ISSUES_KEY]: [{ message: 'Too short', path: ['title'] }],
};

const schemaThat = (
  validate: StandardSchemaV1<unknown, Task>['~standard']['validate']
): StandardSchemaV1<unknown, Task> => ({
  '~standard': { version: 1, vendor: 'test', validate },
});
const rejects = schemaThat(() => ({
  issues: [{ message: 'Required', path: ['title'] }],
}));

const forms = (root: Element) => [...root.querySelectorAll('form')];
const locked = (root: Element) =>
  [...root.querySelectorAll('fieldset')].map((f) => f.disabled);
const submit = async (form: HTMLFormElement) => {
  await act(() => void fireEvent.submit(form));
  await settle();
};

beforeEach(() => {
  sent = holdRequests();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<Form> submission', () => {
  it('submits a bare stub', async () => {
    const { container } = render(
      <Form action={uniqueStub<Task>()}>
        <input name="title" value="a" />
      </Form>
    );
    await submit(forms(container)[0]!);
    const body = sent[0]!.init.body;
    if (!(body instanceof FormData)) throw new Error('expected FormData');
    expect(body.get('title')).toBe('a');
    expect(locked(container)).toEqual([true]);
    await sent[0]!.answer(answers.success());
    expect(locked(container)).toEqual([false]);
  });

  it('sends every file under one name', async () => {
    const { container } = render(
      <Form action={uniqueStub<Task>()}>
        <input name="title" value="a" />
        <input name="tag" value="x" />
        <input name="tag" value="y" />
      </Form>
    );
    await submit(forms(container)[0]!);
    const body = sent[0]!.init.body;
    if (!(body instanceof FormData)) throw new Error('expected FormData');
    expect(body.getAll('tag')).toEqual(['x', 'y']);
  });

  function Fields({ reset }: { reset?: boolean | (keyof Task)[] }) {
    const [stub] = useState(() => uniqueStub<Task>());
    return (
      <Form action={stub} reset={reset}>
        <input name="title" defaultValue="" />
        <input name="done" type="checkbox" />
        <select name="size">
          <option value="s">s</option>
          <option value="l">l</option>
        </select>
      </Form>
    );
  }
  async function fillAndSend(root: Element, answer: Response) {
    const title = root.querySelector<HTMLInputElement>('[name=title]')!;
    const done = root.querySelector<HTMLInputElement>('[name=done]')!;
    const size = root.querySelector<HTMLSelectElement>('[name=size]')!;
    title.value = 'typed';
    done.checked = true;
    size.value = 'l';
    await submit(forms(root)[0]!);
    await sent[0]!.answer(answer);
    return [title.value, done.checked, size.value];
  }

  it('resets every field when reset is set', async () => {
    const { container } = render(<Fields reset />);
    expect(await fillAndSend(container, answers.success())).toEqual([
      '',
      false,
      's',
    ]);
  });

  it('resets only the fields it names', async () => {
    const { container } = render(<Fields reset={['title', 'done']} />);
    expect(await fillAndSend(container, answers.success())).toEqual([
      '',
      false,
      'l',
    ]);
  });

  it('keeps what was typed when the submission fails', async () => {
    const { container } = render(<Fields reset />);
    expect(await fillAndSend(container, answers.deny())).toEqual([
      'typed',
      true,
      'l',
    ]);
  });

  it('keeps what was typed when the response is malformed', async () => {
    const reload = vi
      .spyOn(window.location, 'reload')
      .mockImplementation(() => {});
    const { container } = render(<Fields reset />);
    expect(await fillAndSend(container, answers.malformed())).toEqual([
      'typed',
      true,
      'l',
    ]);
    expect(reload).not.toHaveBeenCalled();
  });

  it.each(['hook value', 'stub'] as const)(
    'locks and marks only the submitting form, sharing one %s',
    async (kind) => {
      const stub = uniqueStub<Task>();
      function Page() {
        const action = useAction(stub);
        const shared = kind === 'stub' ? stub : action;
        return (
          <>
            {['a', 'b'].map((value) => (
              <Form key={value} action={shared}>
                <input name="title" value={value} />
                <FieldError name="title" />
              </Form>
            ))}
          </>
        );
      }
      const { container } = render(<Page />);
      await submit(forms(container)[1]!);
      expect(locked(container)).toEqual([false, true]);
      await sent[0]!.answer(answers.deny(titleIssue));
      expect(locked(container)).toEqual([false, false]);
      expect(forms(container).map((f) => f.textContent)).toEqual([
        '',
        'Too short',
      ]);
    }
  );

  it("keeps a parent's submission running when the form unmounts", async () => {
    const stub = uniqueStub<Task>();
    const onSuccess = vi.fn();
    let close!: () => void;
    function Page() {
      const [open, setOpen] = useState(true);
      close = () => setOpen(false);
      const action = useAction(stub, { onSuccess: () => onSuccess() });
      return open ? <Form action={action} reset /> : null;
    }
    const { container } = render(<Page />);
    await submit(forms(container)[0]!);
    await act(() => close());
    expect(sent[0]!.aborted).toBe(false);
    await sent[0]!.answer(answers.success());
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('aborts its own submission when a stub form unmounts', async () => {
    const { container, unmount } = render(<Form action={uniqueStub<Task>()} />);
    await submit(forms(container)[0]!);
    unmount();
    expect(sent[0]!.aborted).toBe(true);
  });

  it('can close in onSuccess with reset set', async () => {
    const stub = uniqueStub<Task>();
    function Page() {
      const [open, setOpen] = useState(true);
      const action = useAction(stub, { onSuccess: () => setOpen(false) });
      return open ? <Form action={action} reset /> : <p>closed</p>;
    }
    const { container } = render(<Page />);
    await submit(forms(container)[0]!);
    await sent[0]!.answer(answers.success());
    expect(container.innerHTML).toBe('<p>closed</p>');
  });

  it('never locks for a payload the schema rejects', async () => {
    const stub = uniqueStub<Task>();
    let everLocked = false;
    function Page() {
      const action = useAction(stub, { schema: rejects });
      return (
        <Form action={action}>
          <input name="title" value="" />
          <FieldError name="title" />
        </Form>
      );
    }
    const { container } = render(<Page />);
    const fieldset = container.querySelector('fieldset')!;
    const seen = new MutationObserver(() => {
      everLocked ||= fieldset.disabled;
    });
    seen.observe(fieldset, { attributes: true });
    await submit(forms(container)[0]!);
    await waitFor(() =>
      expect(forms(container)[0]!.textContent).toBe('Required')
    );
    seen.disconnect();
    expect(everLocked).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it('sends one request when submitted twice during validation', async () => {
    const stub = uniqueStub<Task>();
    let pass!: () => void;
    const validated = new Promise<void>((resolve) => {
      pass = resolve;
    });
    const slow = schemaThat(async (value) => {
      await validated;
      return { value: value as Task };
    });
    function Page() {
      return (
        <Form action={useAction(stub, { schema: slow })}>
          <input name="title" value="a" />
        </Form>
      );
    }
    const { container } = render(<Page />);
    const form = forms(container)[0]!;
    await submit(form);
    await submit(form);
    pass();
    await waitFor(() => expect(sent).toHaveLength(1));
    await settle();
    expect(sent).toHaveLength(1);
  });

  it('resets when onSuccess switches the form to another action', async () => {
    const create = uniqueStub<Task>();
    const update = uniqueStub<Task>();
    const switched = vi.fn();
    function Page() {
      const [editing, setEditing] = useState(true);
      if (!editing) switched();
      const creating = useAction(create);
      const updating = useAction(update, {
        onSuccess: () => setEditing(false),
      });
      return (
        <Form action={editing ? updating : creating} reset>
          <input name="title" />
        </Form>
      );
    }
    const { container } = render(<Page />);
    const title = container.querySelector<HTMLInputElement>('[name=title]')!;
    title.value = 'edited';
    // No `act` from here on: it holds the re-render back until the submission
    // has finished, and in a browser the re-render comes first.
    fireEvent.submit(forms(container)[0]!);
    await waitFor(() => expect(sent).toHaveLength(1));
    sent[0]!.answerNow(answers.success());
    await waitFor(() => expect(switched).toHaveBeenCalled());
    await waitFor(() => expect(title.value).toBe(''));
  });

  /** A form whose schema rejects a short title, already past its first submit. */
  const editedForm = async () => {
    const schema = schemaThat(async (value) =>
      (value as Task).title.length > 2
        ? { value: value as Task }
        : { issues: [{ message: 'Required', path: ['title'] }] }
    );
    const create = uniqueStub<Task>();
    const update = uniqueStub<Task>();
    let edit!: () => void;
    function Page() {
      const [editing, setEditing] = useState(false);
      edit = () => setEditing(true);
      const creating = useAction(create, { schema });
      const updating = useAction(update, { schema });
      return (
        <Form action={editing ? updating : creating} reset>
          <input name="title" />
          <FieldError name="title" />
        </Form>
      );
    }
    const { container } = render(<Page />);
    const title = container.querySelector<HTMLInputElement>('[name=title]')!;
    const type = (value: string) => {
      title.value = value;
      fireEvent.input(title);
    };
    await submit(forms(container)[0]!);
    expect(container.textContent).toBe('Required');
    return { container, type, edit: () => edit() };
  };
  const pastDebounce = () =>
    act(async () => void (await new Promise((r) => setTimeout(r, 200))));

  it("does not show the old action's pending field check on the new one", async () => {
    const { container, type, edit } = await editedForm();
    await act(async () => type('x'));
    await act(() => edit());
    expect(container.textContent).toBe('');
    await pastDebounce();
    expect(container.textContent).toBe('');
  });

  it('does not show a field check from before the reset', async () => {
    const { container, type } = await editedForm();
    type('long enough');
    fireEvent.submit(forms(container)[0]!);
    // Typed while the schema was still validating.
    type('long enough!');
    await waitFor(() => expect(sent).toHaveLength(1));
    await sent[0]!.answer(answers.success());
    await pastDebounce();
    expect(container.textContent).toBe('');
  });

  it('follows a changed action and drops the old field errors', async () => {
    const create = uniqueStub<Task>();
    const update = uniqueStub<Task>();
    let edit!: () => void;
    function Page() {
      const [editing, setEditing] = useState(false);
      edit = () => setEditing(true);
      const creating = useAction(create);
      const updating = useAction(update);
      return (
        <Form action={editing ? updating : creating}>
          <input name="title" value="a" />
          <FieldError name="title" />
        </Form>
      );
    }
    const { container } = render(<Page />);
    await submit(forms(container)[0]!);
    await sent[0]!.answer(answers.deny(titleIssue));
    expect(container.textContent).toBe('Too short');
    await act(() => edit());
    expect(container.textContent).toBe('');
    await submit(forms(container)[0]!);
    const body = sent[1]!.init.body;
    if (!(body instanceof FormData)) throw new Error('expected FormData');
    const sentAction = body.get('__action');
    expect(sentAction).toBe(
      container.querySelector<HTMLInputElement>('[name=__action]')!.value
    );
    expect(sentAction).not.toBe(
      (sent[0]!.init.body as FormData).get('__action')
    );
  });

  it('server-renders a hook value with its identity and field errors', () => {
    const stub = uniqueStub<Task>();
    let identity!: { module: string; action: string };
    function Page() {
      const action = useAction(stub);
      const { module, action: name } = getActionInternals(action.mutate);
      identity = { module, action: name };
      return (
        <ActionResultContext.Provider
          value={{
            ...identity,
            kind: 'deny',
            status: 422,
            message: 'nope',
            data: titleIssue,
            submittedPayload: {},
          }}
        >
          <Form action={action}>
            <FieldError name="title" />
          </Form>
        </ActionResultContext.Provider>
      );
    }
    const html = renderToString(<Page />);
    expect(html).toContain(`value="${identity.module}"`);
    expect(html).toContain(`value="${identity.action}"`);
    expect(html).toContain('Too short');
  });
});
