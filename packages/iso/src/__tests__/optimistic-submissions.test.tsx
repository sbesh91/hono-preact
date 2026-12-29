// @vitest-environment happy-dom
// `useOptimistic` against real submissions: how each outcome moves the entry,
// and which submissions a projection sees.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/preact';
import { useAction, type UseActionResult } from '../action.js';
import { Form } from '../form.js';
import { useOptimistic } from '../optimistic.js';
import {
  answers,
  holdRequests,
  manualAction,
  settle,
  uniqueStub,
} from './submission-harness.js';

type Add = { title: string };
type AddAction = UseActionResult<Add, unknown>;

const append = (current: string[], payload: Add) => [...current, payload.title];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'startViewTransition');
});

/** A list that owns its action. Its text is the projection. */
function setup(base = ['x']) {
  const stub = uniqueStub<Add>();
  const sent = holdRequests();
  const results: Promise<unknown>[] = [];
  let add!: AddAction;
  function List({ base }: { base: string[] }) {
    add = useAction(stub);
    return <>{useOptimistic(add, base, append).value.join()}</>;
  }
  const { container, rerender } = render(<List base={base} />);
  return {
    text: () => container.textContent,
    rebase: (next: string[]) => rerender(<List base={next} />),
    async submit(title: string, signal?: AbortSignal) {
      results.push(add.mutate({ title }, { signal }));
      await settle();
    },
    /** Waits for the result itself, since a stream takes several ticks. */
    async answer(index: number, response: Response) {
      await sent[index]!.answer(response);
      await act(async () => void (await results[index]));
    },
  };
}

describe('how an outcome moves an entry', () => {
  it.each([
    ['success', answers.success],
    ['redirect', answers.redirect],
    ['stream that closes without a result', answers.emptyStream],
  ])('%s keeps it until the base changes', async (_name, answer) => {
    vi.spyOn(window.location, 'assign').mockImplementation(() => {});
    const list = setup();
    await list.submit('a');
    expect(list.text()).toBe('x,a');

    await list.answer(0, answer());
    expect(list.text()).toBe('x,a');

    list.rebase(['x', 'saved a']);
    expect(list.text()).toBe('x,saved a');
  });

  it.each([
    ['deny', answers.deny],
    ['error', answers.error],
    ['cross-origin redirect', answers.crossOriginRedirect],
    ['timeout', answers.timeout],
    ['malformed response', answers.malformed],
  ])('%s removes it', async (_name, answer) => {
    const list = setup();
    await list.submit('a');
    await list.answer(0, answer());
    expect(list.text()).toBe('x');
  });

  it('a cancelled submission removes it', async () => {
    const list = setup();
    const cancel = new AbortController();
    await list.submit('a', cancel.signal);
    expect(list.text()).toBe('x,a');
    cancel.abort();
    await settle();
    expect(list.text()).toBe('x');
  });
});

describe('overlapping submissions', () => {
  it('the first of two overlapping submissions fails', async () => {
    const list = setup();
    await list.submit('a');
    await list.submit('b');
    expect(list.text()).toBe('x,a,b');
    await list.answer(0, answers.deny());
    expect(list.text()).toBe('x,b');
    await list.answer(1, answers.success());
    expect(list.text()).toBe('x,b');
  });

  it('a base change keeps an active entry and drops a settled one', async () => {
    const list = setup();
    await list.submit('a');
    await list.submit('b');
    await list.answer(0, answers.success());
    list.rebase(['x', 'saved a']);
    expect(list.text()).toBe('x,saved a,b');
  });
});

describe('several projections', () => {
  const Titles = ({ add }: { add: AddAction }) => (
    <i>{useOptimistic(add, ['x'], append).value.join()}</i>
  );

  it('two projections in different components both update', async () => {
    const stub = uniqueStub<Add>();
    const sent = holdRequests();
    let add!: AddAction;
    const Count = ({ add }: { add: AddAction }) => (
      <b>{useOptimistic(add, 1, (count) => count + 1).value}</b>
    );
    function Page() {
      add = useAction(stub);
      return (
        <>
          <Count add={add} />
          <Titles add={add} />
        </>
      );
    }
    const { container } = render(<Page />);
    await act(() => void add.mutate({ title: 'a' }));
    expect(container.innerHTML).toBe('<b>2</b><i>x,a</i>');
    await sent[0]!.answer(answers.deny());
    expect(container.innerHTML).toBe('<b>1</b><i>x</i>');
  });

  it('a projection mounted mid-flight includes the running submission once', async () => {
    const stub = uniqueStub<Add>();
    const sent = holdRequests();
    let add!: AddAction;
    function Page({ open }: { open: boolean }) {
      add = useAction(stub);
      return open ? <Titles add={add} /> : null;
    }
    const { container, rerender } = render(<Page open={false} />);
    await act(() => void add.mutate({ title: 'a' }));
    rerender(<Page open />);
    expect(container.textContent).toBe('x,a');
    rerender(<Page open={false} />);
    rerender(<Page open />);
    expect(container.textContent).toBe('x,a');
    await sent[0]!.answer(answers.deny());
    expect(container.textContent).toBe('x');
  });

  it('a projection can be the base of another', async () => {
    const adding = manualAction<Add>();
    const removing = manualAction<Add>();
    function Page() {
      const added = useOptimistic(adding.action, ['x', 'y'], append);
      const kept = useOptimistic(removing.action, added.value, (current, p) =>
        current.filter((title) => title !== p.title)
      );
      return <>{kept.value.join()}</>;
    }
    const { container } = render(<Page />);
    act(() => void adding.begin({ title: 'a' }));
    let removal!: ReturnType<typeof removing.begin>;
    act(() => {
      removal = removing.begin({ title: 'x' });
    });
    expect(container.textContent).toBe('y,a');
    act(() => removal.revert());
    expect(container.textContent).toBe('x,y,a');
  });

  it('a changed action drops the old one and its entries', async () => {
    const first = manualAction<Add>();
    const second = manualAction<Add>();
    const { container, rerender } = render(<Titles add={first.action} />);
    let old!: ReturnType<typeof first.begin>;
    act(() => {
      old = first.begin({ title: 'a' });
      second.begin({ title: 'b' });
    });
    expect(container.textContent).toBe('x,a');

    rerender(<Titles add={second.action} />);
    await settle();
    expect(container.textContent).toBe('x,b');

    act(() => {
      old.settle();
      first.begin({ title: 'c' });
    });
    expect(container.textContent).toBe('x,b');
  });
});

describe('with a form', () => {
  it('submitting the form updates the projection', async () => {
    const stub = uniqueStub<Add>();
    const sent = holdRequests();
    function Page() {
      const add = useAction(stub);
      return (
        <>
          <i>{useOptimistic(add, ['x'], append).value.join()}</i>
          <Form action={add}>
            <input name="title" value="a" />
          </Form>
        </>
      );
    }
    const { container } = render(<Page />);
    const text = () => container.querySelector('i')!.textContent;
    container.querySelector('form')!.requestSubmit();
    await settle();
    expect(text()).toBe('x,a');
    await sent[0]!.answer(answers.error());
    expect(text()).toBe('x');
  });
});

describe('transition: true', () => {
  it('one outcome starts one view transition for every projection', async () => {
    const start = vi.fn((update: () => unknown) => {
      void update();
      const done = Promise.resolve();
      return { finished: done, ready: done, updateCallbackDone: done };
    });
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      value: start,
    });
    const { action, begin } = manualAction<Add>();
    const options = { transition: true };
    function Page() {
      const titles = useOptimistic(action, ['x'], append, options);
      const count = useOptimistic(action, 1, (n) => n + 1, options);
      const plain = useOptimistic(action, 1, (n) => n + 1);
      return <>{[titles.value.join(), count.value, plain.value].join(' ')}</>;
    }
    const { container } = render(<Page />);
    let submission!: ReturnType<typeof begin>;
    act(() => {
      submission = begin({ title: 'a' });
    });
    expect(container.textContent).toBe('x,a 2 2');
    expect(start).not.toHaveBeenCalled();
    act(() => submission.revert());
    expect(container.textContent).toBe('x 1 1');
    expect(start).toHaveBeenCalledTimes(1);
  });
});
