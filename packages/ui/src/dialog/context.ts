import { createContext, type RefObject } from 'preact';
import { useContext } from 'preact/hooks';
import type { SetOpen } from '../open-change.js';

export interface DialogContextValue {
  open: boolean;
  setOpen: SetOpen;
  dialogRef: RefObject<HTMLDialogElement | null>;
  triggerId: string;
  popupId: string;
  titleId: string;
  descriptionId: string;
  hasDescription: boolean;
  // Description parts register on mount and deregister on unmount; the Popup
  // wires aria-describedby only while at least one is present.
  registerDescription: () => () => void;
}

export const DialogContext = createContext<DialogContextValue | null>(null);

export function useDialogContext(part: string): DialogContextValue {
  const ctx = useContext(DialogContext);
  if (!ctx) {
    throw new Error(`<Dialog.${part}> must be used within <Dialog.Root>`);
  }
  return ctx;
}
