# One spelling per component part in hono-preact-ui

Covers items 3.1 and 3.2 of #454. Ships in `hono-preact-ui` 0.6.0.

## Why

Every part of every component is exported twice, as `Dialog.Root` and as
`DialogRoot`. Examples and search results split across the two, and each new
part adds two public names and a props type. The object behind `Dialog.Root`
also keeps every part of a component in the bundle, used or not.

## What changes

### Parts are reached through their component

Each component is an ES module namespace. `Dialog.Root` is the one spelling of
a part, and `Dialog.RootProps` the one spelling of its props.

```tsx
import { Dialog } from 'hono-preact-ui';

function Panel(props: Dialog.RootProps) {
  return (
    <Dialog.Root {...props}>
      <Dialog.Popup aria-label="Panel">...</Dialog.Popup>
    </Dialog.Root>
  );
}
```

It applies to `Dialog`, `Popover`, `Tooltip`, `Menu`, `ContextMenu`, `Select`,
`Combobox`, `Listbox` and `Toast` in the main entry, and to `Table` in
`hono-preact-ui/table`.

- A name loses its component prefix: `SelectOptionGroupProps` is
  `Select.OptionGroupProps`.
- Submenu parts keep theirs, under both menus: `Menu.SubmenuRoot`,
  `ContextMenu.SubmenuRootProps`.
- `ContextMenu` carries the props types of the Menu parts it shares, so
  `ContextMenu.ItemProps` exists.
- Types that belong to a component move with it: `Combobox.Filter`,
  `Combobox.AutocompleteMode`, `Combobox.ValueState`, `Table.HeaderCellState`.
- `toast`, `Toaster`, `ToasterProps`, `ToastRecord`, `ToastOptions`,
  `ToastType`, `ToastPosition` and `ToastActionData` stay as they are. They
  belong to the `toast()` function and the `Toaster`, not to a part.

The main entry goes from 209 names to 60.

### Two converters leave the public surface

`placementFor` and `sideAlignFromPlacement` are internal. Their signatures use
floating-ui's `Placement`, which would make a floating-ui major release a
breaking change of ours.

Every hook stays public, with its option and result types, and so do
`mergeRefs`, `renderElement`, `normalizeSelectionProps` and `matchSubstring`.

## Bundle size

Gzipped size of a page that imports a few parts:

| Bundler             | Component | Object | Namespace |
| ------------------- | --------- | ------ | --------- |
| Rolldown (Vite 8)   | Menu      | 6,983  | 5,192     |
| Rolldown (Vite 8)   | Combobox  | 7,666  | 7,013     |
| Rolldown (Vite 8)   | Dialog    | 2,691  | 2,615     |
| Rollup              | Menu      | 6,095  | 6,047     |
| esbuild             | Menu      | 7,539  | 7,614     |

esbuild keeps every part of a namespace that is re-exported from another module.

## Tooling

- `scripts/api-report.mjs` lists each member of a namespace under its dotted
  name, so `api.md` still shows every part and props type.
- The docs coverage gate checks each member in its dotted form on the
  component's own page. That adds the shared `ContextMenu` parts, which it does
  not check today.

## Migration

| Before                                              | After                                 |
| --------------------------------------------------- | ------------------------------------- |
| `import { DialogRoot }` and `<DialogRoot>`          | `import { Dialog }`, `<Dialog.Root>`  |
| `DialogRootProps`                                   | `Dialog.RootProps`                    |
| `ComboboxFilter`, `AutocompleteMode`                | `Combobox.Filter`, `Combobox.AutocompleteMode` |
| `SubmenuRoot`                                       | `Menu.SubmenuRoot`                    |
| `placementFor`, `sideAlignFromPlacement`            | the `side` and `align` that `usePosition` returns |

Code that already uses `Dialog.Root` does not change. `Dialog` is no longer a
plain object, so assigning to `Dialog.Root` throws.

The `ui` template of `create-hono-preact` uses the namespace form, which also
works with the published 0.5.2.

## Testing

- The API report prints namespace members, their types, and nothing twice under
  two spellings.
- Every component exposes its parts and no flat name is exported.
- `Dialog.RootProps` and a generic part such as `Select.Root<number>`
  type-check through the public entry.
- A production Vite build that uses `Menu.Root` alone does not contain the
  checkbox, radio or submenu parts.
- The docs gate fails when a namespace member is missing from its page.
