// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/preact';
import type { ComponentChildren } from 'preact';

const { computePosition, offset } = vi.hoisted(() => ({
  computePosition: vi.fn(),
  offset: vi.fn(),
}));
vi.mock('@floating-ui/dom', async (importOriginal) => {
  const real = await importOriginal<typeof import('@floating-ui/dom')>();
  computePosition.mockImplementation(real.computePosition);
  offset.mockImplementation(real.offset);
  return { ...real, computePosition, offset };
});

import {
  Combobox,
  ContextMenu,
  Menu,
  Popover,
  Select,
  Tooltip,
  type PositioningProps,
} from '../index.js';

const PARTS: Record<
  string,
  [ui: (props: PositioningProps) => ComponentChildren, string, number]
> = {
  Popover: [
    (p) => (
      <Popover.Root defaultOpen>
        <Popover.Trigger>open</Popover.Trigger>
        <Popover.Positioner data-testid="pos" {...p}>
          <Popover.Popup aria-label="p">x</Popover.Popup>
        </Popover.Positioner>
      </Popover.Root>
    ),
    'bottom',
    8,
  ],
  Tooltip: [
    (p) => (
      <Tooltip.Root defaultOpen>
        <Tooltip.Trigger>open</Tooltip.Trigger>
        <Tooltip.Positioner data-testid="pos" {...p}>
          <Tooltip.Popup>x</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Root>
    ),
    'top',
    8,
  ],
  Menu: [
    (p) => (
      <Menu.Root defaultOpen>
        <Menu.Trigger>open</Menu.Trigger>
        <Menu.Positioner data-testid="pos" {...p}>
          <Menu.Popup>
            <Menu.Item>x</Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Root>
    ),
    'bottom-start',
    8,
  ],
  ContextMenu: [
    (p) => (
      <ContextMenu.Root defaultOpen>
        <ContextMenu.Trigger>area</ContextMenu.Trigger>
        <ContextMenu.Positioner data-testid="pos" {...p}>
          <ContextMenu.Popup>
            <ContextMenu.Item>x</ContextMenu.Item>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Root>
    ),
    'bottom-start',
    0,
  ],
  Select: [
    (p) => (
      <Select.Root defaultOpen>
        <Select.Trigger>
          <Select.Value placeholder="pick" />
        </Select.Trigger>
        <Select.Positioner data-testid="pos" {...p}>
          <Select.Popup>
            <Select.Option value="a">a</Select.Option>
          </Select.Popup>
        </Select.Positioner>
      </Select.Root>
    ),
    'bottom-start',
    8,
  ],
  Combobox: [
    (p) => (
      <Combobox.Root defaultOpen>
        <Combobox.Input aria-label="c" />
        <Combobox.Positioner data-testid="pos" {...p}>
          <Combobox.Popup>
            <Combobox.Option value="a">a</Combobox.Option>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Root>
    ),
    'bottom-start',
    8,
  ],
  'Menu submenu': [
    (p) => (
      <Menu.Root defaultOpen>
        <Menu.Trigger>open</Menu.Trigger>
        <Menu.Positioner>
          <Menu.Popup>
            <Menu.SubmenuRoot defaultOpen>
              <Menu.SubmenuTrigger>more</Menu.SubmenuTrigger>
              <Menu.SubmenuPositioner data-testid="pos" {...p}>
                <Menu.SubmenuPopup>
                  <Menu.Item>x</Menu.Item>
                </Menu.SubmenuPopup>
              </Menu.SubmenuPositioner>
            </Menu.SubmenuRoot>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Root>
    ),
    'right-start',
    0,
  ],
  // The parent has a placement of its own, which the submenu must not take.
  'ContextMenu submenu': [
    (p) => (
      <ContextMenu.Root defaultOpen>
        <ContextMenu.Trigger>area</ContextMenu.Trigger>
        <ContextMenu.Positioner side="top" offset={5}>
          <ContextMenu.Popup>
            <ContextMenu.SubmenuRoot defaultOpen>
              <ContextMenu.SubmenuTrigger>more</ContextMenu.SubmenuTrigger>
              <ContextMenu.SubmenuPositioner data-testid="pos" {...p}>
                <ContextMenu.SubmenuPopup>
                  <ContextMenu.Item>x</ContextMenu.Item>
                </ContextMenu.SubmenuPopup>
              </ContextMenu.SubmenuPositioner>
            </ContextMenu.SubmenuRoot>
          </ContextMenu.Popup>
        </ContextMenu.Positioner>
      </ContextMenu.Root>
    ),
    'right-start',
    0,
  ],
};

// The placement and offset floating-ui was last asked for on `element`. Each
// update calls offset() and then computePosition(), so the two line up.
function requested(element: HTMLElement) {
  const i = computePosition.mock.calls.findLastIndex(
    ([, floating]) => floating === element
  );
  return [
    computePosition.mock.calls[i]?.[2].placement,
    offset.mock.calls[i]?.[0],
  ];
}

beforeEach(() => {
  computePosition.mockClear();
  offset.mockClear();
});

afterEach(cleanup);

describe.each(Object.entries(PARTS))(
  '%s placement',
  (_name, [ui, placement, gap]) => {
    it('uses its defaults', () => {
      const { getByTestId } = render(<>{ui({})}</>);
      expect(requested(getByTestId('pos'))).toEqual([placement, gap]);
    });

    it('takes side, align and offset, and keeps them off the element', () => {
      const { getByTestId } = render(
        <>{ui({ side: 'left', align: 'end', offset: 3 })}</>
      );
      const el = getByTestId('pos');
      expect(requested(el)).toEqual(['left-end', 3]);
      for (const name of ['side', 'align', 'offset']) {
        expect(el.hasAttribute(name)).toBe(false);
      }
    });

    it('uses its defaults for props passed as undefined', () => {
      const { getByTestId } = render(
        <>{ui({ side: undefined, align: undefined, offset: undefined })}</>
      );
      expect(requested(getByTestId('pos'))).toEqual([placement, gap]);
    });
  }
);

describe('placement changes', () => {
  it('moves an open popover without closing it', () => {
    const onOpenChange = vi.fn();
    const ui = (side: 'top' | 'bottom') => (
      <Popover.Root defaultOpen onOpenChange={onOpenChange}>
        <Popover.Trigger>open</Popover.Trigger>
        <Popover.Positioner data-testid="pos" side={side}>
          <Popover.Popup aria-label="p">x</Popover.Popup>
        </Popover.Positioner>
      </Popover.Root>
    );
    const { getByTestId, rerender } = render(ui('bottom'));
    const el = getByTestId('pos');
    expect(requested(el)[0]).toBe('bottom');
    rerender(ui('top'));
    expect(getByTestId('pos')).toBe(el);
    expect(requested(el)[0]).toBe('top');
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('applies a side that changed while a select was closed', () => {
    const ui = (open: boolean, side: 'top' | 'bottom') => (
      <Select.Root open={open}>
        <Select.Trigger>
          <Select.Value placeholder="pick" />
        </Select.Trigger>
        <Select.Positioner data-testid="pos" side={side}>
          <Select.Popup>
            <Select.Option value="a">a</Select.Option>
          </Select.Popup>
        </Select.Positioner>
      </Select.Root>
    );
    const { getByTestId, rerender } = render(ui(false, 'bottom'));
    expect(computePosition).not.toHaveBeenCalled();
    rerender(ui(false, 'top'));
    rerender(ui(true, 'top'));
    expect(requested(getByTestId('pos'))[0]).toBe('top-start');
  });
});
