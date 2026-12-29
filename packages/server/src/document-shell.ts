import type { AppConfig } from '@hono-preact/iso';
import type { ChannelSnapshot } from '@hono-preact/iso/internal';
import { ROUTE_MODULE_ATTR } from '@hono-preact/iso/internal/runtime';
import { fontMimeType } from './font-preload.js';
import { speculationRulesTag } from './speculation-rules.js';

/**
 * Serialize a value for interpolation into an inline `<script>`.
 *
 * `JSON.stringify` alone is a stored-XSS sink here: a published value is
 * app-authored and may carry user data, and a `</script>` inside a string
 * closes the tag the parser is in. Escaping `<` covers that and the `<!--`
 * case; escaping the line separators covers the two code points that are legal
 * in JSON strings but terminate a JavaScript line.
 */
function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toAttrs(obj: Record<string, string | undefined>): string {
  return Object.entries(obj)
    .filter(([, v]) => v != null)
    .map(([k, v]) => `${k}="${escapeHtml(String(v))}"`)
    .join(' ');
}

/**
 * Remove the first `<title>…</title>` from the `<head>` so a freshly injected
 * one is the document's only title. The `<Head>` component always renders a
 * static `<title>`; callers apply this only when they are about to inject a
 * resolved title, so the two never coexist (see the `titleSource` note in
 * `assembleDocument` and issue #293).
 *
 * Scoped to before the first `</head>` (matched exactly as the injection's
 * `html.replace('</head>', …)` does) so a `<title>` inside a body inline-SVG,
 * which is valid SVG and legitimately part of the page, is never touched. The
 * `<title[\s>]` guard matches `<title>` and `<title lang="…">` but not a
 * hypothetical `<titlebar>`, and the empty-string replacement expands no
 * `$`-patterns, so no replacer function is needed here.
 */
function stripHeadTitle(html: string): string {
  const headEnd = html.indexOf('</head>');
  if (headEnd === -1) return html;
  const head = html.slice(0, headEnd);
  const stripped = head.replace(/<title[\s>][\s\S]*?<\/title>/i, '');
  return stripped === head ? html : stripped + html.slice(headEnd);
}

/** The subset of `hoofd`'s `toStatic()` output the document shell consumes. */
export type HeadStatic = {
  title?: string;
  lang?: string;
  metas?: Record<string, string | undefined>[];
  links?: Record<string, string | undefined>[];
};

/**
 * Assemble the full HTML document from the prerendered tree plus the collected
 * head metadata. Injects `<title>`/`<meta>`/`<link>`/speculation-rules into the
 * `</head>`, then either threads `lang` into a Layout-owned `<html>` or wraps a
 * fragment in the framework's `<html lang>` shell.
 *
 * Pure string assembly, no streaming concerns, so it is unit-testable in
 * isolation. The `</head>` injection is the one place coupled to the Layout's
 * markup; when the Layout owns the shell but emits no `</head>`, the head tags
 * would silently vanish, so we warn (see `warnMissingMarker`). A fragment with
 * no head is the supported custom-entry case and is left alone.
 */
export function assembleDocument(opts: {
  html: string;
  head: HeadStatic;
  defaultTitle?: string;
  appConfig?: AppConfig;
  /**
   * The client entry's static-import closure as root-relative URLs. Emitted as
   * `<link rel="modulepreload">` hints so the browser fetches these boot chunks
   * alongside the entry instead of after parsing it (see issue #249). Empty or
   * omitted -> no hints.
   */
  preloadModules?: string[];
  /**
   * Route import key per route chunk URL. A hinted chunk with a key carries it
   * as `ROUTE_MODULE_ATTR`, which is how the client finds the served page's
   * route modules without loading the import table.
   */
  routeImportKeys?: Record<string, string>;
  /**
   * The matched route's own chunk URLs (`selectRoutePreload` output), injected
   * as `<link rel="modulepreload">` hints alongside the closure ones and with
   * the same `fetchpriority="low"`, since they are hydration-only like the
   * closure. Empty or omitted -> nothing added. See issue #249.
   */
  routePreloadModules?: string[];
  /**
   * The matched route's own stylesheet URLs (`selectRoutePreload` over the CSS
   * map). Injected as `<link rel="stylesheet">` after the app's own head tags so
   * route rules keep their cascade position over the global sheet. Unlike the
   * modulepreload hints these are render-critical: a dropped route sheet is a
   * broken page, so they count toward the missing-</head> warning below.
   */
  routeStyleSheets?: string[];
  /**
   * The app's global stylesheet URLs (framework-owned delivery via
   * `css.global`): the auto-split residual in prod, the dev source URL in dev.
   * Injected before the route sheets so route rules keep their documented
   * tie-winning cascade position over the global sheet. Render-critical like
   * routeStyleSheets (counts toward the missing-</head> warnings).
   */
  globalStyleSheets?: string[];
  /**
   * This request's published channel snapshot, emitted as an inline bootstrap
   * so the client store has a server-authored value before any client
   * middleware runs. `null` or omitted emits nothing.
   */
  channels?: ChannelSnapshot | null;
}): string {
  const {
    html,
    head,
    defaultTitle,
    appConfig,
    preloadModules = [],
    routePreloadModules = [],
    routeImportKeys = {},
    routeStyleSheets = [],
    globalStyleSheets = [],
    channels,
  } = opts;
  const { title, lang, metas = [], links = [] } = head;

  // Resolve the document's single title: hoofd's collected title when a page
  // set one (useTitle/useTitleTemplate), else the caller's defaultTitle. Only
  // inject when one of those exists; a title-less render keeps the Layout's own
  // static <title> (from <Head defaultTitle>) as the fallback.
  //
  // When we DO inject, we first strip the Layout's static <title> below (see
  // stripHeadTitle). The <Head> component always renders one, so injecting a
  // second ships a duplicate; and because browsers use the FIRST <title>
  // element (not the last), the static fallback would otherwise shadow the real
  // page title in the pre-hydration/no-JS document (wrong title for crawlers
  // and social cards). See issue #293.
  const titleSource = title ?? defaultTitle;
  // The Layout/user's own head tags, kept separate from framework-injected
  // preload hints so the latter can't manufacture the missing-</head> warning
  // below (see the guard).
  const userHeadTags = [
    titleSource != null ? `<title>${escapeHtml(titleSource)}</title>` : '',
    ...metas.map((m) => `<meta ${toAttrs(m)} />`),
    ...links.map((l) => `<link ${toAttrs(l)} />`),
    speculationRulesTag(appConfig ?? {}),
  ].filter(Boolean);

  // Preload hints go first (earliest discovery) and reuse toAttrs so their href
  // is escaped by the same policy as every other injected <link>.
  //
  // fetchpriority="low": the boot closure is for hydration, not first paint (the
  // SSR content paints from the render-blocking CSS + fonts without it). Left at
  // the default "High", the preloads contend with those VeryHigh render-critical
  // resources for early bandwidth and nudge FCP/LCP later. Low priority keeps the
  // early discovery (fills the connection's idle window) while yielding the pipe
  // to CSS/fonts, so first paint is protected. Degrades gracefully (unknown attr
  // is ignored). See issue #249.
  // The client entry's closure first, then the matched route's own chunks; both
  // are hydration-only, so both are hinted at fetchpriority="low" (see the note
  // above) and both count as framework-injected preloads that must not trigger
  // the missing-</head> warning below.
  const preloadTag = (href: string): string =>
    `<link ${toAttrs({
      rel: 'modulepreload',
      href,
      fetchpriority: 'low',
      [ROUTE_MODULE_ATTR]: routeImportKeys[href],
    })} />`;
  const preloadTags = [
    ...preloadModules.map(preloadTag),
    ...routePreloadModules.map(preloadTag),
  ];

  const styleTag = (href: string): string =>
    `<link ${toAttrs({ rel: 'stylesheet', href })} />`;
  const globalStyleTags = globalStyleSheets.map(styleTag);
  const routeStyleTags = routeStyleSheets.map(styleTag);

  // Font preloads are render-critical resources (default High priority), so they
  // go FIRST in the head for earliest discovery, ahead of the fetchpriority=low
  // modulepreload hints. crossorigin is mandatory: fonts fetch in CORS mode even
  // same-origin, so a preload without it does not match the request and
  // double-fetches. type lets the browser skip a format it cannot use (omitted
  // for an unrecognized extension). Like the modulepreload hints these are
  // droppable (the Link header still carries them), so they are NOT counted in
  // the missing-</head> warning below.
  const fontPreloadTags = (appConfig?.fonts ?? []).map(
    (href) =>
      `<link ${toAttrs({ rel: 'preload', as: 'font', type: fontMimeType(href), href, crossorigin: '' })} />`
  );

  const headTags = [
    ...fontPreloadTags,
    ...preloadTags,
    ...userHeadTags,
    ...globalStyleTags,
    ...routeStyleTags,
  ].join('\n        ');

  // Strip the Layout's own static <title> so the injected one (carried in
  // userHeadTags) is the document's sole title. Guarded on titleSource: a
  // title-less render injects no <title>, so the static fallback is left in
  // place. Everything downstream (the <html> detection, the missing-</head>
  // warning, and the </head> injection) operates on this stripped source.
  const source = titleSource != null ? stripHeadTitle(html) : html;

  // If the rendered tree already starts with <html>, the user's Layout owns
  // the document shell. Inject hoofd's lang into that <html> tag (if hoofd
  // dispatched one) and emit only the doctype; do not double-wrap.
  // Otherwise (custom server entry rendering a fragment) keep the framework's
  // <html lang> wrapper for backward compatibility.
  const startsWithHtml = /^\s*<html(\s|>)/i.test(source);

  // Warn when the Layout would drop render-critical head content: the user's own
  // head tags OR the global/route stylesheets. Framework preload hints still
  // don't count (dropping a hint is acceptable; the Link header carries the
  // closure).
  if (
    startsWithHtml &&
    (userHeadTags.length > 0 ||
      routeStyleTags.length + globalStyleTags.length > 0) &&
    !source.includes('</head>')
  ) {
    warnMissingMarker(
      '</head>',
      'the Layout owns the document (<html>…) but emitted no </head>; ' +
        'injected <title>/<meta>/<link> tags were dropped'
    );
  }

  // A fragment (no <html>) gets the framework's own <html lang> wrapper below,
  // which has no <head> to inject into, so global/route stylesheets are dropped
  // silently. Modulepreload hints being dropped there is fine (see the guard
  // above), but global/route stylesheets are render-critical: warn so this is
  // debuggable instead of shipping a route with no styles.
  if (!startsWithHtml && routeStyleTags.length + globalStyleTags.length > 0) {
    warnMissingMarker(
      '</head>',
      'the rendered output is a fragment (no <html>), so the framework ' +
        '<html> wrapper has no <head> and the render-critical stylesheet ' +
        'links (global and route CSS) were dropped; a route that relies on ' +
        'global or route-scoped CSS must render a document (a Layout with ' +
        '<Head>), not a bare fragment'
    );
  }
  // A replacement FUNCTION, not a template string: `String.prototype.replace`
  // expands `$&`/`$\``/`$'`/`$<name>` patterns in a string replacement, and
  // `headTags` embeds user-derived content (page title, meta/link attrs from
  // route modules). A title containing e.g. `$&` would otherwise duplicate
  // the matched `</head>` into the output instead of rendering literally. A
  // function return value is inserted verbatim, with no pattern expansion.
  const inner = source.replace('</head>', () => `${headTags}\n      </head>`);

  const assembled = startsWithHtml
    ? lang != null
      ? // Same hazard as the </head> injection above (a replacer function,
        // not a template string, so `lang` cannot expand `$`-patterns); the
        // captured trailing character (`\s` or `>`) is threaded through the
        // callback's own argument instead of a literal `$1` for the same
        // reason.
        inner.replace(
          /<html(\s|>)/i,
          (_match, tail: string) => `<html lang="${escapeHtml(lang)}"${tail}`
        )
      : inner
    : `<html lang="${escapeHtml(lang ?? 'en-US')}">\n${inner}\n</html>`;

  // The channel bootstrap has to execute before the client entry does:
  // `bootClient()` seeds the channel store from `window.__HP_CHANNELS__`, and a
  // boot that runs first reads an empty store and lets a client guard redirect
  // off a page that loaded fine. `<ClientScript />` renders `<script type="module"
  // async>`, which is NOT deferred to end of parse: with a warm HTTP cache it can
  // execute the moment it is ready, mid-parse. So the bootstrap goes immediately
  // after the opening `<head>` tag, ahead of every script the document can
  // contain, wherever the Layout chose to put `<ClientScript />`.
  //
  // `channels` is read here rather than during the head assembly above because
  // it is orthogonal to it: a `null`/empty snapshot emits nothing at all.
  const channelBootstrap =
    channels && Object.keys(channels).length > 0
      ? `<script>window.__HP_CHANNELS__=${serializeForScript(channels)}</script>`
      : '';
  if (!channelBootstrap) return assembled;

  // Replacer function for the same reason as the </head> and lang injections
  // above: the serialized snapshot is app-authored data and must not be
  // interpreted for `$`-patterns.
  //
  // A fragment render (or any output with no `<head>`) has no head to open, so
  // the bootstrap falls back to the end of the document. Nothing precedes the
  // client script there either, because a document with no head is the custom
  // entry case and carries no framework-injected head tags at all.
  const headOpen = /<head(\s[^>]*)?>/i.exec(assembled);
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length;
    return `${assembled.slice(0, at)}\n        ${channelBootstrap}${assembled.slice(at)}`;
  }
  return assembled.includes('</body>')
    ? assembled.replace('</body>', () => `${channelBootstrap}\n  </body>`)
    : assembled.replace('</html>', () => `${channelBootstrap}\n</html>`);
}

/**
 * Warn (once-ish, to the server console) that a Layout-markup marker the
 * document/stream assembly depends on was absent, so the silent-drop failure
 * mode of the regex seams is at least debuggable.
 */
export function warnMissingMarker(marker: string, detail: string): void {
  console.warn(`[hono-preact] expected ${marker} in rendered HTML: ${detail}.`);
}
