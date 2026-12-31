// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/preact';
import {
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectPositioner,
  SelectPopup,
  SelectOption,
} from '../select/select.js';
import { requests } from './open-change-helpers.js';
import type { SetOpen } from '../open-change.js';

afterEach(cleanup);

function Harness(props: {
  multiple?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: SetOpen;
  onTriggerKeyDown?: (event: KeyboardEvent) => void;
}) {
  const { onTriggerKeyDown, ...rootProps } = props;
  return (
    <SelectRoot {...rootProps}>
      <SelectTrigger onKeyDown={onTriggerKeyDown}>
        <SelectValue placeholder="Pick" />
      </SelectTrigger>
      <SelectPositioner>
        <SelectPopup aria-label="Fruits">
          <SelectOption value="apple">Apple</SelectOption>
          <SelectOption value="banana">Banana</SelectOption>
          <SelectOption value="cherry">Cherry</SelectOption>
        </SelectPopup>
      </SelectPositioner>
    </SelectRoot>
  );
}

describe('Select navigation', () => {
  it('listbox is present in the DOM but not accessible until open', () => {
    const { queryByRole } = render(<Harness />);
    // Closed: rendered inside a hidden Positioner, so not in the a11y tree.
    expect(queryByRole('listbox')).toBeNull();
    // But present in the DOM (so options can register their labels).
    const listbox = queryByRole('listbox', { hidden: true });
    expect(listbox).not.toBeNull();
    expect(listbox!.closest('[hidden]')).not.toBeNull();
  });

  it('ArrowDown opens and moves the active descendant on the trigger', async () => {
    const { getByRole } = render(<Harness />);
    const trigger = getByRole('combobox');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    await act(async () => {});
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(trigger);
    const active = trigger.getAttribute('aria-activedescendant');
    expect(active).toBeTruthy();
  });

  it('typing activates the option whose label starts with the text', () => {
    const { getByRole } = render(<Harness defaultOpen />);
    const trigger = getByRole('combobox');
    fireEvent.keyDown(trigger, { key: 'c' });
    expect(trigger.getAttribute('aria-activedescendant')).toBe(
      getByRole('option', { name: 'Cherry' }).id
    );
  });

  it('ignores a typed key the app has prevented', () => {
    const { getByRole } = render(
      <Harness defaultOpen onTriggerKeyDown={(e) => e.preventDefault()} />
    );
    const trigger = getByRole('combobox');
    const before = trigger.getAttribute('aria-activedescendant');
    fireEvent.keyDown(trigger, { key: 'c' });
    expect(trigger.getAttribute('aria-activedescendant')).toBe(before);
  });

  describe('open-change reasons', () => {
    function openSelect(multiple?: boolean) {
      const spy = vi.fn<SetOpen>();
      const view = render(
        <Harness defaultOpen multiple={multiple} onOpenChange={spy} />
      );
      return { ...view, spy, trigger: view.getByRole('combobox') };
    }

    it('asks once on Escape', () => {
      const { spy, trigger } = openSelect();
      fireEvent.keyDown(trigger, { key: 'Escape' });
      expect(requests(spy)).toEqual([[false, 'escape']]);
    });

    it('reports Tab as focus', () => {
      const { spy, trigger } = openSelect();
      fireEvent.keyDown(trigger, { key: 'Tab' });
      expect(requests(spy)).toEqual([[false, 'focus']]);
    });

    it('reports an outside press', () => {
      const { spy } = openSelect();
      fireEvent.pointerDown(document.body);
      expect(requests(spy)).toEqual([[false, 'outside-press']]);
    });

    it('reports a single choice as item-select', () => {
      const { spy, getByText } = openSelect();
      fireEvent.click(getByText('Banana'));
      expect(requests(spy)).toEqual([[false, 'item-select']]);
    });

    it('makes no request for a choice in multiple mode', () => {
      const { spy, getByText } = openSelect(true);
      fireEvent.click(getByText('Banana'));
      expect(requests(spy)).toEqual([]);
    });
  });
});
