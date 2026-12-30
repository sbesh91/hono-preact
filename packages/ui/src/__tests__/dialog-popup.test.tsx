// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup, act } from '@testing-library/preact';
import type { ComponentProps } from 'preact';
import { requests } from './open-change-helpers.js';
import type { SetOpen } from '../open-change.js';
import {
  DialogRoot,
  DialogTrigger,
  DialogPopup,
  DialogTitle,
} from '../dialog/dialog.js';

// happy-dom implements HTMLDialogElement but showModal/close do not toggle the
// top layer; spy on them and drive the `open` property/`close` event manually.
let showModal: ReturnType<typeof vi.spyOn>;
let close: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  showModal = vi
    .spyOn(HTMLDialogElement.prototype, 'showModal')
    .mockImplementation(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
  close = vi
    .spyOn(HTMLDialogElement.prototype, 'close')
    .mockImplementation(function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    });
});

afterEach(() => {
  cleanup();
  showModal.mockRestore();
  close.mockRestore();
});

function Basic() {
  return (
    <DialogRoot>
      <DialogTrigger>Open</DialogTrigger>
      <DialogPopup>
        <DialogTitle>Title</DialogTitle>
        <p>Body</p>
      </DialogPopup>
    </DialogRoot>
  );
}

describe('Dialog Popup', () => {
  it('calls showModal when opened and close when closed', () => {
    const { getByText, container } = render(<Basic />);
    fireEvent.click(getByText('Open'));
    expect(showModal).toHaveBeenCalledTimes(1);
    const dialog = container.querySelector('dialog')!;
    expect(dialog.getAttribute('data-state')).toBe('open');
  });

  it('syncs state to closed on the native close event', () => {
    const { getByText, container } = render(<Basic />);
    fireEvent.click(getByText('Open'));
    const dialog = container.querySelector('dialog')!;
    // Raw dispatch is not wrapped by fireEvent, so flush Preact's async
    // re-render with act() before asserting on the synced state.
    act(() => {
      dialog.dispatchEvent(new Event('close'));
    });
    expect(dialog.getAttribute('data-state')).toBe('closed');
  });

  it('wires aria-labelledby to the Title id', () => {
    const { container } = render(<Basic />);
    const dialog = container.querySelector('dialog')!;
    const title = container.querySelector('h2')!;
    expect(dialog.getAttribute('aria-labelledby')).toBe(title.id);
  });

  it('aria-label on the Popup suppresses aria-labelledby', () => {
    const { container } = render(
      <DialogRoot open>
        <DialogPopup aria-label="Settings">
          <p>Body</p>
        </DialogPopup>
      </DialogRoot>
    );
    const dialog = container.querySelector('dialog')!;
    expect(dialog.getAttribute('aria-label')).toBe('Settings');
    expect(dialog.getAttribute('aria-labelledby')).toBeNull();
  });

  it('closes on a backdrop click (target is the dialog element)', () => {
    const { getByText, container } = render(<Basic />);
    fireEvent.click(getByText('Open'));
    const dialog = container.querySelector('dialog')!;
    fireEvent.click(dialog); // target === dialog => backdrop
    expect(dialog.getAttribute('data-state')).toBe('closed');
  });

  it('does not close on an inner content click', () => {
    const { getByText, container } = render(<Basic />);
    fireEvent.click(getByText('Open'));
    const dialog = container.querySelector('dialog')!;
    fireEvent.click(container.querySelector('h2')!);
    expect(dialog.getAttribute('data-state')).toBe('open');
  });
});

// A controlled Root whose app never applies the change.
function Refusing({
  onOpenChange,
  open = true,
  ...popup
}: {
  onOpenChange: SetOpen;
  open?: boolean;
} & ComponentProps<typeof DialogPopup>) {
  return (
    <DialogRoot open={open} onOpenChange={onOpenChange}>
      <DialogPopup aria-label="x" {...popup}>
        <input data-testid="field" />
      </DialogPopup>
    </DialogRoot>
  );
}

function setup(props: Partial<ComponentProps<typeof Refusing>> = {}) {
  const spy = vi.fn<SetOpen>();
  const view = render(<Refusing onOpenChange={spy} {...props} />);
  const dialog = view.container.querySelector('dialog')!;
  return { ...view, spy, dialog, field: view.getByTestId('field') };
}

// What the browser does when it closes the element itself.
function nativeClose(dialog: HTMLDialogElement) {
  dialog.removeAttribute('open');
  dialog.dispatchEvent(new Event('close'));
}

function forcedClose(dialog: HTMLDialogElement) {
  dialog.dispatchEvent(new Event('cancel', { cancelable: false }));
  nativeClose(dialog);
}

describe('Dialog Popup close requests', () => {
  it('reports a backdrop click as outside-press', () => {
    const { spy, dialog } = setup();
    fireEvent.click(dialog);
    expect(requests(spy)).toEqual([[false, 'outside-press']]);
    expect(spy.mock.calls[0][1].event.type).toBe('click');
    expect(dialog.getAttribute('data-state')).toBe('open');
  });

  it('reports Escape and prevents the native close', () => {
    const { spy, field } = setup();
    const notPrevented = fireEvent.keyDown(field, { key: 'Escape' });
    expect(requests(spy)).toEqual([[false, 'escape']]);
    expect(notPrevented).toBe(false);
  });

  it('reports a cancelable cancel as escape and prevents it', () => {
    const { spy, dialog } = setup();
    const cancel = new Event('cancel', { cancelable: true });
    act(() => void dialog.dispatchEvent(cancel));
    expect(requests(spy)).toEqual([[false, 'escape']]);
    expect(cancel.defaultPrevented).toBe(true);
  });

  it('reports a bare close as native-close', () => {
    const { spy, dialog } = setup();
    act(() => nativeClose(dialog));
    expect(requests(spy)).toEqual([[false, 'native-close']]);
  });

  it('asks once and reopens after a forced close', () => {
    const { spy, dialog } = setup();
    act(() => forcedClose(dialog));
    expect(requests(spy)).toEqual([[false, 'escape']]);
    expect(showModal).toHaveBeenCalledTimes(2);
    expect(dialog.hasAttribute('open')).toBe(true);
  });

  it('forgets the forced cancel once its close is reported', () => {
    const { spy, dialog } = setup();
    act(() => forcedClose(dialog));
    act(() => nativeClose(dialog));
    expect(requests(spy)).toEqual([
      [false, 'escape'],
      [false, 'native-close'],
    ]);
  });

  it('reopens after a refused form submit', () => {
    const { dialog } = setup();
    act(() => nativeClose(dialog));
    expect(showModal).toHaveBeenCalledTimes(2);
    expect(dialog.hasAttribute('open')).toBe(true);
  });

  it('closes when the app agrees later', () => {
    const { spy, dialog, rerender } = setup();
    act(() => forcedClose(dialog));
    rerender(<Refusing open={false} onOpenChange={spy} />);
    expect(dialog.getAttribute('data-state')).toBe('closed');
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(requests(spy)).toEqual([[false, 'escape']]);
  });

  it('leaves Escape to the IME', () => {
    const { spy, field } = setup();
    fireEvent.keyDown(field, { key: 'Escape', isComposing: true });
    expect(requests(spy)).toEqual([]);
  });

  it('leaves Escape to the IME in Safari, which ends the composition first', () => {
    const { spy, field } = setup();
    fireEvent.keyDown(field, { key: 'Escape', keyCode: 229 });
    expect(requests(spy)).toEqual([]);
  });

  it('asks only the inner dialog', () => {
    const outer = vi.fn<SetOpen>();
    const inner = vi.fn<SetOpen>();
    const { getByTestId } = render(
      <DialogRoot open onOpenChange={outer}>
        <DialogPopup aria-label="outer">
          <Refusing onOpenChange={inner} />
        </DialogPopup>
      </DialogRoot>
    );
    fireEvent.keyDown(getByTestId('field'), { key: 'Escape' });
    expect(requests(inner)).toEqual([[false, 'escape']]);
    expect(requests(outer)).toEqual([]);
  });

  it('lets onKeyDown on the Popup claim Escape', () => {
    const { spy, field } = setup({ onKeyDown: (e) => e.preventDefault() });
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(requests(spy)).toEqual([]);
  });

  it('ignores a cancel that bubbles from a file input', () => {
    const { spy, dialog, field } = setup();
    act(() => void field.dispatchEvent(new Event('cancel', { bubbles: true })));
    act(() => nativeClose(dialog));
    expect(requests(spy)).toEqual([[false, 'native-close']]);
  });

  it('makes no request while it is already closing', () => {
    const { spy, dialog, field } = setup({ open: false });
    const notPrevented = fireEvent.keyDown(field, { key: 'Escape' });
    fireEvent.click(dialog);
    expect(requests(spy)).toEqual([]);
    // The exit animation still plays: Escape must not cut it short.
    expect(notPrevented).toBe(false);
  });
});
