# Framework-owned head hooks

Issues: #460, #466

## Goal

The document head is right after every navigation: the innermost component that sets a field wins, and when nothing sets it, the value the server would have sent comes back.

`hono-preact` implements `useTitle`, `useTitleTemplate`, `useMeta`, `useLink`, `useLang` and `useScript` itself. The `hoofd` dependency is removed.

## Public surface

No export is added, removed or renamed. Every hook keeps its signature, and `MetaOptions`, `LinkOptions` and `ScriptOptions` keep their fields and accepted values. In `api.md` these nine entries change from `re-export from 'hoofd/preact'` to full signatures.

## Which value wins

Each hook call takes a number the first time it renders. A parent renders before its child, so a child always has a higher number, however late it loads. The mounted call with the highest number wins.

- Title, title template, `lang`, and each meta key (`name`, `property`, `httpEquiv` or `charset`) are ranked separately.
- The browser updates in the same step as the commit, with no timer.
- When the winner unmounts, the next highest takes over. When none is left, the server's fallback returns.
- The server ranks calls the same way, so both sides agree.

Links and scripts are not ranked. Each `useLink` call owns one tag.

## Fallbacks

- **Title.** The fallback is `renderPage`'s `defaultTitle`, or the Layout's own `<title>`. When a page sets a title, the server adds the fallback to the tag: `<title data-hp-default="My App">Movies</title>`. With no page title, the `<title>` text already is the fallback, and the browser records it in the same attribute before its first change.
- **Language.** Works the same way, with `data-hp-default-lang` on `<html>` holding the Layout's own `lang`. If the Layout has none, the `lang` attribute is removed.
- **Layout values.** `src/Layout.tsx` renders on the server only, so the document carries what its hooks set, as JSON in `<script type="application/json" data-hp-head>`. In both places these values rank below every call inside `<Routes>` and above the fallbacks here. A link set there is not marked, so no page adopts or removes it.
- **Template.** A template applies only to a title set by `useTitle`. The fallback title is shown as written, on both sides.

## Tags the hooks own

The server marks every `<meta>` and `<link>` it injects for a hook with `data-hp-head`. In the browser the hooks adopt, change and remove only marked tags, so tags the Layout renders itself are never touched. To let pages override a site-wide description, set it with `useMeta` in the layout.

`useScript` runs in the browser only, and the docs say so. Calls with the same `id` or `src` share one tag, which is removed when the last of them unmounts.

Values are escaped once, when the server writes the document.

## Structure

- `packages/iso/src/head-hooks.ts`: the six hooks, their option types and the browser-side ranking.
- `packages/iso/src/internal/`: the per-request collector and its context, used by `renderPage`. Internal, so not in `api.md`.
- `packages/server/src/render.tsx`, `document-shell.ts`: provide the collector, write the marks and fallbacks.

An app that uses none of the hooks ships none of this code. The core and floor size limits stay as they are.

## Docs

`head.mdx`, `render-page.mdx`, `structure.mdx` and the v0.16 release notes describe this behaviour.

## Checks

- Layout and page titles with the page arriving 0, 1, 5, 10 and 50 ms late, through real routes.
- The other six bugs in #466, one test each.
- Titled page to untitled page restores the fallback, for both sources of the fallback and with a template mounted. The same for `lang`.
- Two concurrent server renders do not share values.
- A subtree that suspends and resumes keeps its ranking.
- A page title containing quotes or `</title>` stays escaped in the attribute and the text.
- Gzip size of `useTitle` alone and of all six hooks, against 1,671 B and 2,321 B with `hoofd`.
- Chrome, on the preview deploy: load and navigate between titled and untitled pages, and a layout and page that both set a title.
