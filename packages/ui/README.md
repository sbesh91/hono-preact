# hono-preact-ui

Standalone, unstyled, accessible UI primitives for Preact. Built native to
Preact (no React compat), leaning on the platform: the native `<dialog>`
element and top layer, `inert`, and a thin ARIA, keyboard, and state layer on
top. Style it however you like through the `data-state` contract and the
`render` prop. Part of the hono-preact project; usable in any Preact app.

## Install

```sh
npm install hono-preact-ui
```

Requires `preact` (>=10.28.0 <11) as a peer dependency.

The data table lives in its own entry, `hono-preact-ui/table`, and needs
`@tanstack/preact-table`. See the
[Table guide](https://framework.sbesh.com/docs/components/table).

## Documentation

Component guides and the full API reference live at
[framework.sbesh.com/docs/components](https://framework.sbesh.com/docs/components).
