// packages/ui/src/menu/submenu.tsx
import {
  h,
  createContext,
  type RefObject,
  type ComponentChildren,
  type VNode,
  type HTMLAttributes,
  type TargetedKeyboardEvent,
  type TargetedMouseEvent,
  type TargetedPointerEvent,
} from 'preact';
import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
} from 'preact/hooks';
import { renderElement, type RenderProp } from '../render-element.js';
import { useSafeArea } from '../use-safe-area.js';
import type { OpenChangeDetails, SetOpen } from '../open-change.js';
import type { Side, Align, PositioningProps } from '../use-position.js';
import { useMenuCore } from './use-menu-core.js';
import {
  MenuContext,
  useMenuContext,
  type MenuContextValue,
} from './context.js';
import { MenuPositioner, MenuPopup, type MenuPopupProps } from './menu.js';

// Carries the submenu's open-control + its own MenuContext value to the
// SubmenuTrigger (which itself reads the PARENT MenuContext for roving).
interface SubmenuContextValue {
  menuCtx: MenuContextValue;
  open: boolean;
  setOpen: SetOpen;
  triggerId: string;
  popupId: string;
  anchorRef: RefObject<HTMLElement | null>;
  floatingRef: RefObject<HTMLElement | null>;
  pendingEdgeRef: RefObject<'first' | 'last'>;
  scheduleOpen: (event: Event) => void;
  cancelOpen: () => void;
  closeDelay: number;
}

const SubmenuContext = createContext<SubmenuContextValue | null>(null);
function useSubmenuContext(part: string): SubmenuContextValue {
  const ctx = useContext(SubmenuContext);
  if (!ctx) {
    throw new Error(`<Menu.${part}> must be used within <Menu.SubmenuRoot>`);
  }
  return ctx;
}

export interface SubmenuRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean, details: OpenChangeDetails) => void;
  openDelay?: number; // hover open delay (ms), default 100
  closeDelay?: number; // safe-area grace (ms), default 300
  children?: ComponentChildren;
}

export function SubmenuRoot(props: SubmenuRootProps) {
  const {
    open,
    defaultOpen,
    onOpenChange,
    openDelay = 100,
    closeDelay = 300,
    children,
  } = props;
  const parent = useMenuContext('SubmenuRoot');

  const core = useMenuCore({
    open,
    defaultOpen,
    onOpenChange,
    loop: parent.loop,
    typeahead: parent.typeahead,
    closeAll: parent.closeAll,
    parentDismissId: parent.dismissId,
  });

  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelOpen = useCallback(() => {
    if (openTimer.current != null) {
      clearTimeout(openTimer.current);
      openTimer.current = null;
    }
  }, []);
  const scheduleOpen = useCallback(
    (event: Event) => {
      cancelOpen();
      openTimer.current = setTimeout(
        () => core.setOpen(true, { reason: 'hover', event }),
        openDelay
      );
    },
    [cancelOpen, core.setOpen, openDelay]
  );
  // Clear a pending open if the SubmenuRoot unmounts mid-delay.
  useEffect(() => cancelOpen, [cancelOpen]);

  const submenuCtx = useMemo<SubmenuContextValue>(
    () => ({
      menuCtx: core.menuCtx,
      open: core.open,
      setOpen: core.setOpen,
      triggerId: core.triggerId,
      popupId: core.popupId,
      anchorRef: core.anchorRef,
      floatingRef: core.floatingRef,
      pendingEdgeRef: core.pendingEdgeRef,
      scheduleOpen,
      cancelOpen,
      closeDelay,
    }),
    [
      core.menuCtx,
      core.open,
      core.setOpen,
      core.triggerId,
      core.popupId,
      scheduleOpen,
      cancelOpen,
      closeDelay,
    ]
  );

  return h(SubmenuContext.Provider, { value: submenuCtx }, children);
}

export type SubmenuTriggerProps = {
  render?: RenderProp<{ open: boolean; highlighted: boolean }>;
  disabled?: boolean;
  children?: ComponentChildren;
} & Omit<HTMLAttributes<HTMLDivElement>, 'children'>;

export function SubmenuTrigger(props: SubmenuTriggerProps): VNode {
  const {
    render,
    children,
    disabled = false,
    onPointerEnter,
    onPointerLeave,
    onKeyDown,
    onClick,
    ...rest
  } = props;
  const parent = useMenuContext('SubmenuTrigger'); // roving in the PARENT menu
  const sub = useSubmenuContext('SubmenuTrigger'); // opens the submenu
  // The trigger's element id is the submenu's triggerId: it is both the
  // parent's roving target and the submenu Popup's aria-labelledby source.
  const id = sub.triggerId;
  const highlighted = parent.activeId === id;

  // Safe-area corridor keeps the submenu open while the pointer travels
  // diagonally from the trigger toward the open submenu.
  useSafeArea({
    enabled: sub.open,
    anchorRef: sub.anchorRef,
    floatingRef: sub.floatingRef,
    onClose: (event) => sub.setOpen(false, { reason: 'hover', event }),
    closeDelay: sub.closeDelay,
  });

  const handlePointerEnter = (event: TargetedPointerEvent<HTMLDivElement>) => {
    onPointerEnter?.(event);
    if (disabled || event.pointerType === 'touch') return;
    parent.setActiveId(id);
    event.currentTarget.focus();
    sub.scheduleOpen(event);
  };
  const handlePointerLeave = (event: TargetedPointerEvent<HTMLDivElement>) => {
    onPointerLeave?.(event);
    if (event.pointerType === 'touch') return;
    // Cancel a pending open; while open the safe corridor governs the close.
    sub.cancelOpen();
  };
  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (disabled) return;
    if (
      event.key === 'ArrowRight' ||
      event.key === 'Enter' ||
      event.key === ' '
    ) {
      event.preventDefault();
      event.stopPropagation(); // do not let the parent Popup also handle it
      // Focus the trigger before opening so the submenu Popup's focus-return
      // captures the trigger as the restore target (ArrowLeft / dismiss return
      // focus here, not to whichever parent item happened to be focused).
      parent.setActiveId(id);
      event.currentTarget.focus();
      sub.pendingEdgeRef.current = 'first';
      sub.setOpen(true, { reason: 'trigger', event });
    }
  };
  const handleClick = (event: TargetedMouseEvent<HTMLDivElement>) => {
    onClick?.(event);
    if (disabled) return;
    // Same focus-before-open sequencing as handleKeyDown: the focus must land
    // on the trigger before setOpen so the submenu's focus-return restores here.
    parent.setActiveId(id);
    event.currentTarget.focus();
    sub.pendingEdgeRef.current = 'first';
    sub.setOpen(true, { reason: 'trigger', event });
  };

  return renderElement<{ open: boolean; highlighted: boolean }>({
    render,
    defaultTag: 'div',
    props: {
      ...rest,
      ref: sub.anchorRef,
      id,
      role: 'menuitem',
      'data-menu-item': '',
      tabIndex: highlighted ? 0 : -1,
      'aria-haspopup': 'menu',
      'aria-expanded': sub.open,
      'aria-controls': sub.open ? sub.popupId : undefined,
      'aria-disabled': disabled ? 'true' : undefined,
      'data-highlighted': highlighted ? '' : undefined,
      'data-state': sub.open ? 'open' : 'closed',
      onPointerEnter: handlePointerEnter,
      onPointerLeave: handlePointerLeave,
      onKeyDown: handleKeyDown,
      onClick: handleClick,
    },
    state: { open: sub.open, highlighted },
    children,
  });
}

export type SubmenuPositionerProps = PositioningProps & {
  render?: RenderProp<{ side: Side; align: Align }>;
  children?: ComponentChildren;
} & Omit<HTMLAttributes<HTMLDivElement>, 'children'>;

// The submenu surface reuses the generic Menu Positioner/Popup against the
// submenu's MenuContext (provided here, not by SubmenuRoot).
export function SubmenuPositioner(props: SubmenuPositionerProps) {
  const { side = 'right', align = 'start', offset = 0, ...rest } = props;
  const sub = useSubmenuContext('SubmenuPositioner');
  return h(
    MenuContext.Provider,
    { value: sub.menuCtx },
    h(MenuPositioner, { side, align, offset, ...rest })
  );
}

export type SubmenuPopupProps = MenuPopupProps;

export function SubmenuPopup(props: SubmenuPopupProps) {
  const { onKeyDown, ...rest } = props;
  const ctx = useMenuContext('SubmenuPopup'); // submenu MenuContext (provided by SubmenuPositioner)
  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      ctx.setOpen(false, { reason: 'arrow-key', event });
      ctx.anchorRef.current?.focus();
    }
  };
  // Name the props object as MenuPopupProps so the inferred return type stays
  // portable (an inline object literal here surfaces an unnamable Booleanish).
  const popupProps: MenuPopupProps = { ...rest, onKeyDown: handleKeyDown };
  return h(MenuPopup, popupProps);
}
