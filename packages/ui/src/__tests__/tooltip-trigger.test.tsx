// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/preact';
import {
  TooltipRoot,
  TooltipTrigger,
  TooltipPositioner,
  TooltipPopup,
} from '../tooltip/tooltip.js';
import { requests } from './open-change-helpers.js';
import type { SetOpen } from '../open-change.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

function Harness({ onOpenChange }: { onOpenChange: SetOpen }) {
  return (
    <TooltipRoot openDelay={100} closeDelay={100} onOpenChange={onOpenChange}>
      <TooltipTrigger>Hover me</TooltipTrigger>
      <TooltipPositioner>
        <TooltipPopup>Tip</TooltipPopup>
      </TooltipPositioner>
    </TooltipRoot>
  );
}

describe('Tooltip Trigger', () => {
  it('opens after the delay on pointer enter (mouse)', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByText } = render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.pointerEnter(getByText('Hover me'), { pointerType: 'mouse' });
    expect(onOpenChange).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(requests(onOpenChange)).toEqual([[true, 'hover']]);
    expect(onOpenChange.mock.calls[0][1].event.type).toBe('pointerenter');
  });

  it('opens immediately on focus', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByText } = render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.focus(getByText('Hover me'));
    expect(requests(onOpenChange)).toEqual([[true, 'focus']]);
  });

  it('does not open on a touch pointer', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByText } = render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.pointerEnter(getByText('Hover me'), { pointerType: 'touch' });
    vi.advanceTimersByTime(1000);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('cancels a pending open when the pointer leaves before the delay', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByText } = render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.pointerEnter(getByText('Hover me'), { pointerType: 'mouse' });
    fireEvent.pointerLeave(getByText('Hover me'), { pointerType: 'mouse' });
    vi.advanceTimersByTime(1000);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('closes on blur', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByText } = render(<Harness onOpenChange={onOpenChange} />);
    fireEvent.focus(getByText('Hover me'));
    onOpenChange.mockClear();
    fireEvent.blur(getByText('Hover me'));
    expect(requests(onOpenChange)).toEqual([[false, 'focus']]);
  });

  it('makes no request on blur after Escape closed it', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByText } = render(<Harness onOpenChange={onOpenChange} />);
    const trigger = getByText('Hover me');
    fireEvent.focus(trigger);
    fireEvent.keyDown(trigger, { key: 'Escape' });
    fireEvent.blur(trigger);
    expect(requests(onOpenChange)).toEqual([
      [true, 'focus'],
      [false, 'escape'],
    ]);
  });

  it('makes no request when the hover delay ends on an open tooltip', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByText } = render(<Harness onOpenChange={onOpenChange} />);
    const trigger = getByText('Hover me');
    fireEvent.focus(trigger);
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
    act(() => void vi.advanceTimersByTime(100));
    expect(requests(onOpenChange)).toEqual([[true, 'focus']]);
  });

  it('ends closed when focus and blur land before a render', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByText } = render(<Harness onOpenChange={onOpenChange} />);
    const trigger = getByText('Hover me');
    act(() => {
      trigger.dispatchEvent(new FocusEvent('focus'));
      trigger.dispatchEvent(new FocusEvent('blur'));
    });
    expect(trigger.getAttribute('data-state')).toBe('closed');
  });
});
