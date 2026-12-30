import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import {
  rolldownVersion,
  rollupVersion,
  version as viteVersion,
  type ConfigEnv,
  type ConfigPluginContext,
  type EnvironmentOptions,
  type Plugin,
  type UserConfig,
} from 'vite';
import { honoPreact } from '../hono-preact.js';
import type { HonoPreactAdapter } from '../adapter.js';
import { writeRequiredFiles } from './fixtures/source-files.js';

function fakeAdapter(): HonoPreactAdapter {
  return {
    name: 'fake',
    vitePlugins: () => [{ name: 'fake-adapter:plugin' }],
    wrapEntry: (c) =>
      `export { default } from ${JSON.stringify(c.coreAppModuleId)};\n`,
  };
}

/**
 * A minimal but real `ConfigPluginContext`. Vite declares `this:
 * ConfigPluginContext` on the `config` and `configEnvironment` hooks, so a
 * bare `plugin.config(...)` call passes the plugin object as `this` -- wrong at
 * runtime and a type error besides. These hooks never touch the context, so the
 * log methods are no-ops; `error` throws so a hook that unexpectedly reaches for
 * it fails loudly instead of returning a bogus value.
 */
function configPluginContext(): ConfigPluginContext {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: (e) => {
      throw typeof e === 'string' ? new Error(e) : e;
    },
    meta: { rollupVersion, rolldownVersion, viteVersion },
  };
}

function findPlugin(plugins: Plugin[], name: string): Plugin {
  const plugin = plugins.find((p) => p.name === name);
  if (!plugin) throw new Error(`plugin not found: ${name}`);
  return plugin;
}

/** Invoke a plugin's `config` hook with a proper context and assert it
 * produced a config object (the hooks under test are synchronous). */
async function callConfig(
  plugin: Plugin,
  userConfig: UserConfig,
  env: ConfigEnv
): Promise<Omit<UserConfig, 'plugins'>> {
  const hook = plugin.config;
  if (typeof hook !== 'function') {
    throw new Error(`${plugin.name} has no config hook`);
  }
  const result = await hook.call(configPluginContext(), userConfig, env);
  if (!result) {
    throw new Error(`${plugin.name} config hook returned no config`);
  }
  return result;
}

/** Invoke a plugin's `configEnvironment` hook with a proper context. Returns
 * whatever the hook returned, including the "no opinion" empty result. */
async function callConfigEnvironment(
  plugin: Plugin,
  name: string,
  env: ConfigEnv
): Promise<EnvironmentOptions | null | void> {
  const hook = plugin.configEnvironment;
  if (typeof hook !== 'function') {
    throw new Error(`${plugin.name} has no configEnvironment hook`);
  }
  return await hook.call(configPluginContext(), name, {}, env);
}

describe('honoPreact adapter requirement', () => {
  it('throws when called without an adapter', () => {
    // @ts-expect-error - exercising the runtime guard
    expect(() => honoPreact({})).toThrow(/adapter/i);
  });

  it('throws when called with no options at all', () => {
    // @ts-expect-error - exercising the runtime guard
    expect(() => honoPreact()).toThrow(/adapter/i);
  });
});

describe('honoPreact unknown options', () => {
  // An ignored option is worst for `appConfig`: an app that still passes it
  // would start without the guards that file declares.
  it.each(['layout', 'routes', 'api', 'appConfig', 'serverDir', 'clientEntry'])(
    'refuses %s',
    (option) => {
      const options = { adapter: fakeAdapter(), [option]: 'app/x.ts' };
      expect(() => honoPreact(options)).toThrow(
        new RegExp(`no \`${option}\` option.*\`adapter\``)
      );
    }
  );

  it('refuses an unknown css option by its full name', () => {
    const css = { global: 'a.css', minSize: 0 };
    expect(() => honoPreact({ adapter: fakeAdapter(), css })).toThrow(
      /no `css\.minSize` option/
    );
  });
});

// css.global's exists+isFile validation now lives in clientEntryPlugin's
// configResolved (resolved against config.root, not process.cwd()); see
// packages/vite/src/__tests__/client-entry.test.ts's "clientEntryPlugin
// css.global validation" describe block. honoPreact() itself no longer
// validates cssGlobal synchronously, since configResolved only runs once
// Vite resolves the config.

describe('honoPreact plugin assembly', () => {
  it('emits the framework plugins in pipeline order, then the adapter plugins, then preact', () => {
    const plugins = honoPreact({ adapter: fakeAdapter() });
    const names = plugins.map((p) => p.name);
    expect(names.slice(0, 10)).toEqual([
      'hono-preact:config',
      'hono-preact:client-shim',
      'hono-preact:client-entry',
      'hono-preact:preload-manifest',
      'hono-preact:server-entry',
      'server-loader-validation',
      'module-key',
      // Runs before server-only so the injected `.server` import is present
      // when server-only rewrites it to a client stub.
      'route-server-autodiscovery',
      'server-only',
      'hono-preact:guard-strip',
    ]);
  });

  it('splices the adapter-contributed plugins into the chain', () => {
    const plugins = honoPreact({ adapter: fakeAdapter() });
    expect(plugins.map((p) => p.name)).toContain('fake-adapter:plugin');
  });

  it('includes the preact preset plugins', () => {
    const plugins = honoPreact({ adapter: fakeAdapter() });
    expect(plugins.map((p) => p.name)).toContain('vite:preact-jsx');
  });
});

describe('honoPreact config plugin', () => {
  it('contributes shared config: preact dedupe, esnext target, static assetsDir', async () => {
    const cfg = findPlugin(
      honoPreact({ adapter: fakeAdapter() }),
      'hono-preact:config'
    );
    const result = await callConfig(
      cfg,
      {},
      { command: 'build', mode: 'production' }
    );
    expect(result.resolve?.dedupe).toContain('preact');
    expect(result.resolve?.dedupe).not.toContain('preact/compat');
    // Signals is always-on, patches `preact.options` and `Signal.prototype` at
    // import, and fails SILENTLY if duplicated (a computed in one copy never
    // subscribes to a signal from the other). Core is listed separately because
    // the adapter depends on it as a plain nested dep, so deduping only the
    // adapter still permits two cores.
    expect(result.resolve?.dedupe).toContain('@preact/signals');
    expect(result.resolve?.dedupe).toContain('@preact/signals-core');
    expect(result.build?.target).toBe('esnext');
    expect(result.build?.assetsDir).toBe('static');
  });

  it('does not branch on mode (no client-only rollupOptions)', async () => {
    const cfg = findPlugin(
      honoPreact({ adapter: fakeAdapter() }),
      'hono-preact:config'
    );
    const a = await callConfig(cfg, {}, { command: 'build', mode: 'client' });
    const b = await callConfig(
      cfg,
      {},
      { command: 'build', mode: 'production' }
    );
    expect(a).toEqual(b);
  });

  it('configures the client build environment input to the client entry', async () => {
    const cfg = findPlugin(
      honoPreact({ adapter: fakeAdapter() }),
      'hono-preact:config'
    );
    const result = await callConfig(
      cfg,
      {},
      { command: 'build', mode: 'production' }
    );
    const ro = result.environments?.client?.build?.rollupOptions;
    expect(ro?.input).toEqual(['virtual:hono-preact/client']);
    // The framework declares a single output config, never an array.
    const output = Array.isArray(ro?.output) ? ro.output[0] : ro?.output;
    expect(output?.entryFileNames).toBe('static/client.js');
    expect(output?.chunkFileNames).toBe('static/[name]-[hash].js');
  });
});

const PREACT_SCAN = {
  transform: { jsx: { runtime: 'automatic', importSource: 'preact' } },
};

describe('honoPreact dep optimizer seeds', () => {
  // A root that is not the cwd, so a seed resolved against the cwd fails here.
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'hp-optimizer-'));
    writeRequiredFiles(root);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  // Vite runs every plugin's `config` before any `configEnvironment`.
  async function configuredIn(root: string): Promise<Plugin> {
    const cfg = findPlugin(
      honoPreact({ adapter: fakeAdapter() }),
      'hono-preact:config'
    );
    await callConfig(cfg, { root }, { command: 'serve', mode: 'development' });
    return cfg;
  }

  it('seeds non-client environments with the routes manifest as an optimizeDeps scan entry', async () => {
    const cfg = await configuredIn(root);
    const expected = resolve(root, 'src/routes.ts');
    const env: ConfigEnv = { command: 'serve', mode: 'development' };

    // The worker/SSR environment (any non-client name) gets the scan entry.
    const ssr = await callConfigEnvironment(cfg, 'ssr', env);
    expect(ssr).toEqual({
      optimizeDeps: {
        entries: [expected],
        include: ['preact/devtools'],
        rolldownOptions: PREACT_SCAN,
      },
    });

    const worker = await callConfigEnvironment(cfg, 'hono_preact', env);
    expect(worker).toEqual({
      optimizeDeps: {
        entries: [expected],
        include: ['preact/devtools'],
        rolldownOptions: PREACT_SCAN,
      },
    });
  });

  // Regression: with a `.jsx` page the scan looked for `react/jsx-dev-runtime`,
  // failed, and was skipped, and the Cloudflare dev server answered 500.
  it('scans every environment with the Preact JSX runtime', async () => {
    const cfg = await configuredIn(root);
    const env: ConfigEnv = { command: 'serve', mode: 'development' };
    for (const name of ['client', 'ssr', 'hono_preact']) {
      const result = await callConfigEnvironment(cfg, name, env);
      expect(result?.optimizeDeps?.rolldownOptions).toEqual(PREACT_SCAN);
    }
  });

  // Regression: dev SSR 500'd with `Cycle detected` on EVERY route.
  // `@preact/preset-vite` INJECTS `import "preact/devtools"` in a transform, so
  // it appears in no source file and the optimizer's esbuild scan (seeded above)
  // cannot reach it. It was therefore discovered when first loaded, mid-startup,
  // which re-optimized and bumped the browser hash after the SSR graph was
  // partly loaded -- leaving two `?v=` instances of every dep live at once. The
  // two `@preact/signals` instances each chained an `options.__r` hook onto the
  // shared Preact `options`, and both called `.S()` on the single per-component
  // effect at `__$u`; the second found it already RUNNING and threw. Only
  // `include` fixes this, because only `include` pre-bundles something the scan
  // provably cannot see.
  it('pre-bundles the plugin-injected preact/devtools so it cannot force a mid-startup re-optimize', async () => {
    const cfg = await configuredIn(root);
    const env: ConfigEnv = { command: 'serve', mode: 'development' };

    for (const name of ['ssr', 'hono_preact']) {
      const result = await callConfigEnvironment(cfg, name, env);
      expect(result?.optimizeDeps?.include).toContain('preact/devtools');
    }
  });

  // Regression: a scaffolded app's first dev page load crashed hydration with
  // `reading '__$f'`. The browser graph starts at virtual modules (the client
  // entry imports hono-preact) and reaches
  // hono-preact/internal/runtime only through the loader-stub transform, so an
  // unseeded client optimizer discovered all of them mid-request, re-optimized
  // while the page ran the previous bundle, and left two @preact/signals copies.
  it('seeds the client environment with the routes and a scan-only module for virtual and injected imports', async () => {
    const cfg = await configuredIn(root);
    const client = await callConfigEnvironment(cfg, 'client', {
      command: 'serve',
      mode: 'development',
    });
    const entries = client?.optimizeDeps?.entries;
    if (!Array.isArray(entries)) throw new Error('client entries not seeded');
    expect(entries[0]).toBe(resolve(root, 'src/routes.ts'));
    const scan = readFileSync(entries[1], 'utf8');
    for (const id of [
      'preact',
      'hono-preact',
      'hono-preact/internal/runtime',
    ]) {
      expect(scan).toContain(`import '${id}';`);
    }
  });
});
