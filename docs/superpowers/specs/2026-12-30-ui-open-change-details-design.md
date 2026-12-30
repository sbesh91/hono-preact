# Open-change details design

Covers item 1.1 of #454. Ships in `hono-preact-ui` 0.6.0.

## Intent

An app decides whether an overlay opens or closes, and it can only decide well
if it knows why it is being asked. Every root tells `onOpenChange` the reason,
so "don't close on Escape while the form is dirty" is app code, and no component
needs a prop for it.

Goals:

- One signature on every overlay root, covering opening and closing.
- A controlled root that does not apply a change stays as it was, with focus and
  typed text intact.
- One user action produces one request per overlay.

Non-goals: a veto for uncontrolled roots, and the other items of #454.

## Public API

```ts
type OpenChangeReason =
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

interface OpenChangeDetails {
  reason: OpenChangeReason;
  event: Event;
}

onOpenChange?: (open: boolean, details: OpenChangeDetails) => void;
```

It applies to `Dialog`, `Popover`, `Tooltip`, `Menu`, `Submenu`, `ContextMenu`,
`Select` and `Combobox` roots. `onOpenChange={setOpen}` compiles and behaves the
same.

```tsx
<Dialog.Root
  open={open}
  onOpenChange={(next, { reason }) => {
    if (!next && dirty && reason !== 'close-button') return;
    setOpen(next);
  }}
>
```

| Reason | Reported when |
|---|---|
| `trigger` | The Trigger is pressed, by pointer, key or context-menu gesture |
| `hover` | The pointer rests on a Tooltip or Submenu trigger, or leaves the safe area |
| `focus` | Focus enters or leaves: Tooltip trigger, Combobox input (also a click on it), Tab out of a Menu, Select or Combobox |
| `input` | The user types in a Combobox |
| `arrow-key` | An arrow key opens or closes a Combobox from its input, or ArrowLeft closes a Submenu |
| `item-select` | An item or option is chosen, or a Combobox value is created |
| `close-button` | A Close part is pressed |
| `outside-press` | The press lands outside, including on a Dialog backdrop |
| `escape` | Escape is pressed, or the platform asks to close (Android back) |
| `native-close` | The browser closed the `<dialog>`: a `<form method="dialog">` submit or a direct `close()` call |

`event` is the DOM event behind the request. For a delayed hover it is the
pointer event that started the delay.

### Surface changes

| Change | Why |
|---|---|
| Add `OpenChangeReason`, `OpenChangeDetails` | An app or a wrapping component has to name the callback's argument |
| Remove `DismissReason` | `OpenChangeReason` includes both of its values |
| Remove `closeOnBackdropClick` from `DialogPopup` | The app refuses `outside-press` |
| `useDismiss`: `onDismiss(details: OpenChangeDetails)` | A custom overlay forwards it: `(d) => onOpenChange?.(false, d)` |
| `useSafeArea`: `onClose(event: PointerEvent)` | The hover close needs its event |
| `useControllableState<T, Details extends unknown[] = []>` | The setter forwards extra arguments to `onChange`, so custom overlays get the same signature from the same hook |
| `useListboxSelection`: remove `setOpen` | Selection reports values; the control that owns the popup closes it, and knows the event |

`useDismiss` keeps `escape` and `outsidePress`. They say which events a layer
takes part in: Combobox sets `escape: false` because its input handles Escape.

## Behavior

### One request per action

`dismiss-stack` calls `preventDefault()` on the Escape it hands to a layer, and
handlers further along already skip a prevented event. This fixes two faults:

- Select calls `onOpenChange(false)` twice for one Escape, once from the stack
  and once from its trigger.
- Escape in a Popover inside a Dialog asks both to close. It asks only the
  Popover.

A Tooltip closes on Escape without claiming the key, so the overlay it sits in
is asked by the same press.

### Dialog

Chrome lets a page refuse only so many close requests in a row. Without other
interaction, the third Escape or so sends a `cancel` event that cannot be
prevented and closes the element while `open` is still true.

- **Escape:** the Popup handles `keydown` and prevents the default, unless the
  event is already prevented. The browser never starts its own close, so a
  refusal is reliable and focus stays put.
- **`cancel`:** still handled, for platform close requests that are not key
  presses. When it cannot be prevented, the handler waits for the `close` event
  that follows, so the app is asked once, with reason `escape`.
- **`close`:** when `open` is still true, the Popup requests a close with
  `native-close` (or `escape` after a forced `cancel`), then checks again after
  the next render. If `open` is still true it calls `showModal()`.

A reopened dialog replays its entry animation and runs the browser's initial
focus. This happens only on the last path.

### Combobox

Closing by outside press or Tab reverts the typed text to the committed value.
The revert runs when the popup actually closes for one of those reasons, so a
refused close keeps the text.

### Refusals elsewhere

- A refused hover close is asked again if the pointer keeps moving outside.
- A refused ArrowLeft in a Submenu still moves focus to its trigger.
- Choosing an item updates the value whether or not the close is applied.

## Approaches

1. **Details argument on `onOpenChange` (chosen).** One callback, and the veto is
   the controlled state the app already owns.
2. **A `cancel()` method on the details.** Works for uncontrolled roots, and gives
   apps two ways to refuse a close.
3. **A boolean per behavior.** Each new case is another prop on another part.

## Files

- `packages/ui/src`: new `open-change.ts` for the two types; `dismiss-stack`,
  `use-dismiss`, `use-safe-area`, `use-controllable-state`, `listbox/selection`,
  every overlay root and its `context.ts`, `index.ts`, `api.md`.
- `apps/site`: the root tables for the seven component pages, the Dialog Popup
  table, a "Refusing a close" section on the Dialog page, the four hook pages,
  `UseDismissDemo`, `UseListboxSelectionExample`.

## Verification

- For each root, a test per reason it can report, asserting the exact call list.
- Refusal tests: Dialog for `escape`, `outside-press`, a forced `cancel` and a
  native `close`; Combobox text after a refused outside press and Tab.
- Popover inside Dialog: Escape makes one request, to the Popover.
- Type test: `onOpenChange={setOpen}` compiles.
- Chrome, against the built package: six Escapes in a row on a refusing dialog
  with no script evaluation in between, which would count as interaction and
  hide the forced close; then a refused `<form method="dialog">` submit.
- The ten pre-push steps, plus `run-smoke` on the PR.
