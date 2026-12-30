# Placement props on the Positioner

Covers item 2.3 of #454. Ships in `hono-preact-ui` 0.6.0.

## Why

`side`, `align` and `offset` describe where the positioned element goes, and
each overlay has a part for that element: the Positioner. The props sit on the
Root, which only passes them down. An app that wraps a Positioner in its own
component cannot set the placement there.

## What changes

```tsx
<Popover.Root>
  <Popover.Trigger>Open</Popover.Trigger>
  <Popover.Positioner side="top" align="end" offset={4}>
    <Popover.Popup>...</Popover.Popup>
  </Popover.Positioner>
</Popover.Root>
```

The seven roots stop accepting `side`, `align` and `offset`. Every Positioner
accepts them, with these defaults:

| Part                                                         | `side`   | `align`  | `offset` |
| ------------------------------------------------------------ | -------- | -------- | -------- |
| `Popover.Positioner`                                         | `bottom` | `center` | 8        |
| `Tooltip.Positioner`                                         | `top`    | `center` | 8        |
| `Menu.Positioner`, `Select.Positioner`, `Combobox.Positioner` | `bottom` | `start`  | 8        |
| `ContextMenu.Positioner`                                     | `bottom` | `start`  | 0        |
| `Menu.SubmenuPositioner`, `ContextMenu.SubmenuPositioner`    | `right`  | `start`  | 0        |

- `PositioningProps` stays public and is part of each `PositionerProps`.
- `ContextMenu.Positioner` is its own part because its default offset differs
  from Menu's. `ContextMenu.PositionerProps` is the same type as
  `Menu.PositionerProps`.
- Passing `undefined` for a prop gives that part's default.
- `data-side`, `data-align` and the `render` state report the resolved
  placement, which can differ from the props after a collision.
- `usePosition` and `usePositioner` do not change.

## Approaches

- **Positioner only (chosen).** One place to write placement, on the element it
  describes.
- **Root and Positioner both.** Existing apps keep working, at the cost of two
  spellings and a precedence rule.

## Migration

Move `side`, `align` and `offset` from the Root to its Positioner. For a
submenu, that is `SubmenuRoot` to `SubmenuPositioner`. TypeScript reports each
place. Without type checking, a prop left on the Root is ignored and the default
placement applies.

Inside `ContextMenu.Root`, use `ContextMenu.Positioner`. `Menu.Positioner`
applies Menu's 8px gap there, and TypeScript does not report it.

## Testing

- Each Positioner accepts the three props, and no Root does (types).
- Each Positioner passes its defaults, and any prop it is given, to the
  position calculation.
- Changing `side` while the overlay is open moves it.
- The docs list the props on the Positioner of each component.
