# One name per timing setting

Covers item 1.2 of #454. Ships in `hono-preact-ui` 0.6.0.

## Why

The same setting has different names on components and hooks, and `usePresence`
has a limit that cuts off any exit animation longer than 3 seconds. The limit
can be raised on the hook, but not on the components that use it.

## What changes

| Where                               | Setting                   | Default (ms) |
| ----------------------------------- | ------------------------- | ------------ |
| `Tooltip.Root`                      | `openDelay`, `closeDelay` | 600, 300     |
| `Menu` / `ContextMenu.SubmenuRoot`  | `openDelay`, `closeDelay` | 100, 300     |
| `useSafeArea`                       | `closeDelay`              | 300          |
| `useTypeahead`                      | `resetDelay`              | 500          |

- `graceMs` on `useSafeArea` is renamed to `closeDelay`.
- `idleMs` on `useTypeahead` is renamed to `resetDelay`.
- `timeoutCap` is gone from `UsePresenceOptions`, which keeps `onExitComplete`.

### How long an exit may take

`usePresence` waits for the exit animations to finish. An exit animation is one
inside the element that starts when the close begins or later. An animation that
was already running, is paused, repeats forever or follows scrolling is
decoration and is not waited for.

A timer closes anyway if an exit animation never reports that it finished:

- The timer is the longest end time the browser reports, plus 100 ms.
- When no animation reports an end time above zero that `setTimeout` can hold
  (about 24 days), the timer is 3000 ms.

This applies to every component built on `usePresence`. An app that wants a
shorter exit shortens its CSS animation.

## Approaches

- **Rename, and take the limit from the animation (chosen):** long exits work
  everywhere with no setting.
- **Rename only:** components still cut off long exits.
- **Add the limit to each component:** repeats a setting that the animation's
  own length already answers.
