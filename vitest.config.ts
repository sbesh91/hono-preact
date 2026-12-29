import { defineConfig, configDefaults } from 'vitest/config';
import { readFileSync } from 'fs';
import path from 'path';

// Mirror the Vite build's `define` (apps/site/vite.config.ts) so components
// that read the injected framework version render under vitest instead of
// throwing on an undefined global.
const frameworkVersion = JSON.parse(
  readFileSync(
    path.resolve(__dirname, 'packages/hono-preact/package.json'),
    'utf8'
  )
).version as string;

export default defineConfig({
  define: {
    __HONO_PREACT_VERSION__: JSON.stringify(frameworkVersion),
  },
  resolve: {
    // This map is hand-maintained and intentionally diverges from apps/site's
    // alias list (which `workspaceAliases` generates from each package's
    // `exports` map). It is NOT generated here, on purpose:
    //  (a) `hono-preact/adapter-cloudflare` and `hono-preact/adapter-node`
    //      resolve to `packages/vite/src/*`, where the adapters actually live,
    //      so the vite-package tests exercise the real adapter source. The
    //      generated map would instead point at `packages/hono-preact/src/*`
    //      (the published re-export target), which is not what these tests want.
    //  (b) It carries test-only aliases that are not package exports at all
    //      (e.g. `@hono-preact/iso/is-browser.js`), so an exports-driven
    //      generator could not produce them.
    //  (c) Sharing the `workspaceAliases` generator across both configs (and
    //      teaching it these overrides) is a separate refactor, out of scope here.
    alias: {
      '@hono-preact/iso/internal/runtime': path.resolve(
        __dirname,
        'packages/iso/src/internal-runtime.ts'
      ),
      // Must precede the '@hono-preact/iso/internal' entry below: Vite matches
      // these prefixes in order, so the shorter one would swallow this subpath.
      // This is the build-time-only constants module the Vite plugin imports
      // (see packages/vite/src/__tests__/no-runtime-import.test.ts).
      '@hono-preact/iso/internal/contract': path.resolve(
        __dirname,
        'packages/iso/src/internal/contract.ts'
      ),
      '@hono-preact/iso/internal/router': path.resolve(
        __dirname,
        'packages/iso/src/internal/router.ts'
      ),
      '@hono-preact/iso/internal': path.resolve(
        __dirname,
        'packages/iso/src/internal.ts'
      ),
      '@hono-preact/iso/is-browser.js': path.resolve(
        __dirname,
        'packages/iso/src/is-browser.tsx'
      ),
      '@hono-preact/iso/page': path.resolve(
        __dirname,
        'packages/iso/src/page-only.ts'
      ),
      '@hono-preact/iso': path.resolve(__dirname, 'packages/iso/src/index.ts'),
      '@hono-preact/server/internal/runtime': path.resolve(
        __dirname,
        'packages/server/src/internal-runtime.ts'
      ),
      '@hono-preact/server': path.resolve(
        __dirname,
        'packages/server/src/index.ts'
      ),
      '@hono-preact/vite': path.resolve(
        __dirname,
        'packages/vite/src/index.ts'
      ),
      'hono-preact/server/internal/runtime': path.resolve(
        __dirname,
        'packages/hono-preact/src/server-internal-runtime.ts'
      ),
      'hono-preact/server': path.resolve(
        __dirname,
        'packages/hono-preact/src/server.ts'
      ),
      'hono-preact/vite': path.resolve(
        __dirname,
        'packages/hono-preact/src/vite.ts'
      ),
      'hono-preact/internal/runtime': path.resolve(
        __dirname,
        'packages/hono-preact/src/internal-runtime.ts'
      ),
      'hono-preact/internal': path.resolve(
        __dirname,
        'packages/hono-preact/src/internal.ts'
      ),
      'hono-preact/adapter-cloudflare': path.resolve(
        __dirname,
        'packages/vite/src/adapter-cloudflare.ts'
      ),
      'hono-preact/adapter-node': path.resolve(
        __dirname,
        'packages/vite/src/adapter-node.ts'
      ),
      'hono-preact/page': path.resolve(
        __dirname,
        'packages/hono-preact/src/page.ts'
      ),
      'hono-preact': path.resolve(
        __dirname,
        'packages/hono-preact/src/index.ts'
      ),
      // Before `hono-preact-ui/table`, which would otherwise match it as a
      // prefix.
      'hono-preact-ui/table/virtual': path.resolve(
        __dirname,
        'packages/ui/src/table/use-virtual-rows.ts'
      ),
      'hono-preact-ui/table': path.resolve(
        __dirname,
        'packages/ui/src/table/index.ts'
      ),
      'hono-preact-ui': path.resolve(__dirname, 'packages/ui/src/index.ts'),
      '@': path.resolve(__dirname, 'apps/site/src'),
    },
  },
  test: {
    // `--expose-gc` has to be set on the WORKER, not the parent: vitest runs
    // suites in worker threads, and a flag on the `vitest` process itself never
    // reaches them (a `node --expose-gc vitest.mjs` looks like it works and
    // leaves `globalThis.gc` undefined where the tests actually run).
    //
    // One suite needs it: `roster-signal`'s retention bound is enforced by weak
    // references, so the only way to assert that a departed member's cell is
    // actually released is to make collection happen. Without the flag that
    // test skips, which reads as a gap rather than as coverage.
    // (Vitest 4 flattened the old `poolOptions.<pool>.execArgv` to this.)
    execArgv: ['--expose-gc'],
    include: [
      'packages/iso/src/**/__tests__/**/*.test.{ts,tsx}',
      'packages/ui/src/**/__tests__/**/*.test.{ts,tsx}',
      'packages/server/src/**/__tests__/**/*.test.{ts,tsx}',
      'packages/vite/src/**/__tests__/**/*.test.ts',
      'packages/hono-preact/__tests__/**/*.test.{ts,tsx}',
      'packages/create-hono-preact/__tests__/**/*.test.{ts,tsx}',
      'apps/site/src/**/__tests__/**/*.test.{ts,tsx}',
      'apps/site/scripts/__tests__/**/*.test.{ts,tsx}',
      'scripts/__tests__/**/*.test.mjs',
      // The smoke suite's module-graph checker. The checker is unit-testable
      // (it is a parser plus a fetch loop) and must be, since the suite that
      // uses it is opt-in; only the walk itself needs real servers.
      'smoke/__tests__/**/*.test.ts',
    ],
    // Type-level tests (`*.test-d.ts`) assert on conditional/template-literal
    // types via `expectTypeOf`/`@ts-expect-error`. They run ONLY under
    // `pnpm test:types` (`vitest --typecheck.only`), never on the hot `pnpm
    // test` path, and tsc enforces the assertions so a type regression fails
    // the build. They live beside runtime tests under `__tests__/` (which the
    // package `tsconfig`s exclude from emit), so nothing leaks into `dist/`.
    typecheck: {
      include: ['packages/**/src/**/__tests__/**/*.test-d.{ts,tsx}'],
      tsconfig: './tsconfig.typecheck.json',
    },
    // websocket-dev.test.ts and cf-room.test.ts boot real Vite dev servers (and
    // workerd); they are CPU-heavy and starve the parallel pool. They run
    // separately via `pnpm test:integration` (vitest.integration.config.ts).
    exclude: [
      ...configDefaults.exclude,
      'packages/vite/src/__tests__/websocket-dev.test.ts',
      'packages/vite/src/__tests__/cf-room.test.ts',
      'packages/vite/src/__tests__/cf-socket.test.ts',
      'packages/create-hono-preact/__tests__/scaffold-integration.test.ts',
    ],
    setupFiles: ['./vitest.setup.ts'],
    environment: 'node',
    // Stop happy-dom from trying to fetch and execute every <script src=...>
    // and <link rel=stylesheet href=...> it sees in SSR'd output. Those
    // loads fail (the virtual module ids don't exist outside Vite, and the
    // stylesheet URLs don't resolve in the test runner), raising
    // DOMExceptions that surface as unhandled rejections and clutter the
    // output. We don't exercise actual script/CSS loading in unit tests;
    // disabling both removes the spurious failure mode.
    environmentOptions: {
      happyDOM: {
        settings: {
          disableJavaScriptFileLoading: true,
          disableCSSFileLoading: true,
        },
      },
    },
    // Even with the script/CSS loaders disabled, happy-dom still throws
    // DOMException to signal the disabled-load path. Those throws settle as
    // unhandled rejections and Vitest's reporter prints them on top of the
    // test summary. Suppress them by name so a wall of identical happy-dom
    // stack traces stops drowning out real signal. Test failures still
    // surface via assertions; only the orphan rejections are silenced.
    dangerouslyIgnoreUnhandledErrors: true,
    // Suppress happy-dom's noisy DOMException stacks (virtual-module script
    // loads + aborted stylesheet fetches) so a real uncaught rejection
    // isn't lost in the wall. Return false to swallow; true to keep.
    onConsoleLog(log) {
      if (
        log.includes('JavaScript file loading is disabled') ||
        log.includes('Failed to execute "fetch()" on "Window"') ||
        log.includes('NetworkError when attempting to fetch resource')
      ) {
        return false;
      }
      return true;
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary'],
      include: [
        'packages/iso/src/**/*.{ts,tsx}',
        'packages/server/src/**/*.{ts,tsx}',
        'packages/vite/src/**/*.ts',
        'packages/ui/src/**/*.{ts,tsx}',
      ],
      exclude: [
        'packages/*/src/**/__tests__/**',
        'packages/iso/src/index.ts',
        'packages/server/src/index.ts',
        'packages/server/src/context.ts',
        'packages/hono-preact/**',
        'packages/ui/src/index.ts',
        'packages/ui/src/dialog/index.ts',
        'packages/ui/src/popover/index.ts',
        'packages/ui/src/tooltip/index.ts',
        'packages/ui/src/combobox/index.ts',
      ],
    },
  },
});
