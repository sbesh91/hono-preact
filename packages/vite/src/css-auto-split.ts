// Build-time CSS auto-split (issue #249 Layer 3): tree-shake the app's global
// stylesheet into per-chunk sheets by class-name usage evidence. See
// docs/superpowers/specs/2026-07-09-css-auto-split-design.md.
//
// Safety invariant: a rule that cannot be PROVEN exclusive to one scopable
// chunk stays in the residual global sheet. Splitting is an optimization,
// never a correctness risk; nothing is ever dropped ("unused" CSS is not
// purged, it stays global).
//
// Emitted-sheet byte size is not a strict tally of applied rules: Lightning
// CSS's minifier keeps an emptied @media/@layer wrapper as `{}` rather than
// pruning it once every rule inside is scoped away (see emitSubset below).
// That is a bytes-only quirk, not a correctness gap.

import type { Targets, transform as TransformFn } from 'lightningcss';
import { entryClosure } from './route-preload.js';
import type {
  RouteBundleChunkLike,
  RouteModuleChain,
} from './route-preload.js';

// lightningcss ships a native binding per platform; importing it eagerly would
// load that binding for every app that pulls in this module, even the (much
// more common) ones that never configure `css.global`. Loaded lazily on first
// use and cached module-wide, so a build with no global stylesheet never pays
// for it, and a build that splits many sheets only pays once.
let cachedTransform: typeof TransformFn | undefined;

async function loadTransform(): Promise<typeof TransformFn> {
  if (!cachedTransform) {
    ({ transform: cachedTransform } = await import('lightningcss'));
  }
  return cachedTransform;
}

/** One JS chunk's usage evidence for class scanning. */
export interface CssChunkEvidence {
  fileName: string;
  code: string;
  /**
   * Whether the chunk may OWN scoped CSS: it appears in some route chain and
   * is not part of the entry closure. Non-scopable chunks still count as
   * evidence (a class they contain is not exclusive elsewhere), but CSS scoped
   * to them would never be delivered (synthesized sheets ride the route-chain
   * maps only), so their rules stay global.
   */
  scopable: boolean;
}

// The structural subset of Lightning CSS's selector AST this module reads.
// Components are e.g. {type:'class', name} or {type:'pseudo-class', kind,
// selectors} for functional pseudo-classes (:is/:not/:where/:has). Most of
// those carry `selectors` as a list of alternatives (one Selector per
// argument, comma-separated); `:host(<selector>)` is the one exception,
// carrying a single flat Selector (or null) instead of a list, so the field
// here is typed to admit either shape.
interface SelectorComponentLike {
  type: string;
  name?: string;
  selectors?: SelectorComponentLike[][] | SelectorComponentLike[] | null;
}
export type SelectorListLike = SelectorComponentLike[][];

// `:host(<selector>)` is the one functional pseudo-class whose `selectors`
// is a single flat Selector rather than a list of alternatives. Distinguish
// the two shapes by inspecting the first element: a list of alternatives
// nests one level deeper (its first element is itself an array).
function isSelectorList(
  value: SelectorComponentLike[][] | SelectorComponentLike[]
): value is SelectorComponentLike[][] {
  return value.length === 0 || Array.isArray(value[0]);
}

function asNestedSelectorLists(
  value: SelectorComponentLike[][] | SelectorComponentLike[]
): SelectorComponentLike[][] {
  return isSelectorList(value) ? value : [value];
}

/**
 * Walk one selector list. `anchored` is true when EVERY selector in the list
 * has at least one class outside functional pseudo-class arguments (an element
 * matching it must carry that class); `classes` is every class name mentioned
 * anywhere, including inside :is()/:not()/etc (all must pass the exclusivity
 * check, the conservative direction).
 */
export function analyzeSelectorList(selectors: SelectorListLike): {
  anchored: boolean;
  classes: string[];
} {
  const classes = new Set<string>();
  let anchored = true;
  for (const selector of selectors) {
    let anchor = false;
    for (const component of selector) {
      if (component.type === 'class' && component.name != null) {
        anchor = true;
        classes.add(component.name);
      } else if (component.selectors) {
        for (const nested of asNestedSelectorLists(component.selectors)) {
          collectNestedClasses(nested, classes);
        }
      }
    }
    if (!anchor) anchored = false;
  }
  return { anchored, classes: [...classes] };
}

function collectNestedClasses(
  selector: SelectorComponentLike[],
  out: Set<string>
): void {
  for (const component of selector) {
    if (component.type === 'class' && component.name != null) {
      out.add(component.name);
    } else if (component.selectors) {
      for (const nested of asNestedSelectorLists(component.selectors)) {
        collectNestedClasses(nested, out);
      }
    }
  }
}

/** Decide which chunk (if any) exclusively owns every class of a rule. */
function decideOwner(
  selectors: SelectorListLike,
  chunks: readonly CssChunkEvidence[]
): string | null {
  const { anchored, classes } = analyzeSelectorList(selectors);
  if (!anchored || classes.length === 0) return null;
  let owner: CssChunkEvidence | undefined;
  for (const cls of classes) {
    // Plain substring scan: catches JSX literals, clsx args, and classes inside
    // embedded HTML strings. False positives only WIDEN apparent usage, which
    // demotes toward global (the safe direction).
    const containing = chunks.filter((c) => c.code.includes(cls));
    if (containing.length !== 1) return null;
    const found = containing[0];
    if (!found.scopable) return null;
    if (owner && owner !== found) return null;
    owner = found;
  }
  return owner ? owner.fileName : null;
}

// At-rule types that can WRAP top-level-indexed style rules. These survive in
// every emission (their style children are filtered normally). Every other
// non-style rule type (@keyframes, @font-face, @property, @counter-style,
// @page, @import, unknown/custom at-rules, ...) is a leaf that cannot own
// scoped styles, so it lands ONLY in the residual: per-chunk emissions drop it
// to avoid shipping a duplicate copy per sheet.
//
// Shared with attributeRules below: both passes must agree on which rule
// types nest a top-level index (atDepth > 0), or a rule type this set treats
// as a container in emitSubset but attributeRules didn't track as one would
// get mis-scoped `layer-statement`/`layer-block` handling (e.g. a top-level
// `@layer` name declared INSIDE a `@container`/`@scope`/`@starting-style`
// block would be wrongly treated as top-level and hoisted into the residual's
// layer-order prefix).
const CONTAINER_RULE_TYPES: ReadonlySet<string> = new Set([
  'media',
  'supports',
  'layer-block',
  'container',
  'scope',
  'starting-style',
  'moz-document',
]);

/**
 * Attribution pass: one Lightning CSS traversal assigning each TOP-LEVEL style
 * rule an owner (`null` = residual global). Nested style rules (CSS nesting)
 * follow their parent, so they get no index of their own. Also collects the
 * top-level cascade-layer order (statements and blocks, first-seen), which the
 * residual re-declares so scoping a whole @layer block cannot reorder layers.
 */
export async function attributeRules(
  cssCode: string,
  chunks: readonly CssChunkEvidence[],
  targets: Targets | undefined
): Promise<{ owners: Array<string | null>; layerNames: string[] }> {
  const transform = await loadTransform();
  const owners: Array<string | null> = [];
  const layerNames: string[] = [];
  const seenLayers = new Set<string>();
  const pushLayer = (name: string): void => {
    if (seenLayers.has(name)) return;
    seenLayers.add(name);
    layerNames.push(name);
  };
  let styleDepth = 0;
  let atDepth = 0;
  const enterContainer = (): undefined => {
    atDepth++;
    return undefined;
  };
  transform({
    filename: 'global.css',
    code: Buffer.from(cssCode),
    minify: false,
    targets,
    visitor: {
      Rule: {
        // Every entry callback here only reads the rule to record attribution
        // data; none of them modify it. Returning the rule object unmodified
        // (rather than `undefined`, meaning "no change") forces Lightning CSS
        // to re-serialize it from the JS-visible AST, which corrupts certain
        // value shapes on the way back out (verified with an isolated probe and
        // bisected in the regression test below: a declaration value containing
        // a `var()` reference, an "unparsed" value in Lightning CSS terms, is
        // the load-bearing trigger; it throws "failed to deserialize; expected
        // an object-like struct named Specifier, found ()"). Same failure
        // class RuleExit below already avoids for FontFormat; applied here too.
        // See the "splits realistic theme CSS without corrupting serialization"
        // regression test in __tests__/css-auto-split.test.ts.
        style(rule) {
          if (styleDepth === 0) {
            owners.push(decideOwner(rule.value.selectors, chunks));
          }
          styleDepth++;
          return undefined;
        },
        media: enterContainer,
        supports: enterContainer,
        container: enterContainer,
        scope: enterContainer,
        'starting-style': enterContainer,
        'moz-document': enterContainer,
        'layer-block'(rule) {
          if (atDepth === 0 && rule.value.name)
            pushLayer(rule.value.name.join('.'));
          atDepth++;
          return undefined;
        },
        'layer-statement'(rule) {
          if (atDepth === 0) {
            for (const name of rule.value.names) pushLayer(name.join('.'));
          }
          return undefined;
        },
      },
      // Flat form (not the per-type mapped form used for `Rule` above): a
      // mapped `RuleExit: { style(...), media(...), ... }` never invokes its
      // callbacks against the installed lightningcss (verified against
      // 1.32.0 with an isolated probe), so exits would never fire and the
      // depth counters would only ever grow. The flat single-function form
      // does fire for every rule type, entry and exit alike, so it is used
      // here and switches on `rule.type` instead.
      //
      // Return `undefined` (a no-op), never the unmodified `rule`: this pass
      // only tracks depth counters here and never needs to replace a rule at
      // exit, and returning an unmodified rule for some at-rule shapes (e.g.
      // @font-face's `src` list) corrupts serialization (verified with an
      // isolated probe: Lightning CSS throws "failed to deserialize;
      // expected an object-like struct named FontFormat, found ()").
      RuleExit(rule) {
        if (rule.type === 'style') {
          styleDepth--;
        } else if (CONTAINER_RULE_TYPES.has(rule.type)) {
          atDepth--;
        }
        return undefined;
      },
    },
  });
  return { owners, layerNames };
}

export interface CssSplitOptions {
  /** Minimum emitted-sheet byte size; smaller scoped sets stay global. */
  minSize: number;
  targets?: Targets;
}

export interface CssSplitResult {
  /** Residual global CSS (minified; layer order re-declared at its head). */
  residual: string;
  /** Owning chunk fileName -> that chunk's scoped CSS (minified). */
  perChunk: Map<string, string>;
}

interface EmitResult {
  code: string;
  /** UTF-8 byte length of `code` (minSize compares bytes, not code units). */
  bytes: number;
  visited: number;
  kept: number;
}

/**
 * Emission pass: re-serialize the monolith keeping only the top-level style
 * rules `keep` accepts. Style-rule drops happen at RuleExit (enter/exit
 * pairing is guaranteed when enter never replaces), so nested traversal and
 * index order stay identical to the attribution pass. Container at-rule
 * wrappers survive around kept rules; emptied wrappers are pruned by
 * minification EXCEPT for at-rules whose grammar still requires a body
 * (verified with an isolated probe: an emptied @media or @layer block is
 * retained as an empty `{}` wrapper by Lightning CSS's minifier). That is a
 * bytes-only quirk, not a correctness gap, since an empty wrapper applies no
 * rules; callers should not assert emptied wrappers vanish entirely.
 *
 * Non-container leaf at-rules stay residual-only: `scoped` emissions drop them
 * (guarded to styleDepth 0, so rule types that legally nest inside style
 * rules, e.g. nested-declarations, always follow their parent untouched).
 *
 * Layer statements: per-chunk emissions drop them all; the residual drops only
 * TOP-LEVEL ones (its prefix re-declares those names) and keeps nested ones
 * (e.g. `@media{@layer x;}`) in place, since the prefix does not cover them.
 *
 * RuleExit uses the flat form for a second reason beyond the one documented on
 * attributeRules above: returning an unmodified `rule` object from an
 * ancestor's exit, after one of its descendants was already dropped at ITS
 * exit, corrupts serialization (verified with an isolated probe: Lightning
 * CSS throws "missing field `value`") because the returned copy of the
 * ancestor no longer matches its already-mutated internal tree. The fix is to
 * never re-return an unmodified rule from RuleExit: return `[]` to drop, and
 * `undefined` (a no-op, keeping the library's own already-updated tree)
 * otherwise, for every rule type including the kept 'style' case.
 */
async function emitSubset(
  cssCode: string,
  owners: ReadonlyArray<string | null>,
  keep: (owner: string | null) => boolean,
  scoped: boolean,
  targets: Targets | undefined
): Promise<EmitResult> {
  const transform = await loadTransform();
  let styleDepth = 0;
  let atDepth = 0;
  let index = 0;
  let visited = 0;
  let kept = 0;
  const dropStack: boolean[] = [];
  const enterContainer = (): undefined => {
    atDepth++;
    return undefined;
  };
  const result = transform({
    filename: 'global.css',
    code: Buffer.from(cssCode),
    minify: true,
    targets,
    visitor: {
      Rule: {
        // Entry only records the keep/drop decision on `dropStack`; the actual
        // drop happens at RuleExit (returning `[]`). Returning the rule object
        // unmodified here (instead of `undefined`, "no change") forces a JS
        // round trip that corrupts serialization for some value shapes; see
        // the matching comment in attributeRules above for the reproduction.
        style() {
          let drop = false;
          if (styleDepth === 0) {
            visited++;
            const owner = owners[index];
            index++;
            drop = !keep(owner ?? null);
            if (!drop) kept++;
          }
          dropStack.push(drop);
          styleDepth++;
          return undefined;
        },
        media: enterContainer,
        supports: enterContainer,
        'layer-block': enterContainer,
        container: enterContainer,
        scope: enterContainer,
        'starting-style': enterContainer,
        'moz-document': enterContainer,
        'layer-statement'() {
          // Dropping a leaf at enter is safe (nothing nests under it, so no
          // enter/exit pairing to preserve). Nested statements survive in the
          // residual because the prefix only re-declares top-level names.
          if (scoped || atDepth === 0) return [];
          return undefined;
        },
      },
      RuleExit(rule) {
        if (rule.type === 'style') {
          styleDepth--;
          const drop = dropStack.pop();
          if (drop) return [];
          return undefined;
        }
        if (CONTAINER_RULE_TYPES.has(rule.type)) {
          atDepth--;
          return undefined;
        }
        // Leaf at-rule: residual-only. The styleDepth guard keeps rule types
        // that live inside style rules attached to their parent.
        if (scoped && styleDepth === 0) return [];
        return undefined;
      },
    },
  });
  return {
    code: result.code.toString(),
    bytes: result.code.length,
    visited,
    kept,
  };
}

/**
 * A rule was dropped or double-counted during splitting. Unlike every other
 * split failure (which degrades to delivering the sheet unsplit), this one
 * must FAIL THE BUILD: the splitter's own accounting is broken, so no split
 * output can be trusted. `applyCssAutoSplit` rethrows it by type, never by
 * message sniffing.
 */
export class CssSplitConservationError extends Error {}

function assertConservation(
  label: string,
  visited: number,
  total: number
): void {
  if (visited !== total) {
    throw new CssSplitConservationError(
      `[hono-preact] css auto-split conservation check failed for ${label}: ` +
        `visited ${visited} top-level style rules, expected ${total}. ` +
        `No split output was trusted; this is a splitter bug, please report it.`
    );
  }
}

/**
 * Split one global stylesheet into a residual plus per-chunk scoped sheets.
 * Throws on a conservation mismatch (a rule dropped or double-counted would
 * otherwise ship a broken page); callers turn that into a build failure.
 *
 * Cost note: emission is O(owning chunks) full monolith parses, one
 * `emitSubset` pass per owning chunk plus one for the residual, each a fresh
 * Lightning CSS `transform()` over the whole input. Fine at today's chunk
 * counts; if a large app's owning-chunk count ever makes this the build-time
 * bottleneck, the optimization path is a single-pass emission that writes all
 * outputs (residual + every per-chunk sheet) from one traversal instead of
 * one traversal per output.
 */
export async function splitCssByChunkUsage(
  cssCode: string,
  chunks: readonly CssChunkEvidence[],
  opts: CssSplitOptions
): Promise<CssSplitResult> {
  const { owners, layerNames } = await attributeRules(
    cssCode,
    chunks,
    opts.targets
  );
  const total = owners.length;

  const owningChunks = [
    ...new Set(owners.filter((o): o is string => o !== null)),
  ];
  const demoted = new Set<string>();
  const perChunk = new Map<string, string>();
  let scopedKept = 0;
  for (const owner of owningChunks) {
    const out = await emitSubset(
      cssCode,
      owners,
      (o) => o === owner,
      true,
      opts.targets
    );
    assertConservation(owner, out.visited, total);
    if (out.bytes < opts.minSize) {
      demoted.add(owner);
      continue;
    }
    scopedKept += out.kept;
    perChunk.set(owner, out.code);
  }

  const residualOut = await emitSubset(
    cssCode,
    owners,
    (o) => o === null || demoted.has(o),
    false,
    opts.targets
  );
  assertConservation('residual', residualOut.visited, total);
  if (residualOut.kept + scopedKept !== total) {
    throw new CssSplitConservationError(
      `[hono-preact] css auto-split conservation check failed: ` +
        `${residualOut.kept} residual + ${scopedKept} scoped rules != ${total} input rules.`
    );
  }

  // Re-declare the monolith's top-level layer order first, so scoping an
  // entire @layer block into a route sheet cannot reorder cascade layers
  // (layer order is fixed by first declaration; later re-declarations are
  // no-ops, so this is also safe when the residual kept some blocks).
  const layerPrefix =
    layerNames.length > 0 ? `@layer ${layerNames.join(',')};` : '';
  return { residual: layerPrefix + residualOut.code, perChunk };
}

/** Bundle entries as this module reads them: chunks carry code, assets a source. */
export interface SplitBundleEntryLike extends RouteBundleChunkLike {
  code?: string;
  source?: string | Uint8Array;
}

export interface CssAutoSplitBundleOptions {
  autoSplit: boolean;
  minSize: number;
  targets?: Targets;
  emitFile: (asset: { type: 'asset'; name: string; source: string }) => string;
  getFileName: (ref: string) => string;
  warn: (msg: string) => void;
  /**
   * Splitter override for tests (defaults to {@link splitCssByChunkUsage}),
   * so both failure-policy branches (conservation rethrow vs warn-and-degrade)
   * are exercisable without crafting CSS that breaks the real splitter.
   */
  split?: typeof splitCssByChunkUsage;
  /**
   * The app's Layout source, when readable (best-effort; see
   * `preload-manifest.ts`). The Layout renders the document shell and never
   * lands in a client chunk (it is server-only), so without this its classes
   * have ZERO scoping evidence. See the non-scopable evidence entry pushed in
   * `applyCssAutoSplit` for why that is a real safety hole, not just a missed
   * optimization.
   */
  layoutSource?: string;
}

function assetSource(entry: SplitBundleEntryLike): string | undefined {
  if (typeof entry.source === 'string') return entry.source;
  if (entry.source instanceof Uint8Array)
    return new TextDecoder().decode(entry.source);
  return undefined;
}

/**
 * Split every CSS asset the client entry's static closure imports (the
 * framework-owned global stylesheet, plus anything else loaded up front) against the bundle's
 * usage evidence, wiring per-chunk sheets into `viteMetadata.importedCss` so
 * the existing `resolveRouteCssMap` union delivers them per route. Returns the
 * residual sheet URLs for the artifact's `globalCss`.
 *
 * Failure policy per the spec: a conservation mismatch THROWS (the caller
 * fails the build; a dropped rule is a broken page). Any other per-asset
 * failure warns and degrades to delivering that asset unsplit.
 */
export async function applyCssAutoSplit(
  bundle: Record<string, SplitBundleEntryLike>,
  chains: readonly RouteModuleChain[],
  chunksOf: (src: string) => ReadonlySet<string>,
  opts: CssAutoSplitBundleOptions
): Promise<string[]> {
  const eager = entryClosure(bundle);
  const entryCss = new Set<string>();
  for (const file of eager) {
    const importedCss = bundle[file]?.viteMetadata?.importedCss;
    for (const css of importedCss ?? []) entryCss.add(css);
    // Global from here on. Route chunks import eager chunks, so leaving it
    // attached would link the sheet a second time through the route CSS map.
    importedCss?.clear();
  }
  const entryCssFiles = [...entryCss];
  if (entryCssFiles.length === 0) return [];

  if (!opts.autoSplit) return entryCssFiles.map((f) => '/' + f);

  const scopable = new Set<string>();
  for (const chain of chains) {
    for (const src of chain.sources) {
      for (const file of chunksOf(src)) {
        if (!eager.has(file)) scopable.add(file);
      }
    }
  }
  const evidence: CssChunkEvidence[] = [];
  for (const c of Object.values(bundle)) {
    if (c.type === 'asset' || typeof c.code !== 'string') continue;
    evidence.push({
      fileName: c.fileName,
      code: c.code,
      scopable: scopable.has(c.fileName),
    });
  }
  if (opts.layoutSource !== undefined) {
    // Without this, a class the Layout uses for the document shell (nav,
    // footer, wrapper divs, ...) has no evidence of its own: if that class
    // name happens to also appear as a substring in exactly one scopable
    // route chunk (plausible for short/common names, and `decideOwner`'s
    // substring scan cannot tell "used" from "coincidental"), the rule reads
    // as exclusive to that one chunk and gets scoped away into its sheet.
    // Every OTHER route then renders without it: a single coincidental match
    // breaks the shell everywhere except the one route that happened to
    // collide. Feeding the Layout's source as a non-scopable evidence entry
    // means any class it uses now appears in at least one non-scopable
    // chunk too, so `decideOwner` (which requires the class to appear in
    // EXACTLY one, all-scopable chunk) always demotes it back to the
    // residual, regardless of what a route chunk happens to contain. The
    // leading space in the sentinel fileName keeps it out of the real
    // `static/...` chunk namespace so it can never collide with (or be
    // mistaken for) an actual bundle entry.
    evidence.push({
      fileName: ' layout-source',
      code: opts.layoutSource,
      scopable: false,
    });
  }

  const globalCss: string[] = [];
  for (const cssFile of entryCssFiles) {
    const asset = bundle[cssFile];
    const source = asset ? assetSource(asset) : undefined;
    if (source === undefined) {
      opts.warn(
        `css auto-split: entry stylesheet ${cssFile} unreadable; delivering it unsplit`
      );
      globalCss.push('/' + cssFile);
      continue;
    }
    let split: CssSplitResult;
    try {
      split = await (opts.split ?? splitCssByChunkUsage)(source, evidence, {
        minSize: opts.minSize,
        targets: opts.targets,
      });
    } catch (e) {
      // Conservation failures must fail the build (spec); rethrow for the
      // plugin to turn into this.error. Anything else degrades to unsplit.
      if (e instanceof CssSplitConservationError) throw e;
      opts.warn(
        `css auto-split: could not split ${cssFile} (${e instanceof Error ? e.message : String(e)}); delivering it unsplit`
      );
      globalCss.push('/' + cssFile);
      continue;
    }

    for (const [ownerFile, css] of split.perChunk) {
      const base = ownerFile.replace(/^.*\//, '').replace(/\.js$/, '');
      const ref = opts.emitFile({
        type: 'asset',
        name: `${base}.scoped.css`,
        source: css,
      });
      const emittedFile = opts.getFileName(ref);
      const owner = bundle[ownerFile];
      if (!owner) continue;
      // Ordering dependency: `preloadManifestPlugin` calls this from a NORMAL
      // (default-enforce) plugin's `generateBundle`, which Vite/Rollup runs
      // BEFORE its own post-enforced `build-import-analysis` plugin reads
      // `viteMetadata.importedCss` off each chunk to populate that chunk's
      // `__vitePreload` dependency array (the runtime helper client-side route
      // navigation uses to fetch a lazy chunk's CSS alongside its JS). Adding
      // the scoped sheet here, before that read, is what makes it load on
      // SPA navigation too, not just the SSR-rendered first load. Moving this
      // to `writeBundle` (which runs after the bundle is finalized and
      // written) or to a post-enforce plugin would run too late for
      // build-import-analysis to see it, silently breaking CSS delivery on
      // client-side navigation to routes that own a scoped sheet.
      owner.viteMetadata ??= { importedCss: new Set<string>() };
      owner.viteMetadata.importedCss ??= new Set<string>();
      owner.viteMetadata.importedCss.add(emittedFile);
    }

    const residualRef = opts.emitFile({
      type: 'asset',
      name: 'global.css',
      source: split.residual,
    });
    globalCss.push('/' + opts.getFileName(residualRef));
    delete bundle[cssFile];
  }
  return globalCss;
}
