// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/preact';
import { SelectRoot, SelectTrigger, SelectValue } from '../select/select.js';
import { requests } from './open-change-helpers.js';
import type { SetOpen } from '../open-change.js';

afterEach(cleanup);

describe('Select Trigger + Value', () => {
  it('is a combobox button that toggles open and wires aria', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByRole } = render(
      <SelectRoot onOpenChange={onOpenChange}>
        <SelectTrigger>
          <SelectValue placeholder="Pick one" />
        </SelectTrigger>
      </SelectRoot>
    );
    const trigger = getByRole('combobox');
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toContain('Pick one');
    fireEvent.click(trigger);
    expect(requests(onOpenChange)).toEqual([[true, 'trigger']]);
  });

  it('opens on ArrowDown', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByRole } = render(
      <SelectRoot onOpenChange={onOpenChange}>
        <SelectTrigger>
          <SelectValue placeholder="x" />
        </SelectTrigger>
      </SelectRoot>
    );
    fireEvent.keyDown(getByRole('combobox'), { key: 'ArrowDown' });
    expect(requests(onOpenChange)).toEqual([[true, 'trigger']]);
  });

  it('Escape closes when no Popup has registered a layer', () => {
    const onOpenChange = vi.fn<SetOpen>();
    const { getByRole } = render(
      <SelectRoot defaultOpen onOpenChange={onOpenChange}>
        <SelectTrigger>Open</SelectTrigger>
      </SelectRoot>
    );
    fireEvent.keyDown(getByRole('combobox'), { key: 'Escape' });
    expect(requests(onOpenChange)).toEqual([[false, 'escape']]);
  });
});
