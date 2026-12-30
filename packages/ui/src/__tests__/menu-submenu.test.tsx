// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/preact';
import {
  MenuRoot,
  MenuTrigger,
  MenuPositioner,
  MenuPopup,
  MenuItem,
} from '../menu/menu.js';
import {
  SubmenuRoot,
  SubmenuTrigger,
  SubmenuPositioner,
  SubmenuPopup,
} from '../menu/submenu.js';
import { requests } from './open-change-helpers.js';
import type { SetOpen } from '../open-change.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

function Harness({
  onRoot,
  onSub,
  subOpen,
}: {
  onRoot?: SetOpen;
  onSub?: SetOpen;
  subOpen?: boolean;
}) {
  return (
    <MenuRoot defaultOpen onOpenChange={onRoot}>
      <MenuTrigger>Open</MenuTrigger>
      <MenuPositioner>
        <MenuPopup>
          <MenuItem>Top</MenuItem>
          <SubmenuRoot open={subOpen} onOpenChange={onSub}>
            <SubmenuTrigger>More</SubmenuTrigger>
            <SubmenuPositioner>
              <SubmenuPopup>
                <MenuItem>Nested</MenuItem>
              </SubmenuPopup>
            </SubmenuPositioner>
          </SubmenuRoot>
        </MenuPopup>
      </MenuPositioner>
    </MenuRoot>
  );
}

describe('Submenu', () => {
  it('SubmenuTrigger is a menuitem with aria-haspopup=menu', async () => {
    const { getByText } = render(<Harness />);
    await act(async () => {});
    const trigger = getByText('More');
    expect(trigger.getAttribute('role')).toBe('menuitem');
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('ArrowRight opens the submenu and focuses its first item', async () => {
    const { getByText, queryByText } = render(<Harness />);
    await act(async () => {});
    const trigger = getByText('More');
    fireEvent.keyDown(trigger, { key: 'ArrowRight' });
    await act(async () => {});
    expect(queryByText('Nested')).toBeTruthy();
    expect(document.activeElement).toBe(getByText('Nested'));
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('ArrowLeft closes the submenu and returns focus to the trigger', async () => {
    const { getByText, queryByText } = render(<Harness />);
    await act(async () => {});
    fireEvent.keyDown(getByText('More'), { key: 'ArrowRight' });
    await act(async () => {});
    fireEvent.keyDown(getByText('Nested'), { key: 'ArrowLeft' });
    await act(async () => {});
    expect(queryByText('Nested')).toBeNull();
    expect(document.activeElement).toBe(getByText('More'));
  });

  describe('open-change reasons', () => {
    async function setup(subOpen?: boolean) {
      const root = vi.fn<SetOpen>();
      const sub = vi.fn<SetOpen>();
      const view = render(
        <Harness onRoot={root} onSub={sub} subOpen={subOpen} />
      );
      await act(async () => {});
      return { ...view, root, sub };
    }

    it('reports a click and ArrowRight as trigger', async () => {
      const { getByText, sub } = await setup(false);
      fireEvent.click(getByText('More'));
      fireEvent.keyDown(getByText('More'), { key: 'ArrowRight' });
      expect(requests(sub)).toEqual([
        [true, 'trigger'],
        [true, 'trigger'],
      ]);
    });

    it('reports a hover past the delay', async () => {
      const { getByText, sub } = await setup();
      fireEvent.pointerEnter(getByText('More'), { pointerType: 'mouse' });
      act(() => void vi.advanceTimersByTime(100));
      expect(requests(sub)).toEqual([[true, 'hover']]);
      expect(sub.mock.calls[0][1].event.type).toBe('pointerenter');
    });

    it('a refused ArrowLeft still moves focus to the trigger', async () => {
      const { getByText, sub, root } = await setup(true);
      getByText('Nested').focus();
      fireEvent.keyDown(getByText('Nested'), { key: 'ArrowLeft' });
      expect(requests(sub)).toEqual([[false, 'arrow-key']]);
      expect(requests(root)).toEqual([]);
      expect(document.activeElement).toBe(getByText('More'));
    });

    it('choosing a nested item asks the root menu', async () => {
      const { getByText, root } = await setup(true);
      fireEvent.click(getByText('Nested'));
      expect(requests(root)).toEqual([[false, 'item-select']]);
    });

    it('Escape asks only the submenu', async () => {
      const { getByText, root, sub } = await setup();
      fireEvent.keyDown(getByText('More'), { key: 'ArrowRight' });
      await act(async () => {});
      fireEvent.keyDown(getByText('Nested'), { key: 'Escape' });
      expect(requests(sub).slice(1)).toEqual([[false, 'escape']]);
      expect(requests(root)).toEqual([]);
    });
  });
});
