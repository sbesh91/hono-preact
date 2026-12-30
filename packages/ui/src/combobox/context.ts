// packages/ui/src/combobox/context.ts
import { createContext, type RefObject } from 'preact';
import { useContext } from 'preact/hooks';
import type { SetOpen } from '../open-change.js';
import type { Side, Align } from '../use-position.js';
import type { OptionEntry } from '../listbox/selection.js';

export type AutocompleteMode = 'none' | 'list' | 'both';

// The value generic is erased to `unknown` at this module-level context. The
// public Root/Option props re-apply the generic; Root owns the comparator so
// value handling stays in one typed place (mirrors Select).
export interface ComboboxContextValue {
  open: boolean;
  setOpen: SetOpen;
  multiple: boolean;
  inputValue: string; // the typed query (never the inline completion)
  setInputValue: (v: string) => void;
  autocomplete: AutocompleteMode;
  // selection
  isSelected: (optionValue: unknown) => boolean;
  selectOption: (optionValue: unknown) => void; // commit + input side effects
  createOption: () => void; // route to onCreate + input side effects
  hasOnCreate: boolean;
  registerOption: (id: string, value: unknown, label: string) => () => void;
  selectedItems: () => OptionEntry[];
  labelFor: (value: unknown) => string;
  // Whether an option passes the Root's filter against the typed query.
  // stringLabel is the option's string children when it has them; otherwise
  // the label falls back to itemToString(value), then String(value).
  filterOption: (value: unknown, stringLabel: string | undefined) => boolean;
  optionCount: number;
  clear: () => void; // reset value + input
  // revert the input text to the committed value's label (or '' for multiple);
  // used by Escape on a closed popup
  revertInput: () => void;
  // navigation / active descendant
  activeId: string | null;
  setActiveId: (id: string | null) => void;
  // refs + ids
  inputRef: RefObject<HTMLInputElement | null>;
  // The positioning anchor. Defaults to the input; a <Combobox.Anchor> wrapper
  // overrides it (it wraps the input, so its parent ref wins last-write).
  anchorRef: RefObject<HTMLElement | null>;
  triggerRef: RefObject<HTMLElement | null>;
  clearRef: RefObject<HTMLElement | null>;
  // True while the Trigger focuses the input: the Trigger has made its own
  // request, so that focus must not make another.
  triggerFocusRef: RefObject<boolean>;
  floatingRef: RefObject<HTMLElement | null>;
  listboxRef: RefObject<HTMLElement | null>;
  inputId: string;
  listboxId: string;
  // flags + positioning
  disabled: boolean;
  required: boolean;
  loop: boolean;
  openOnFocus: boolean;
  side: Side;
  align: Align;
  offset: number;
}

export const ComboboxContext = createContext<ComboboxContextValue | null>(null);

export function useComboboxContext(part: string): ComboboxContextValue {
  const ctx = useContext(ComboboxContext);
  if (!ctx) {
    throw new Error(`<Combobox.${part}> must be used within <Combobox.Root>`);
  }
  return ctx;
}
