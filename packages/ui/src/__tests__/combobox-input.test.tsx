// @vitest-environment happy-dom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/preact';
import {
  ComboboxRoot,
  ComboboxInput,
  ComboboxPositioner,
  ComboboxPopup,
  ComboboxOption,
} from '../combobox/combobox.js';
import { requests } from './open-change-helpers.js';
import type { SetOpen } from '../open-change.js';

afterEach(cleanup);

function Single({ onInputChange }: { onInputChange?: (v: string) => void }) {
  return (
    <ComboboxRoot onInputChange={onInputChange}>
      <ComboboxInput aria-label="Fruit" />
      <ComboboxPositioner>
        <ComboboxPopup aria-label="Fruits">
          <ComboboxOption value="apple">Apple</ComboboxOption>
          <ComboboxOption value="banana">Banana</ComboboxOption>
        </ComboboxPopup>
      </ComboboxPositioner>
    </ComboboxRoot>
  );
}

describe('Combobox Input', () => {
  it('has combobox role wired to the listbox', () => {
    const { getByRole } = render(<Single />);
    const input = getByRole('combobox');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.getAttribute('aria-controls')).toBeTruthy();
  });

  it('typing opens the popup and reports the query', async () => {
    const onInputChange = vi.fn();
    const { getByRole } = render(<Single onInputChange={onInputChange} />);
    const input = getByRole('combobox') as HTMLInputElement;
    input.focus();
    fireEvent.input(input, { target: { value: 'ap' } });
    await act(async () => {});
    expect(onInputChange).toHaveBeenCalledWith('ap');
    expect(input.getAttribute('aria-expanded')).toBe('true');
  });

  it('ArrowDown opens and sets the active descendant; Enter commits it', async () => {
    const onValueChange = vi.fn();
    const { getByRole } = render(
      <ComboboxRoot onValueChange={onValueChange}>
        <ComboboxInput aria-label="Fruit" />
        <ComboboxPositioner>
          <ComboboxPopup aria-label="Fruits">
            <ComboboxOption value="apple">Apple</ComboboxOption>
            <ComboboxOption value="banana">Banana</ComboboxOption>
          </ComboboxPopup>
        </ComboboxPositioner>
      </ComboboxRoot>
    );
    const input = getByRole('combobox') as HTMLInputElement;
    input.focus();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    await act(async () => {});
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(input.getAttribute('aria-activedescendant')).toBeTruthy();
    fireEvent.keyDown(input, { key: 'Enter' });
    await act(async () => {});
    expect(onValueChange).toHaveBeenCalledWith('apple');
  });

  it('Escape closes; second Escape resets the input to the selected label', async () => {
    const { getByRole } = render(<Single />);
    const input = getByRole('combobox') as HTMLInputElement;
    input.focus();
    fireEvent.input(input, { target: { value: 'ap' } });
    await act(async () => {});
    fireEvent.keyDown(input, { key: 'Escape' });
    await act(async () => {});
    expect(input.getAttribute('aria-expanded')).toBe('false');
    fireEvent.keyDown(input, { key: 'Escape' });
    await act(async () => {});
    expect(input.value).toBe(''); // nothing selected -> cleared
  });

  it('multiple: Backspace on empty input removes the last token', async () => {
    const onValueChange = vi.fn();
    const { getByRole, getByText } = render(
      <ComboboxRoot multiple defaultOpen onValueChange={onValueChange}>
        <ComboboxInput aria-label="Fruit" />
        <ComboboxPositioner>
          <ComboboxPopup aria-label="Fruits">
            <ComboboxOption value="apple">Apple</ComboboxOption>
            <ComboboxOption value="banana">Banana</ComboboxOption>
          </ComboboxPopup>
        </ComboboxPositioner>
      </ComboboxRoot>
    );
    fireEvent.click(getByText('Apple'));
    await act(async () => {});
    const input = getByRole('combobox') as HTMLInputElement;
    input.focus();
    fireEvent.keyDown(input, { key: 'Backspace' });
    await act(async () => {});
    // toggled apple off again
    expect(onValueChange).toHaveBeenLastCalledWith([]);
  });

  it('Enter with no active option does not preventDefault (lets the form submit)', async () => {
    const { getByRole } = render(
      <ComboboxRoot autocomplete="none" defaultOpen>
        <ComboboxInput aria-label="Fruit" />
        <ComboboxPositioner>
          <ComboboxPopup aria-label="Fruits" />
        </ComboboxPositioner>
      </ComboboxRoot>
    );
    // popup open, autocomplete=none, no navigation -> activeId is null, so the
    // input must not consume Enter. fireEvent returns false when the event was
    // canceled (preventDefault called); true means native behavior proceeds.
    const input = getByRole('combobox') as HTMLInputElement;
    input.focus();
    const notCanceled = fireEvent.keyDown(input, { key: 'Enter' });
    await act(async () => {});
    expect(notCanceled).toBe(true);
  });

  function Committed() {
    return (
      <ComboboxRoot defaultValue="apple" defaultInputValue="Apple">
        <ComboboxInput aria-label="Fruit" />
        <ComboboxPositioner>
          <ComboboxPopup aria-label="Fruit">
            <ComboboxOption value="apple">Apple</ComboboxOption>
            <ComboboxOption value="banana">Banana</ComboboxOption>
          </ComboboxPopup>
        </ComboboxPositioner>
      </ComboboxRoot>
    );
  }

  it('reverts a dangling query to the committed label on outside-press', async () => {
    const { getByRole } = render(<Committed />);
    const input = getByRole('combobox') as HTMLInputElement;
    input.focus();
    fireEvent.input(input, { target: { value: 'xyz' } });
    await act(async () => {});
    expect(input.value).toBe('xyz');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await act(async () => {});
    expect(input.value).toBe('Apple'); // reverted to the committed value
  });

  it('reverts a dangling query to the committed label on Tab', async () => {
    const { getByRole } = render(<Committed />);
    const input = getByRole('combobox') as HTMLInputElement;
    input.focus();
    fireEvent.input(input, { target: { value: 'xyz' } });
    await act(async () => {});
    fireEvent.keyDown(input, { key: 'Tab' });
    await act(async () => {});
    expect(input.value).toBe('Apple');
  });
});

describe('Combobox open-change requests', () => {
  type OpenProps = { open?: boolean; openOnFocus?: boolean };

  function setup(props: OpenProps = {}) {
    const spy = vi.fn<SetOpen>();
    const ui = (extra: OpenProps = {}) => (
      <ComboboxRoot onOpenChange={spy} {...props} {...extra}>
        <ComboboxInput aria-label="Fruit" />
        <ComboboxPositioner>
          <ComboboxPopup aria-label="Fruits">
            <ComboboxOption value="apple">Apple</ComboboxOption>
            <ComboboxOption value="banana">Banana</ComboboxOption>
          </ComboboxPopup>
        </ComboboxPositioner>
      </ComboboxRoot>
    );
    const view = render(ui());
    const input = view.getByRole('combobox') as HTMLInputElement;
    return {
      ...view,
      spy,
      input,
      update: (extra: OpenProps) => view.rerender(ui(extra)),
    };
  }

  it('reports typing as input', () => {
    const { spy, input } = setup({ openOnFocus: false });
    fireEvent.input(input, { target: { value: 'ap' } });
    expect(requests(spy)).toEqual([[true, 'input']]);
  });

  it('reports focus, and a click while focused and closed, as focus', () => {
    const { spy, input } = setup();
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.click(input);
    expect(requests(spy)).toEqual([
      [true, 'focus'],
      [false, 'escape'],
      [true, 'focus'],
    ]);
  });

  it('reports ArrowDown on the closed input and Alt+ArrowUp', () => {
    const { spy, input } = setup();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'ArrowUp', altKey: true });
    expect(requests(spy)).toEqual([
      [true, 'arrow-key'],
      [false, 'arrow-key'],
    ]);
  });

  it('reports Tab as focus and an outside press', () => {
    const { spy, input } = setup({ open: true });
    fireEvent.keyDown(input, { key: 'Tab' });
    fireEvent.pointerDown(document.body);
    expect(requests(spy)).toEqual([
      [false, 'focus'],
      [false, 'outside-press'],
    ]);
  });

  it('keeps the typed text when a close is refused', () => {
    const { input } = setup({ open: true });
    fireEvent.input(input, { target: { value: 'ap' } });
    fireEvent.pointerDown(document.body);
    expect(input.value).toBe('ap');
    fireEvent.keyDown(input, { key: 'Tab' });
    expect(input.value).toBe('ap');
  });

  it('shows the picked label after a refused close', () => {
    const { input, getByText, update } = setup({ open: true });
    fireEvent.input(input, { target: { value: 'ap' } });
    fireEvent.keyDown(input, { key: 'Tab' });
    fireEvent.click(getByText('Apple'));
    update({ open: false });
    expect(input.value).toBe('Apple');
  });
});
