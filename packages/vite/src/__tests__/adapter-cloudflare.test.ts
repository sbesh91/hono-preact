import { cloudflare } from '@cloudflare/vite-plugin';
import { describe, it, expect, vi } from 'vitest';
import { cloudflareAdapter } from '../adapter-cloudflare.js';
import { GENERATED_ENTRY_WRAPPER_RELATIVE } from '../server-entry.js';

vi.mock('@cloudflare/vite-plugin', () => ({ cloudflare: vi.fn(() => []) }));

const ctx = {
  root: '/p',
  coreAppModuleId: '/p/node_modules/.vite/hono-preact/core-app.tsx',
  entryWrapperId: '/p/node_modules/.vite/hono-preact/server-entry.tsx',
  assetNames: [],
};

/** The config function the adapter hands Cloudflare's plugin. */
function adapterConfig() {
  cloudflareAdapter().vitePlugins(ctx);
  const config = vi.mocked(cloudflare).mock.lastCall?.[0]?.config;
  if (typeof config !== 'function') throw new Error('no config function');
  return config;
}

type WranglerConfig = Parameters<ReturnType<typeof adapterConfig>>[0];

const wrangler = (file: Partial<WranglerConfig> = {}) =>
  ({ durable_objects: { bindings: [] }, ...file }) as unknown as WranglerConfig;

describe('cloudflareAdapter', () => {
  it('is named "cloudflare"', () => {
    expect(cloudflareAdapter().name).toBe('cloudflare');
  });

  it('supplies the generated entry as `main` unless the wrangler file sets one', () => {
    const config = adapterConfig();
    expect(config(wrangler())).toEqual({
      main: GENERATED_ENTRY_WRAPPER_RELATIVE,
    });
    expect(config(wrangler({ main: '/app/src/worker.ts' }))).toEqual({
      main: '/app/src/worker.ts',
    });
  });

  describe('Durable Object class names', () => {
    const binding = (class_name: string, script_name?: string) => ({
      durable_objects: {
        bindings: [{ name: 'REALTIME', class_name, script_name }],
      },
    });

    it.each([undefined, `/app/${GENERATED_ENTRY_WRAPPER_RELATIVE}`])(
      'rejects a class the generated entry does not export (main: %s)',
      (main) => {
        expect(() =>
          adapterConfig()(wrangler({ main, ...binding('MyDO') }))
        ).toThrow(/"REALTIME".*"MyDO".*"HonoPreactRealtimeDO"/);
      }
    );

    it.each([
      ['the exported class', binding('HonoPreactRealtimeDO')],
      ['a class in another worker', binding('MyDO', 'other-worker')],
      [
        "a class the app's own entry exports",
        { main: '/app/src/worker.ts', ...binding('MyDO') },
      ],
    ])('accepts %s', (_, file) => {
      expect(() => adapterConfig()(wrangler(file))).not.toThrow();
    });
  });

  it('wrapEntry installs the ASSETS-backed preload-closure reader', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    expect(tail).toContain(
      'if (import.meta.env.PROD) installPreloadModules(makeAssetsPreloadReader());'
    );
    expect(tail).toContain('makeAssetsPreloadReader');
  });

  it('wrapEntry re-exports the core app module default', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    // The worker's default export is a fetch handler delegating to the core Hono
    // app (wrapped in the realtime runtime scope); the core module is imported by
    // its absolute path.
    expect(tail).toContain(
      `import coreApp, { serverImports as __hpServerImports } from "/p/node_modules/.vite/hono-preact/core-app.tsx";`
    );
    expect(tail).toContain('coreApp.fetch(request, env, ctx)');
  });

  it('wrapEntry re-exports the Durable Object class under the wrangler-bound name', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    // wrangler.jsonc binds `class_name: "HonoPreactRealtimeDO"`, resolved
    // against this worker module's exports, so the class must be a named export.
    expect(tail).toContain(
      'export class HonoPreactRealtimeDO extends __HonoPreactRealtimeDO {}'
    );
  });

  it('wrapEntry imports the DO/connector/registry from the Cloudflare-only server door', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    // The Cloudflare-only door is SEPARATE from .../internal/runtime because the
    // DO module value-imports `cloudflare:workers` (workerd-only). The Node
    // entry must never load it.
    expect(tail).toContain(`from 'hono-preact/server/internal/cloudflare'`);
    expect(tail).toContain('HonoPreactRealtimeDO as __HonoPreactRealtimeDO');
    expect(tail).toContain('makeCfForwardConnector');
    expect(tail).toContain('installRoomRegistry');
    expect(tail).toContain('buildRoomRegistry');
  });

  it('wrapEntry installs the room registry from the core module serverImports', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    expect(tail).toContain(
      'installRoomRegistry(() => buildRoomRegistry(__hpServerImports));'
    );
  });

  it('wrapEntry installs the socket registry from the core module serverImports', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    expect(tail).toContain('buildSocketRegistry');
    expect(tail).toContain(
      'installSocketRegistry(() => buildSocketRegistry(__hpServerImports));'
    );
  });

  it('wrapEntry installs the forward connector off the HONO_PREACT_REALTIME binding', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    // installRealtimeConnector is on the platform-free iso runtime door,
    // now imported alongside installPubSubBackend in a multi-name block. The
    // trailing comma pins import-list membership (not the call below, which is
    // `installRealtimeConnector(`), so this stays distinct after the regroup.
    expect(tail).toContain(`from 'hono-preact/internal/runtime';`);
    expect(tail).toContain('installRealtimeConnector,');
    expect(tail).toContain(
      'makeCfForwardConnector((c) => c.env?.HONO_PREACT_REALTIME)'
    );
    expect(tail).toContain('installRealtimeConnector(');
  });

  it('wrapEntry installs the CF pub/sub backend off the captured runtime', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    // installPubSubBackend is on the platform-free iso runtime door, imported
    // alongside installRealtimeConnector in a multi-name block.
    expect(tail).toContain(`from 'hono-preact/internal/runtime';`);
    expect(tail).toContain('installPubSubBackend');
    expect(tail).toContain('runWithRealtimeRuntime');
    expect(tail).toContain('getRealtimeRuntime');
    // The install is emitted across lines (installPubSubBackend(\n  make...\n));
    // assert the call name and the contiguous inner call separately, matching
    // how the existing makeCfForwardConnector assertion is written.
    expect(tail).toContain('installPubSubBackend(');
    expect(tail).toContain('makeCfPubSubBackend(getRealtimeRuntime)');
  });

  it('wrapEntry runs each request inside its { env, ctx } via AsyncLocalStorage', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    // The default export wraps coreApp.fetch in runWithRealtimeRuntime so a deep
    // publish() reads its own request's runtime (not a clobbered module global).
    expect(tail).toContain('runWithRealtimeRuntime(env, ctx, () =>');
    expect(tail).toContain('coreApp.fetch(request, env, ctx)');
    // The bare `export default coreApp;` is replaced by the wrapper.
    expect(tail).not.toContain('export default coreApp;');
  });

  it('exposes a vitePlugins function', () => {
    expect(typeof cloudflareAdapter().vitePlugins).toBe('function');
  });

  it('wrapEntry installs the raw-WS upgrader for api.ts upgradeWebSocket routes', () => {
    const tail = cloudflareAdapter().wrapEntry(ctx);
    // Imported from the CF-only server door alongside the connector/DO.
    expect(tail).toContain('makeCfWebSocketUpgrader');
    // installWebSocketUpgrader is grouped with the other iso-runtime installers.
    expect(tail).toContain('installWebSocketUpgrader,');
    expect(tail).toContain(
      'installWebSocketUpgrader(makeCfWebSocketUpgrader());'
    );
  });
});
