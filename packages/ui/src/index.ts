// Public barrel for hono-preact-ui. Primitives and components are exported
// here as they land in subsequent tasks.
export { mergeRefs } from './merge-refs.js';
export { renderElement, type RenderProp } from './render-element.js';
export { useControllableState } from './use-controllable-state.js';
export {
  usePosition,
  type UsePositionOptions,
  type PositionState,
  type Side,
  type Align,
  type PositioningProps,
  type ClientRectGetter,
} from './use-position.js';
export {
  usePositioner,
  type UsePositionerOptions,
  type PositionerElementProps,
  type UsePositionerResult,
} from './use-positioner.js';
export { useDismiss, type UseDismissOptions } from './use-dismiss.js';
export {
  type OpenChangeReason,
  type OpenChangeDetails,
} from './open-change.js';
export {
  useFocusReturn,
  type UseFocusReturnOptions,
} from './use-focus-return.js';
export {
  usePresence,
  type UsePresenceOptions,
  type UsePresenceResult,
  type PresenceStatus,
} from './use-presence.js';
export { useSafeArea, type UseSafeAreaOptions } from './use-safe-area.js';
export * as Dialog from './dialog/index.js';
export * as Popover from './popover/index.js';
export * as Tooltip from './tooltip/index.js';
export * as Menu from './menu/index.js';
export * as ContextMenu from './context-menu/index.js';
export {
  useListNavigation,
  type UseListNavigationOptions,
  type ListNavigation,
  type ListNavigationMode,
} from './list-navigation.js';
export { useTypeahead, type UseTypeaheadOptions } from './use-typeahead.js';
export * as Select from './select/index.js';
export * as Combobox from './combobox/index.js';
export { matchSubstring } from './combobox/autocomplete.js';
export * as Listbox from './listbox/index.js';
export {
  useListboxSelection,
  normalizeSelectionProps,
  type UseListboxSelectionOptions,
  type ListboxSelection,
  type OptionEntry,
  type SelectionProps,
  type SingleSelectionProps,
  type MultipleSelectionProps,
  type NormalizedSelection,
} from './listbox/selection.js';
export * as Toast from './toast/index.js';
export { toast } from './toast/toast.js';
export { Toaster, type ToasterProps } from './toast/toaster.js';
export {
  type ToastRecord,
  type ToastOptions,
  type ToastType,
  type ToastPosition,
  type ToastAction as ToastActionData,
} from './toast/toast-store.js';
