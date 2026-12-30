# The Cloudflare adapter supplies the worker entry

Item 1.5 of #455: a generated app should hold nothing that can fall behind the
framework.

## Goal

A Cloudflare app does not name files the framework generates. Two places do so
today: `main` in `wrangler.jsonc`
(`node_modules/.vite/hono-preact/server-entry.tsx`) and the `deploy` script
(`dist/<name>/wrangler.json`).

## Design

- `cloudflareAdapter()` passes `@cloudflare/vite-plugin` a `config` function that
  sets `main` to the generated entry when the wrangler file has none. A `main` in
  the wrangler file wins.
- The template's `wrangler.jsonc` has no `main`. `apps/site` drops its own too.
- The template's `deploy` script is `wrangler deploy`. The build writes
  `.wrangler/deploy/config.json`, which points wrangler at the generated config
  whatever the app is called.
- The scaffolder's `{{name_underscore}}` placeholder has no remaining use and
  goes.
- The deployment page says where the entry comes from.

No export, option, flag or config key is added. Apps with the old `main` and
deploy script work unchanged.

## Constraints

- Plain `wrangler deploy` or `wrangler dev` before a build fails, because
  `wrangler.jsonc` alone has no entry. The deployment page says to build first.
- The wrangler file sits in the Vite root, the only place
  `@cloudflare/vite-plugin` looks, so a path relative to the root is correct.

## Approaches

- **A (chosen): remove the two copies and add no command.** Nothing is left to
  update in place.
- **B: A, plus a general `add <layer>` command in place of `add-agents`.** Of the
  existing layers only agent guidance can be applied to an existing app safely:
  the UI layer is one install plus a demo page, and the adapter layer rewrites
  the user's `vite.config.ts`. That is five years of surface for one use.

## Tests

- Unit: the adapter's `config` function fills a missing `main` and keeps a set
  one; the generated app has no `main` and no path in its `deploy` script.
- Smoke: the packed Cloudflare apps run dev, build and serve with no `main`, and
  their `deploy` script passes with `--dry-run`. The integration fixtures keep
  `main`, which covers existing apps.
