# `Toaster` as a composable part

Covers item 1.4 of #454. Ships in `hono-preact-ui` 0.6.0.

## Why

Every other component gives the app its elements: each part takes `render` and
native attributes, and the app's CSS does the layout. `Toaster` takes a short
list of settings instead. `gap` and the 16px step between collapsed toasts are
layout values computed in JavaScript, `visibleToasts` sets a variable that
nothing reads, `expand` repeats what CSS can say, and `hotkey` is an app
decision that adds a document listener to every app that shows a toast.

## What changes

```tsx
const region = useRef<HTMLElement>(null);

<Toaster
  position="bottom-right"
  aria-label="Alerts"
  class="toaster"
  render={<section ref={region} />}
>
  {renderToast}
</Toaster>;
```

`ToasterProps` is `position`, `render`, `children`, and every native attribute
of the region element.

- `position` stays a prop because it sets the swipe direction. It is also the
  `data-position` attribute and the `render` state, `{ position }`.
- `aria-label` defaults to `Notifications`.
- An app's event handlers run together with the component's own.
- To get the region element, put a `ref` on the `render` element, as with the
  other parts. Preact 10 does not pass `ref` to a component, so `ToasterProps`
  leaves it out and TypeScript reports `<Toaster ref>`.
- The component always sets `popover="manual"`, `role="region"`,
  `tabIndex={-1}` and `data-position`.
- `gap`, `visibleToasts`, `expand`, `hotkey` and `label` are gone.

### Stacking variables

Each `Toast.Root` reports measurements and the app's CSS turns them into a
position:

| Variable                 | Value                                               |
| ------------------------ | --------------------------------------------------- |
| `--toast-index`          | Place in the stack, 0 at the front                  |
| `--toasts-before`        | Number of toasts in front                           |
| `--toasts-height-before` | Total height of the toasts in front, in px, no gaps |
| `--toast-height`         | Own height, in px                                   |
| `--toast-swipe-amount`   | Distance dragged, in px                             |

The component no longer sets `--toast-offset` or `--toasts-visible`. The
stylesheet in the docs computes `--toast-offset` itself:

```css
.toast:not([data-expanded]) {
  --toast-offset: calc(var(--toasts-before) * 16px);
}
.toast[data-expanded] {
  --toast-offset: calc(
    var(--toasts-height-before) + var(--toasts-before) * 14px
  );
}
```

An app that wants the stack always open applies its whole `[data-expanded]` rule
in both states.

### Focusing the region

`renderElement` merges the `ref` on a `render` element with the part's own, for
every part. Preact 10 keeps that `ref` on the VNode, so it is read from there.
`mergeRefs` returns the same callback for the same refs, so a stable function
`ref` attaches once, and it runs a cleanup function that a `ref` returns.

The docs show a shortcut as app code. Both site toasters use it, so Alt+T keeps
working there.

```tsx
useEffect(() => {
  const onKeyDown = (event: KeyboardEvent) => {
    // `code`, because Alt+T types a symbol on macOS.
    if (event.altKey && event.code === 'KeyT') {
      event.preventDefault();
      region.current?.focus();
    }
  };
  document.addEventListener('keydown', onKeyDown);
  return () => document.removeEventListener('keydown', onKeyDown);
}, []);
```

## Approaches

- **Measurements from the component, layout in CSS (chosen).** One place for
  each layout value, and it can change per breakpoint.
- **Keep the layout props and add `render`.** No migration, but two ways to set
  the same spacing.

## Migration

- Move `gap` into the expanded formula above, and `expand` into CSS.
- Rename `label` to `aria-label`.
- Add the listener above if the app relies on Alt+T.
- Delete `visibleToasts`. It had no effect.
- **Add the two `--toast-offset` rules to any stylesheet that reads
  `--toast-offset`.** Without them toasts overlap, and nothing reports it.

TypeScript reports each removed prop. Without type checking, a removed prop
becomes an attribute on the region and has no effect.

## Testing

- `render` with its `ref`, native attributes and handlers reach the region
  (behavior),
  and the removed props are type errors (types).
- An app's handlers do not stop hover and focus from expanding the stack.
- `--toasts-height-before` is the sum of the heights in front, collapsed and
  expanded, and follows a height change.
- In a browser, the docs demo shows a 16px step when collapsed and a 14px gap
  when expanded, and Alt+T focuses the region.
