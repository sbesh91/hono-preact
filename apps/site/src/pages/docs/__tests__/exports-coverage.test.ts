import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as root from 'hono-preact';
import * as page from 'hono-preact/page';
import * as server from 'hono-preact/server';
import * as viteApi from 'hono-preact/vite';
import * as cloudflare from 'hono-preact/adapter-cloudflare';
import * as node from 'hono-preact/adapter-node';
import * as ui from 'hono-preact-ui';
import * as uiTable from 'hono-preact-ui/table';
import * as uiTableVirtual from 'hono-preact-ui/table/virtual';
import {
  codeSpansOf,
  isCitedInCode,
  readCodeSpans,
} from './helpers/docs-corpus.js';

const here = dirname(fileURLToPath(import.meta.url));
const docsDir = resolve(here, '..');

// Public runtime exports that are intentionally undocumented. Each entry is a
// deliberate choice (a feature kept out of the docs); add to this set ONLY with a one-line reason.
const INTENTIONALLY_UNDOCUMENTED = new Set<string>([
  // Advanced / escape-hatch exports (triaged 2026-06-14): the documented API is
  // the higher-level one noted on each line.
  'ActionResultContext', // low-level SSR context; useActionResult() is the documented API
  'isTimeout', // advanced predicate for inspecting timeout outcomes in custom handler code; timeouts themselves are documented via timeout()
  'timeoutOutcome', // advanced constructor for timeout outcomes in custom handler code; timeouts themselves are documented via timeout()
  'useRoute', // untyped params; useParams() is the documented route-params API
]);

// Public `hono-preact-ui` exports that are intentionally undocumented. Same
// contract as the runtime allowlist above: one stated reason per entry. Empty
// today (every UI export is documented); it exists so a deliberate future
// exception has a home instead of loosening the gate.
const UI_INTENTIONALLY_UNDOCUMENTED = new Set<string>([]);

function runtimeNames(mod: Record<string, unknown>): string[] {
  return Object.keys(mod).filter((k) => k !== 'default');
}

// The runtime names of a UI entry, with each component replaced by the parts
// reached through it: `Dialog` becomes `Dialog.Root`, `Dialog.Close`, and so on.
// A component is a capitalized export that holds an object, not a function.
function uiNames(mod: Record<string, unknown>): string[] {
  return runtimeNames(mod).flatMap((name) => {
    const value = mod[name];
    return /^[A-Z]/.test(name) && typeof value === 'object' && value !== null
      ? Object.keys(value).map((part) => `${name}.${part}`)
      : [name];
  });
}

// `PascalCase`/`camelCase` -> `kebab-case` (`useControllableState` ->
// `use-controllable-state`, `ContextMenu` -> `context-menu`), the naming
// convention that maps a UI export to its dedicated `components/<kebab>.mdx`.
const kebab = (s: string): string =>
  s
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase();

// UI exports documented on a SHARED page instead of a dedicated
// `components/<kebab>.mdx` one (a filter util on its component's page, say). One stated home per entry;
// add to this map ONLY with the page the export is actually documented on.
const UI_SHARED_PAGE = new Map<string, string>([
  ['Toaster', 'toast.mdx'],
  ['matchSubstring', 'combobox.mdx'],
  ['normalizeSelectionProps', 'use-listbox-selection.mdx'],
  ['useVirtualRows', 'table.mdx'],
]);

// The `components/<file>.mdx` page that OWNS a UI export's documentation: an
// explicit shared page, else the component's page for a part (`Dialog.Close` ->
// `dialog.mdx`), else the export's own dedicated kebab page.
function owningPageFile(name: string): string {
  return UI_SHARED_PAGE.get(name) ?? `${kebab(name.split('.')[0])}.mdx`;
}

// Is `name` documented on its OWNING page? The page must EXIST (a deleted page
// reads as undocumented -- the gap this closes: a whole-corpus match passed
// green when a single-symbol page was deleted but the symbol was still
// name-dropped on a sibling page) and cite the symbol as an app writes it, so a
// part counts only in dot form. `readPage` is injected so the deleted-page
// behavior is unit-testable without touching the filesystem.
function isDocumented(
  name: string,
  readPage: (file: string) => string | undefined
): boolean {
  const content = readPage(owningPageFile(name));
  if (content === undefined) return false;
  return new RegExp(`\\b${name.replace('.', '\\.')}\\b`).test(content);
}

// CODE SPANS, not whole pages. A prose match calls a symbol documented on
// sight when its name is ordinary English, which several exports are
// (`signal`, `computed`, `effect`, `batch`, `untracked`). The type-member gate
// was hardened this way in #354 and the UI arm below in #222; this is the same
// treatment for the runtime arm, which was the last one still matching prose.
//
// Switching cost nothing to fix: every documented export was already cited in a
// code span, so no page needed editing and no allowlist entry was added. The
// hole was real but unexploited -- which is exactly when to close it.
const codeSpans = readCodeSpans(docsDir);

// Reads a UI component doc page's content, or `undefined` if the page does not
// exist. Injected into `isDocumented` so the deleted-page path is testable.
const componentsDir = resolve(docsDir, 'components');
const readComponentPage = (file: string): string | undefined => {
  const p = resolve(componentsDir, file);
  return existsSync(p) ? readFileSync(p, 'utf8') : undefined;
};

const allExports = [
  ...runtimeNames(root),
  ...runtimeNames(page),
  ...runtimeNames(server),
  ...runtimeNames(viteApi),
  ...runtimeNames(cloudflare),
  ...runtimeNames(node),
];

describe('public runtime exports are documented', () => {
  for (const name of [...new Set(allExports)].sort()) {
    if (INTENTIONALLY_UNDOCUMENTED.has(name)) continue;
    it(`documents ${name}`, () => {
      expect(
        isCitedInCode(name, codeSpans),
        `${name} not cited as code in any docs page ` +
          `(a prose mention is not a usable reference)`
      ).toBe(true);
    });
  }
});

const uiExports = [
  ...new Set([...uiNames(ui), ...uiNames(uiTable), ...uiNames(uiTableVirtual)]),
].sort();

describe('public UI exports are documented', () => {
  for (const name of uiExports) {
    if (UI_INTENTIONALLY_UNDOCUMENTED.has(name)) continue;
    it(`documents ${name}`, () => {
      expect(
        isDocumented(name, readComponentPage),
        `${name} not documented on its owning components/ page ` +
          `(${owningPageFile(name)})`
      ).toBe(true);
    });
  }
});

// Regression (#222 item 19): the UI gate must catch a DELETED owning page. The
// previous whole-corpus match passed green when a single-symbol page was deleted
// but the symbol was still name-dropped on a sibling page. These lock the
// owning-page scoping via an injected `readPage` (no real filesystem mutation).
describe('UI docs gate catches a deleted owning page', () => {
  it('a standalone hook reads undocumented when its own page is deleted', () => {
    const deleted = 'use-controllable-state.mdx';
    const readWithout = (file: string) =>
      file === deleted ? undefined : readComponentPage(file);
    // Present -> documented (guards against a vacuous always-false).
    expect(isDocumented('useControllableState', readComponentPage)).toBe(true);
    // Deleted -> undocumented, even though the symbol is still cited elsewhere.
    expect(isDocumented('useControllableState', readWithout)).toBe(false);
  });

  // Pins the part path specifically: a part's page is its component's, which
  // the hook case above does not exercise.
  it('a namespace part reads undocumented when its root page is deleted', () => {
    const readWithout = (file: string) =>
      file === 'dialog.mdx' ? undefined : readComponentPage(file);
    expect(isDocumented('Dialog.Close', readComponentPage)).toBe(true);
    expect(isDocumented('Dialog.Close', readWithout)).toBe(false);
  });

  it('a submenu part reads undocumented when the menu page is deleted', () => {
    const readWithout = (file: string) =>
      file === 'menu.mdx' ? undefined : readComponentPage(file);
    expect(isDocumented('Menu.SubmenuRoot', readComponentPage)).toBe(true);
    expect(isDocumented('Menu.SubmenuRoot', readWithout)).toBe(false);
  });
});

// The gate's core job: a symbol DROPPED from an existing owning page (page
// present, symbol absent) must read undocumented. The deleted-page cases above
// all return early on the missing page, so these lock the "page exists but does
// not cite the symbol" branch.
describe('UI docs gate catches a symbol dropped from a present owning page', () => {
  it('a standalone hook whose own page no longer cites it reads undocumented', () => {
    const stubbed = (file: string) =>
      file === 'use-controllable-state.mdx'
        ? '# Some Page\n\nunrelated prose, no symbol here.'
        : readComponentPage(file);
    expect(isDocumented('useControllableState', stubbed)).toBe(false);
  });

  it('a namespace part absent from its component page reads undocumented', () => {
    const stubbed = (file: string) =>
      file === 'dialog.mdx'
        ? '# Dialog\n\nDialogClose is not how an app writes it.'
        : readComponentPage(file);
    expect(isDocumented('Dialog.Close', stubbed)).toBe(false);
  });
});

// Regression for the hole this arm had until F5: a whole-page prose match let a
// symbol whose name is ordinary English pass on a sentence that never cites it.
// `<Show>`'s only corpus hit was the word "Show" starting an unrelated sentence
// in loading-states.mdx, and the signals re-exports (`signal`, `computed`,
// `effect`, `batch`, `untracked`) are the same shape at scale.
//
// The switch to code spans changed no result, so nothing failing proves it
// works. These drive the matcher over injected page text instead, which is the
// same technique the UI arm's deleted-page tests use.
describe('the runtime arm counts code, not prose', () => {
  const cite = (page: string, name: string) =>
    isCitedInCode(name, codeSpansOf(page));

  it('does not count a bare prose mention', () => {
    expect(cite('Show the user a spinner while it loads.', 'Show')).toBe(false);
    expect(cite('The loader will signal that it is done.', 'signal')).toBe(
      false
    );
  });

  it('counts a fenced block', () => {
    expect(
      cite(
        'Text.\n\n```tsx\nimport { Show } from "hono-preact";\n```\n',
        'Show'
      )
    ).toBe(true);
  });

  it('counts an inline span', () => {
    expect(cite('Use `signal()` for local state.', 'signal')).toBe(true);
  });

  it('counts a table row whose cell is not backticked', () => {
    // Deliberately WITHOUT backticks: a backticked cell is already caught by
    // the inline-span matcher, so `| `batch` |` would pass even with table-row
    // handling removed and would test nothing. This is the case only the
    // table-row span covers.
    expect(cite('| batch | Groups writes into one update |', 'batch')).toBe(
      true
    );
  });

  it('does not let a prose mention on one page cover a code-free symbol', () => {
    // Both forms present but for DIFFERENT symbols: the prose one stays
    // uncited, which is the discrimination the whole-corpus match lacked.
    const page = 'We untracked the change.\n\n```ts\nbatch(() => {});\n```\n';
    expect(cite(page, 'batch')).toBe(true);
    expect(cite(page, 'untracked')).toBe(false);
  });
});
