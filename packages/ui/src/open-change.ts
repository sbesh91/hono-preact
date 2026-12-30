/** Why an overlay asks to open or close. */
export type OpenChangeReason =
  | 'trigger'
  | 'hover'
  | 'focus'
  | 'input'
  | 'arrow-key'
  | 'item-select'
  | 'close-button'
  | 'outside-press'
  | 'escape'
  | 'native-close';

/** The second argument of every overlay's `onOpenChange`. */
export interface OpenChangeDetails {
  reason: OpenChangeReason;
  /** The DOM event behind the request. */
  event: Event;
}

export type SetOpen = (open: boolean, details: OpenChangeDetails) => void;
