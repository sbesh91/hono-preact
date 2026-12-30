// @vitest-environment happy-dom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/preact';
import {
  ContextMenuRoot,
  ContextMenuTrigger,
} from '../context-menu/context-menu.js';
import { MenuPositioner, MenuPopup, MenuItem } from '../menu/menu.js';
import { requests } from './open-change-helpers.js';
import type { SetOpen } from '../open-change.js';

afterEach(cleanup);

describe('ContextMenu', () => {
  it('opens on contextmenu, suppresses the native menu, renders a menu', async () => {
    const { getByText, queryByRole } = render(
      <ContextMenuRoot>
        <ContextMenuTrigger>
          <div>Right-click here</div>
        </ContextMenuTrigger>
        <MenuPositioner>
          <MenuPopup aria-label="Context">
            <MenuItem>Cut</MenuItem>
          </MenuPopup>
        </MenuPositioner>
      </ContextMenuRoot>
    );
    expect(queryByRole('menu')).toBeNull();
    const area = getByText('Right-click here');
    const evt = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 20,
      clientY: 30,
    });
    fireEvent(area, evt);
    expect(evt.defaultPrevented).toBe(true);
    await act(async () => {});
    expect(queryByRole('menu')).toBeTruthy();
  });

  it('exposes { open } render state on the Trigger', async () => {
    const { getByTestId } = render(
      <ContextMenuRoot>
        <ContextMenuTrigger
          render={(props, { open }) => (
            <div {...props} data-testid="trigger" data-open={String(open)}>
              Right-click here
            </div>
          )}
        />
        <MenuPositioner>
          <MenuPopup aria-label="Context">
            <MenuItem>Cut</MenuItem>
          </MenuPopup>
        </MenuPositioner>
      </ContextMenuRoot>
    );
    const area = getByTestId('trigger');
    expect(area.getAttribute('data-open')).toBe('false');
    expect(area.getAttribute('data-state')).toBe('closed');
    fireEvent(
      area,
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: 20,
        clientY: 30,
      })
    );
    await act(async () => {});
    expect(area.getAttribute('data-open')).toBe('true');
    expect(area.getAttribute('data-state')).toBe('open');
  });

  it('reports the context-menu gesture as trigger', () => {
    const spy = vi.fn<SetOpen>();
    const { getByText } = render(
      <ContextMenuRoot onOpenChange={spy}>
        <ContextMenuTrigger>Area</ContextMenuTrigger>
      </ContextMenuRoot>
    );
    fireEvent.contextMenu(getByText('Area'));
    expect(requests(spy)).toEqual([[true, 'trigger']]);
    expect(spy.mock.calls[0][1].event.type).toBe('contextmenu');
  });
});
