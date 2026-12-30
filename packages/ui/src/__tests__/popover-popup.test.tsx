// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/preact';
import {
  PopoverRoot,
  PopoverTrigger,
  PopoverPositioner,
  PopoverPopup,
  PopoverClose,
} from '../popover/popover.js';
import * as Dialog from '../dialog/index.js';
import { requests } from './open-change-helpers.js';
import type { SetOpen } from '../open-change.js';

afterEach(cleanup);

function Example({ onOpenChange }: { onOpenChange?: SetOpen }) {
  return (
    <PopoverRoot onOpenChange={onOpenChange}>
      <PopoverTrigger>Open</PopoverTrigger>
      <PopoverPositioner>
        <PopoverPopup aria-label="Menu">
          <button>Action</button>
          <PopoverClose>Done</PopoverClose>
        </PopoverPopup>
      </PopoverPositioner>
    </PopoverRoot>
  );
}

describe('Popover Positioner + Popup', () => {
  it('does not render the popup while closed', () => {
    const { queryByRole } = render(<Example />);
    expect(queryByRole('dialog')).toBeNull();
  });

  it('renders the popup with role=dialog and data-state=open when open', () => {
    const { getByText, getByRole } = render(<Example />);
    fireEvent.click(getByText('Open'));
    const popup = getByRole('dialog');
    expect(popup.getAttribute('data-state')).toBe('open');
    expect(popup.getAttribute('aria-label')).toBe('Menu');
    expect(popup.getAttribute('id')).toBeTruthy();
  });

  it('moves focus into the popup on open', () => {
    const { getByText } = render(<Example />);
    fireEvent.click(getByText('Open'));
    expect(document.activeElement?.textContent).toBe('Action');
  });

  it('closes on Escape and returns focus to the trigger', () => {
    const { getByText, queryByRole } = render(<Example />);
    const trigger = getByText('Open');
    trigger.focus(); // so useFocusReturn captures the trigger as the opener
    fireEvent.click(trigger);
    // Raw dispatch is not act-wrapped; flush the resulting setOpen re-render.
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on an outside press', () => {
    const { getByText, queryByRole } = render(<Example />);
    fireEvent.click(getByText('Open'));
    act(() => {
      document.body.dispatchEvent(
        new MouseEvent('pointerdown', { bubbles: true })
      );
    });
    expect(queryByRole('dialog')).toBeNull();
  });

  describe('open-change reasons', () => {
    function open() {
      const spy = vi.fn<SetOpen>();
      const view = render(<Example onOpenChange={spy} />);
      fireEvent.click(view.getByText('Open'));
      return { ...view, spy };
    }

    it('reports the trigger both ways', () => {
      const { spy, getByText } = open();
      fireEvent.click(getByText('Open'));
      expect(requests(spy)).toEqual([
        [true, 'trigger'],
        [false, 'trigger'],
      ]);
    });

    it('reports a Close part', () => {
      const { spy, getByText } = open();
      fireEvent.click(getByText('Done'));
      expect(requests(spy).slice(1)).toEqual([[false, 'close-button']]);
    });

    it('reports Escape', () => {
      const { spy, getByText } = open();
      fireEvent.keyDown(getByText('Action'), { key: 'Escape' });
      expect(requests(spy).slice(1)).toEqual([[false, 'escape']]);
    });

    it('reports an outside press', () => {
      const { spy } = open();
      fireEvent.pointerDown(document.body);
      expect(requests(spy).slice(1)).toEqual([[false, 'outside-press']]);
    });
  });

  it('Escape asks only the popover inside a dialog', () => {
    const dialog = vi.fn<SetOpen>();
    const popover = vi.fn<SetOpen>();
    const { getByText } = render(
      <Dialog.Root open onOpenChange={dialog}>
        <Dialog.Popup aria-label="x">
          <Example onOpenChange={popover} />
        </Dialog.Popup>
      </Dialog.Root>
    );
    fireEvent.click(getByText('Open'));
    const notPrevented = fireEvent.keyDown(getByText('Action'), {
      key: 'Escape',
    });
    expect(requests(popover).slice(1)).toEqual([[false, 'escape']]);
    expect(requests(dialog)).toEqual([]);
    expect(notPrevented).toBe(false);
  });
});
