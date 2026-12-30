// packages/ui/src/context-menu/context-menu.tsx
import {
  h,
  type ComponentChildren,
  type VNode,
  type HTMLAttributes,
  type TargetedMouseEvent,
} from 'preact';
import { renderElement, type RenderProp } from '../render-element.js';
import type { OpenChangeDetails } from '../open-change.js';
import { MenuContext, useMenuContext } from '../menu/context.js';
import { useMenuCore } from '../menu/use-menu-core.js';
import { MenuPositioner, type MenuPositionerProps } from '../menu/menu.js';

export interface ContextMenuRootProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean, details: OpenChangeDetails) => void;
  loop?: boolean;
  typeahead?: boolean;
  children?: ComponentChildren;
}

export function ContextMenuRoot(props: ContextMenuRootProps) {
  const {
    open,
    defaultOpen,
    onOpenChange,
    loop = true,
    typeahead = true,
    children,
  } = props;
  const core = useMenuCore({
    open,
    defaultOpen,
    onOpenChange,
    loop,
    typeahead,
    pointerAnchored: true,
  });
  return h(MenuContext.Provider, { value: core.menuCtx }, children);
}

export type ContextMenuTriggerProps = {
  render?: RenderProp<{ open: boolean }>;
  children?: ComponentChildren;
} & Omit<HTMLAttributes<HTMLDivElement>, 'children'>;

export function ContextMenuTrigger(props: ContextMenuTriggerProps): VNode {
  const { render, children, onContextMenu, ...rest } = props;
  const ctx = useMenuContext('Trigger');

  const handleContextMenu = (event: TargetedMouseEvent<HTMLDivElement>) => {
    onContextMenu?.(event);
    event.preventDefault(); // suppress the native context menu
    ctx.openAt?.(event);
  };

  return renderElement<{ open: boolean }>({
    render,
    defaultTag: 'div',
    props: {
      ...rest,
      ref: ctx.anchorRef,
      'data-state': ctx.open ? 'open' : 'closed',
      onContextMenu: handleContextMenu,
    },
    state: { open: ctx.open },
    children,
  });
}

// The menu opens at the pointer, so it has no gap by default.
export function ContextMenuPositioner(props: MenuPositionerProps) {
  const { side = 'bottom', align = 'start', offset = 0, ...rest } = props;
  // Named type: an inline literal here expands every HTML attribute into the
  // inferred return type.
  const positionerProps: MenuPositionerProps = { side, align, offset, ...rest };
  return h(MenuPositioner, positionerProps);
}
