// packages/ui/src/menu/context.ts
import { createContext, type RefObject } from 'preact';
import { useContext } from 'preact/hooks';
import type { OpenChangeDetails, SetOpen } from '../open-change.js';
import type { Side, Align, ClientRectGetter } from '../use-position.js';

export interface MenuContextValue {
  open: boolean;
  setOpen: SetOpen;
  // Close the entire menu tree (root). On a submenu this is the parent's
  // closeAll, so item activation anywhere collapses the whole menu.
  closeAll: (details: OpenChangeDetails) => void;
  // Dismiss-tree identity.
  dismissId: string;
  parentDismissId: string | null;
  // Position anchor for Menu (the Trigger). For ContextMenu positioning uses
  // getAnchorRect instead, so anchorRef there is the dismiss "inside" region
  // (a press on the trigger area is not an outside-press), not the anchor.
  anchorRef: RefObject<HTMLElement | null>;
  floatingRef: RefObject<HTMLElement | null>; // Positioner element
  popupRef: RefObject<HTMLElement | null>; // Popup surface (focus + nav root)
  triggerId: string;
  popupId: string;
  // Roving tabindex: the id of the active item (null until open focuses one).
  activeId: string | null;
  setActiveId: (id: string | null) => void;
  // Which edge to focus when the menu opens ('first' default, 'last' on ArrowUp).
  pendingEdgeRef: RefObject<'first' | 'last'>;
  side: Side;
  align: Align;
  offset: number;
  loop: boolean;
  typeahead: boolean;
  // Context menu only: positions at the pointer. Undefined for Menu.
  getAnchorRect?: ClientRectGetter;
  // Context menu only: open the menu at the event's pointer position.
  // Undefined for the button-triggered Menu.
  openAt?: (event: MouseEvent) => void;
}

export const MenuContext = createContext<MenuContextValue | null>(null);

export function useMenuContext(part: string): MenuContextValue {
  const ctx = useContext(MenuContext);
  if (!ctx) {
    throw new Error(
      `<Menu.${part}> must be used within <Menu.Root> or <ContextMenu.Root>`
    );
  }
  return ctx;
}

// Per-RadioGroup selection context.
export interface MenuRadioGroupContextValue {
  value: string | undefined;
  setValue: (value: string) => void;
}
export const MenuRadioGroupContext =
  createContext<MenuRadioGroupContextValue | null>(null);
export function useMenuRadioGroupContext(): MenuRadioGroupContextValue {
  const ctx = useContext(MenuRadioGroupContext);
  if (!ctx) {
    throw new Error('<Menu.RadioItem> must be used within <Menu.RadioGroup>');
  }
  return ctx;
}
