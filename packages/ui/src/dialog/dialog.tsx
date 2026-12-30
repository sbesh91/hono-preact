import {
  h,
  type ComponentChildren,
  type VNode,
  type HTMLAttributes,
  type TargetedKeyboardEvent,
  type TargetedMouseEvent,
} from 'preact';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from 'preact/hooks';
import { renderElement, type RenderProp } from '../render-element.js';
import type { OpenChangeDetails, OpenChangeReason } from '../open-change.js';
import { useControllableState } from '../use-controllable-state.js';
import { useDescriptionRegistry } from '../use-description-registry.js';
import { mergeRefs } from '../merge-refs.js';
import { usePresence } from '../use-presence.js';
import { DialogContext, useDialogContext } from './context.js';

export interface DialogRootProps {
  open?: boolean; // controlled
  defaultOpen?: boolean; // uncontrolled (default false)
  onOpenChange?: (open: boolean, details: OpenChangeDetails) => void;
  children?: ComponentChildren;
}

export type DialogTriggerProps = {
  render?: RenderProp<{ open: boolean }>;
  children?: ComponentChildren;
} & Omit<HTMLAttributes<HTMLButtonElement>, 'children'>;

// Return type is inferred: rendering a typed context Provider yields a
// VNode<ProviderProps> that does not unify with the bare `VNode` the other
// parts return. Matches the repo's provider components, which also infer.
export function DialogRoot(props: DialogRootProps) {
  const { open: openProp, defaultOpen, onOpenChange, children } = props;
  const [open, setOpen] = useControllableState<boolean, [OpenChangeDetails]>({
    value: openProp,
    defaultValue: defaultOpen ?? false,
    onChange: onOpenChange,
  });

  const dialogRef = useRef<HTMLDialogElement>(null);
  const baseId = useId();
  const triggerId = `${baseId}-trigger`;
  const popupId = `${baseId}-popup`;
  const titleId = `${baseId}-title`;
  const descriptionId = `${baseId}-description`;

  const { hasDescription, registerDescription } = useDescriptionRegistry();

  const ctx = useMemo(
    () => ({
      open,
      setOpen,
      dialogRef,
      triggerId,
      popupId,
      titleId,
      descriptionId,
      hasDescription,
      registerDescription,
    }),
    [
      open,
      setOpen,
      triggerId,
      popupId,
      titleId,
      descriptionId,
      hasDescription,
      registerDescription,
    ]
  );

  return h(DialogContext.Provider, { value: ctx }, children);
}

export function DialogTrigger(props: DialogTriggerProps): VNode {
  const { render, children, onClick, ...rest } = props;
  const ctx = useDialogContext('Trigger');

  const handleClick = (event: TargetedMouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    ctx.setOpen(true, { reason: 'trigger', event });
  };

  return renderElement<{ open: boolean }>({
    render,
    defaultTag: 'button',
    props: {
      ...rest,
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-expanded': ctx.open,
      'aria-controls': ctx.popupId,
      id: ctx.triggerId,
      'data-state': ctx.open ? 'open' : 'closed',
      onClick: handleClick,
    },
    state: { open: ctx.open },
    children,
  });
}

export type DialogTitleProps = {
  render?: RenderProp;
  children?: ComponentChildren;
} & Omit<HTMLAttributes<HTMLHeadingElement>, 'children'>;

export function DialogTitle(props: DialogTitleProps): VNode {
  const { render, children, ...rest } = props;
  const ctx = useDialogContext('Title');
  return renderElement({
    render,
    defaultTag: 'h2',
    props: { ...rest, id: ctx.titleId },
    children,
  });
}

export type DialogPopupProps = {
  render?: RenderProp<{ open: boolean }>;
  'aria-label'?: string; // alternative to a Title
  children?: ComponentChildren;
} & Omit<HTMLAttributes<HTMLDialogElement>, 'children'>;

export function DialogPopup(props: DialogPopupProps): VNode {
  const {
    render,
    children,
    'aria-label': ariaLabel,
    onClick,
    onKeyDown,
    ...rest
  } = props;
  const ctx = useDialogContext('Popup');

  // The live open-state, updated during render. It is already false while the
  // exit animation plays and when our own el.close() fires `close`, so neither
  // asks the app to close a second time.
  const openRef = useRef(ctx.open);
  openRef.current = ctx.open;

  const presence = usePresence(ctx.open, {
    onExitComplete: () => ctx.dialogRef.current?.close(),
  });

  const requestClose = (reason: OpenChangeReason, event: Event) => {
    if (openRef.current) ctx.setOpen(false, { reason, event });
  };

  // Bumped after the browser closes the element itself, so the layout effect
  // below runs again and reopens it if the app kept `open` true.
  const [nativeCloses, countNativeClose] = useReducer<number, void>(
    (n) => n + 1,
    0
  );

  // Open imperatively; the close is deferred to the exit animation
  // (usePresence.onExitComplete), so the dialog stays in the top layer with
  // inert/focus-trap/::backdrop intact while it animates out.
  useLayoutEffect(() => {
    const el = ctx.dialogRef.current;
    if (!el) return;
    if (ctx.open && !el.open) el.showModal();
  }, [ctx.open, nativeCloses]);

  useEffect(() => {
    const el = ctx.dialogRef.current;
    if (!el) return;
    let forcedCancel = false;
    // The platform asks to close without a key press (Android back). A file
    // input's `cancel` bubbles through here too and is not about the dialog.
    const onCancel = (event: Event) => {
      if (event.target !== el) return;
      if (!event.cancelable) {
        // The browser closes the element regardless; ask once, on `close`.
        forcedCancel = true;
        return;
      }
      event.preventDefault();
      requestClose('escape', event);
    };
    const onClose = (event: Event) => {
      const reason = forcedCancel ? 'escape' : 'native-close';
      forcedCancel = false;
      // Our own el.close() runs once `open` is already false.
      if (!openRef.current) return;
      requestClose(reason, event);
      countNativeClose();
    };
    el.addEventListener('cancel', onCancel);
    el.addEventListener('close', onClose);
    return () => {
      el.removeEventListener('cancel', onCancel);
      el.removeEventListener('close', onClose);
    };
  }, [ctx.setOpen]);

  // Handle Escape before the browser does: it honors only a few refused
  // `cancel` events in a row, then closes the element anyway.
  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLDialogElement>) => {
    onKeyDown?.(event);
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    // The IME's own Escape. Safari ends the composition before this event, so
    // only the legacy key code 229 marks it there.
    if (event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    requestClose('escape', event);
  };

  const handleClick = (event: TargetedMouseEvent<HTMLDialogElement>) => {
    onClick?.(event);
    // A modal <dialog> reports backdrop clicks as targeting the element itself.
    if (event.target === ctx.dialogRef.current) {
      requestClose('outside-press', event);
    }
  };

  return renderElement<{ open: boolean }>({
    render,
    defaultTag: 'dialog',
    props: {
      ...rest,
      ref: mergeRefs(ctx.dialogRef, presence.ref),
      id: ctx.popupId,
      'data-state': ctx.open ? 'open' : 'closed',
      'aria-label': ariaLabel,
      'aria-labelledby': ariaLabel ? undefined : ctx.titleId,
      'aria-describedby': ctx.hasDescription ? ctx.descriptionId : undefined,
      onClick: handleClick,
      onKeyDown: handleKeyDown,
    },
    state: { open: ctx.open },
    children,
  });
}

export type DialogDescriptionProps = {
  render?: RenderProp;
  children?: ComponentChildren;
} & Omit<HTMLAttributes<HTMLParagraphElement>, 'children'>;

export function DialogDescription(props: DialogDescriptionProps): VNode {
  const { render, children, ...rest } = props;
  const ctx = useDialogContext('Description');
  // Register presence so the Popup wires aria-describedby; deregister on
  // unmount (registerDescription returns its own cleanup).
  useLayoutEffect(() => ctx.registerDescription(), [ctx.registerDescription]);
  return renderElement({
    render,
    defaultTag: 'p',
    props: { ...rest, id: ctx.descriptionId },
    children,
  });
}

export type DialogCloseProps = {
  render?: RenderProp<{ open: boolean }>;
  children?: ComponentChildren;
} & Omit<HTMLAttributes<HTMLButtonElement>, 'children'>;

export function DialogClose(props: DialogCloseProps): VNode {
  const { render, children, onClick, ...rest } = props;
  const ctx = useDialogContext('Close');

  const handleClick = (event: TargetedMouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    ctx.setOpen(false, { reason: 'close-button', event });
  };

  return renderElement<{ open: boolean }>({
    render,
    defaultTag: 'button',
    props: {
      ...rest,
      type: 'button',
      'data-state': ctx.open ? 'open' : 'closed',
      onClick: handleClick,
    },
    state: { open: ctx.open },
    children,
  });
}

export const Dialog = {
  Root: DialogRoot,
  Trigger: DialogTrigger,
  Popup: DialogPopup,
  Title: DialogTitle,
  Description: DialogDescription,
  Close: DialogClose,
};
