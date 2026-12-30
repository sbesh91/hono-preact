# Scaffolder pins and package exports

Issue #455, items 3.1 and 2.4.

## Goal

A published `create-hono-preact` never writes a version that is not on npm, and
its internal modules stay free to change.

## Design

- **`hono-preact` pin.** `create-hono-preact` and `hono-preact` release with the
  same version, so the CLI writes `^<major>.<minor>.0` of its own version. The
  base template holds a `{{version}}` placeholder where the pin goes.
- **`hono-preact-ui` pin.** The ui has its own version line, so its pin is a
  literal in `templates/feature/ui/package.json`. A unit test compares it with
  `packages/ui/package.json`, and another compares the CLI's version with
  `hono-preact`'s.
- **Release order.** `pnpm release:ui` runs before `pnpm release`.
  `pnpm release` stops before publishing anything when the workspace's
  `hono-preact-ui` version is not on npm. A dry run prints that as a note, since
  it runs before the ui is published.
- **Exports.** The `create-hono-preact` manifest exports only `./package.json`.
  The command is a `bin` entry, which `exports` does not affect.

## Approaches

- **Pin from the CLI's own version (chosen).** The repo and the published
  package behave the same, and there is no pack step.
- **Write the pins in `prepack`.** Packing edits tracked files and restores them,
  and the scaffolder run from the repo, as CI does, has no pins.
