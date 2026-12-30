import preact from '@preact/preset-vite';
import { version as viteVersion, type Plugin } from 'vite';
import { CLIENT_ENTRY_FILE } from '@hono-preact/iso/internal/contract';
import { clientShimPlugin } from './client-shim.js';
import {
  clientEntryPlugin,
  VIRTUAL_CLIENT_ENTRY_ID,
  writeClientScanEntry,
} from './client-entry.js';
import { preloadManifestPlugin } from './preload-manifest.js';
import { serverLoaderValidationPlugin } from './server-loader-validation.js';
import { moduleKeyPlugin } from './module-key-plugin.js';
import { routeServerAutodiscoveryPlugin } from './route-server-autodiscovery.js';
import { serverOnlyPlugin } from './server-only.js';
import { guardStripPlugin } from './guard-strip.js';
import {
  generatedCoreAppAbsPath,
  generatedEntryWrapperAbsPath,
  serverEntryPlugin,
} from './server-entry.js';
import { createRootRef } from './root.js';
import { requireSourceFile } from './source-files.js';
import type { HonoPreactAdapter, HonoPreactAdapterContext } from './adapter.js';
import { BASELINE_TARGETS } from './css-targets.js';
import { emitClientAsset, type ClientAssets } from './client-assets.js';
import { initialChunkOutput } from './initial-chunk.js';

export interface HonoPreactCssOptions {
  /**
   * Project-relative (or absolute) path to the app's global stylesheet. When
   * set, the framework owns its delivery: it is bundled through the client
   * build and injected into the SSR head (dev and prod), so the app must NOT
   * also link it manually. Enables the build-time auto-split by default.
   */
  global?: string;
  /**
   * Split the global stylesheet per route chunk at build time.
   * Only meaningful when `global` is set.
   * @default true
   */
  autoSplit?: boolean;
}

export interface HonoPreactOptions {
  /** Deployment target. Required. See hono-preact/adapter-cloudflare. */
  adapter: HonoPreactAdapter;

  /** Framework-owned global stylesheet delivery. */
  css?: HonoPreactCssOptions;

  /**
   * Generated files emitted into the client build and served from the same
   * thunk in dev, so the two halves cannot drift. Keyed by output file name
   * relative to the client out dir, so `'llms.txt'` serves at `/llms.txt`.
   *
   * The thunk runs once during the build and per request in dev, which is what
   * makes a dev edit appear without restarting the server.
   */
  assets?: ClientAssets;
}

// A route sheet smaller than this stays in the global sheet: it would not earn
// its own request.
const MIN_ROUTE_SHEET_BYTES = 1024;

// Exhaustive by type, so a new option cannot be added without listing it here.
const OPTIONS: Record<keyof HonoPreactOptions, true> = {
  adapter: true,
  css: true,
  assets: true,
};
const CSS_OPTIONS: Record<keyof HonoPreactCssOptions, true> = {
  global: true,
  autoSplit: true,
};

/**
 * Vite configs are not typechecked when they run, so an option the plugin does
 * not have would otherwise do nothing without a word.
 */
function rejectUnknownOptions(
  given: object,
  known: Record<string, true>,
  prefix: string,
  hint: string
): void {
  const unknown = Object.keys(given).filter(
    (key) => !Object.hasOwn(known, key)
  );
  if (unknown.length === 0) return;
  throw new Error(
    `[hono-preact] honoPreact() has no ${unknown.map((key) => `\`${prefix}${key}\``).join(', ')} option. ` +
      `It accepts ${Object.keys(known)
        .map((key) => `\`${prefix}${key}\``)
        .join(', ')}.${hint}`
  );
}

export function honoPreact(options: HonoPreactOptions): Plugin[] {
  // `?? {}` is deliberate: TypeScript types `options` as required, but a
  // zero-arg `honoPreact()` call still reaches here at runtime. Without the
  // fallback, destructuring `undefined` throws a cryptic TypeError; with it,
  // the friendly `adapter`-required guard below fires instead.
  const { adapter, css, assets } = options ?? {};

  rejectUnknownOptions(
    options ?? {},
    OPTIONS,
    '',
    ' App files are found by name in `src/`, under the Vite `root`.'
  );
  rejectUnknownOptions(css ?? {}, CSS_OPTIONS, 'css.', '');

  if (!adapter) {
    throw new Error(
      '[hono-preact] honoPreact() requires an `adapter` option. ' +
        "Import one, e.g. `import { cloudflareAdapter } from 'hono-preact/adapter-cloudflare'`, " +
        'and pass `honoPreact({ adapter: cloudflareAdapter() })`.'
    );
  }

  const cssGlobal = css?.global;

  const rootRef = createRootRef();

  // Getters, not values: `honoPreact()` runs before any Vite hook, so the root
  // is not yet knowable. Adapters read these fields from their own plugin
  // hooks, by which time `hono-preact:server-entry`'s `config` has resolved it.
  const ctx: HonoPreactAdapterContext = {
    get root() {
      return rootRef.get();
    },
    get coreAppModuleId() {
      return generatedCoreAppAbsPath(rootRef.get());
    },
    get entryWrapperId() {
      return generatedEntryWrapperAbsPath(rootRef.get());
    },
    // Not a getter: the declared names come straight off the options object,
    // so they are known synchronously here and need no lazy resolution.
    assetNames: Object.keys(assets ?? {}),
  };

  // Shared config plus the `client` build environment's input. The worker
  // environment is configured by the adapter's plugins; the `client`
  // environment's entry is framework-owned (every adapter needs the same
  // browser bundle) so it lives here. Without it, the client environment has
  // no input and `vite build` emits no client JavaScript. The
  // `static/client.js` entry name is the URL the SSR layer references and
  // must stay stable.
  const configPlugin: Plugin = {
    name: 'hono-preact:config',
    config(userConfig) {
      rootRef.set(userConfig);
      return {
        resolve: {
          dedupe: [
            'preact',
            'preact/hooks',
            // @preact/signals patches preact.options and Signal.prototype at
            // import and MUST be a singleton; a second copy fails SILENTLY
            // (a computed in one copy never subscribes to a signal from the
            // other). Both entries are needed: the adapter depends on core as
            // a plain nested dep, so deduping the adapter alone still permits
            // two cores.
            '@preact/signals',
            '@preact/signals-core',
          ],
        },
        build: {
          target: 'esnext' as const,
          assetsDir: 'static',
          // Framework-owned CSS minification: the same Lightning CSS engine the
          // auto-splitter uses, so one parser/serializer owns all CSS semantics.
          // Only when the user has not chosen a minifier themselves.
          ...(userConfig.build?.cssMinify === undefined
            ? { cssMinify: 'lightningcss' as const }
            : {}),
        },
        // Baseline-derived lowering targets, unless the user configured their
        // own lightningcss options (theirs win wholesale to avoid partial merges).
        ...(userConfig.css?.lightningcss === undefined
          ? { css: { lightningcss: { targets: BASELINE_TARGETS } } }
          : {}),
        environments: {
          client: {
            build: {
              rollupOptions: {
                input: [VIRTUAL_CLIENT_ENTRY_ID],
                output: {
                  entryFileNames: CLIENT_ENTRY_FILE,
                  chunkFileNames: 'static/[name]-[hash].js',
                  assetFileNames: 'static/[name]-[hash].[ext]',
                  ...initialChunkOutput(userConfig, viteVersion),
                },
              },
            },
          },
        },
      };
    },
    // Seed every non-client environment's dep optimizer with the routes
    // manifest as a scan entry, so esbuild crawls the full route graph at
    // startup and pre-bundles every dep the routes reach (framework and app
    // alike). Without this, deps behind the route views' dynamic imports and
    // the docs content-glob are discovered at request time; the resulting
    // re-optimize + program-reload races the async prerender and swaps the
    // Preact module instance mid-render (the `__H` crash). `configEnvironment`
    // is called once per environment with its name, so `name !== 'client'`
    // covers the Node `ssr` env and the Cloudflare worker env alike, with no
    // per-adapter code and without knowing the adapter's env name.
    // `preact/devtools` needs `include` rather than the scan above, because the
    // scan cannot reach it: `@preact/preset-vite` INJECTS `import
    // "preact/devtools"` in a transform, so it exists in no source file for
    // esbuild's scanner to crawl. It is therefore discovered when the module is
    // first loaded, which is mid-startup, triggering exactly the re-optimize
    // this seeding exists to prevent -- and this one lands after the SSR graph
    // is partly loaded, so the reload leaves two `?v=` instances of every dep
    // live at once. Two `@preact/signals` instances each chain their own
    // `options.__r` hook onto the shared Preact `options`, and both then call
    // `.S()` on the single per-component effect stored at `__$u`: the second
    // sees it already RUNNING and throws `Cycle detected` on EVERY route.
    configEnvironment(name: string) {
      const root = rootRef.get();
      const routes = requireSourceFile(root, 'routes');
      // `tsconfig.json` names Preact for `.tsx` only. Without this the scan
      // compiles a `.jsx` page for React, fails to resolve it, and pre-bundles
      // nothing, which brings back the mid-request re-optimize above.
      const rolldownOptions = {
        transform: {
          jsx: { runtime: 'automatic' as const, importSource: 'preact' },
        },
      };
      // The client gets the same routes seed plus a scan-only module for the
      // imports that live in virtual modules and transforms; see
      // `writeClientScanEntry`. Forward slashes: optimizeDeps.entries are globs.
      if (name === 'client') {
        return {
          optimizeDeps: {
            entries: [routes, writeClientScanEntry(root).split('\\').join('/')],
            rolldownOptions,
          },
        };
      }
      return {
        optimizeDeps: {
          entries: [routes],
          include: ['preact/devtools'],
          rolldownOptions,
        },
      };
    },
  };

  return [
    configPlugin,
    clientShimPlugin(),
    clientEntryPlugin({ cssGlobal }),
    preloadManifestPlugin({
      css: cssGlobal
        ? { autoSplit: css?.autoSplit ?? true, minSize: MIN_ROUTE_SHEET_BYTES }
        : undefined,
    }),
    serverEntryPlugin({
      adapter,
      rootRef,
      cssGlobal,
      assetNames: ctx.assetNames,
    }),
    serverLoaderValidationPlugin(),
    moduleKeyPlugin(),
    routeServerAutodiscoveryPlugin(),
    serverOnlyPlugin(),
    guardStripPlugin(),
    ...(assets ? [emitClientAsset(assets)] : []),
    ...adapter.vitePlugins(ctx),
    ...preact({ reactAliasesEnabled: false }),
  ];
}
