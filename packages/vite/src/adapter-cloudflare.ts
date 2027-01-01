// packages/vite/src/adapter-cloudflare.ts
//
// Standalone module. NOT re-exported by index.ts: importing `hono-preact/vite`
// must never pull in `@cloudflare/vite-plugin`. Only importing
// `hono-preact/adapter-cloudflare` loads this file.
import { cloudflare } from '@cloudflare/vite-plugin';
import { normalizePath, type Plugin } from 'vite';
import type { HonoPreactAdapter } from './adapter.js';
import { cfAssetHeadersPlugin } from './cf-asset-headers.js';
import { GENERATED_ENTRY_WRAPPER_RELATIVE } from './server-entry.js';

/** The one Durable Object class the generated worker entry exports. */
const REALTIME_CLASS = 'HonoPreactRealtimeDO';

type WranglerConfig = Parameters<
  Extract<
    NonNullable<Parameters<typeof cloudflare>[0]>['config'],
    (...args: never[]) => unknown
  >
>[0];

/**
 * A binding to a class the worker does not export stops workerd with "Class
 * extends value undefined", which names neither the binding nor the file.
 * Skipped when the app supplies its own `main`, which can export any class.
 */
function assertRealtimeClass({ main, durable_objects }: WranglerConfig): void {
  if (main && !normalizePath(main).endsWith(GENERATED_ENTRY_WRAPPER_RELATIVE)) {
    return;
  }
  for (const { name, class_name, script_name } of durable_objects.bindings) {
    if (script_name || class_name === REALTIME_CLASS) continue;
    throw new Error(
      `hono-preact: the Durable Object binding "${name}" in your wrangler ` +
        `config has class_name "${class_name}", but the worker exports only ` +
        `"${REALTIME_CLASS}" (see the rooms docs, "Cloudflare setup").`
    );
  }
}

export function cloudflareAdapter(): HonoPreactAdapter {
  return {
    name: 'cloudflare',
    vitePlugins() {
      // `@cloudflare/vite-plugin` drives both workerd dev and the build via
      // the Environment API. The worker entry is a file the framework
      // generates, so the adapter names it; a `main` in the wrangler file wins.
      // `cloudflare()` may return a single plugin or an array; normalize so
      // the HonoPreactAdapter contract (a flat Plugin[]) holds either way.
      const produced = cloudflare({
        config: (wrangler) => {
          assertRealtimeClass(wrangler);
          return { main: wrangler.main ?? GENERATED_ENTRY_WRAPPER_RELATIVE };
        },
      }) as Plugin | Plugin[];
      return [
        ...(Array.isArray(produced) ? produced : [produced]),
        cfAssetHeadersPlugin(),
      ];
    },
    wrapEntry(ctx) {
      // A Hono app's default export is already a valid Workers fetch handler, so
      // the worker's `default` is the core app module's default. On top of that
      // the Cloudflare tail wires up rooms:
      //
      //   1. Re-export the Durable Object class. wrangler binds `class_name` against THIS
      //      worker module's exports, so the class must be a named export of the
      //      entry. It is re-exported as a thin subclass (not a bare
      //      `export { ... }`) so the name and identity are owned here without
      //      aliasing the framework symbol.
      //   2. Install the room registry getter at module top level. The Durable
      //      Object runs in its own isolate and never sees request-time wiring,
      //      so it resolves room defs from `buildRoomRegistry(serverImports)` via
      //      the installed getter. `serverImports` is the core module's
      //      re-exported lazy `.server` loader array.
      //   3. Install the forward connector so socketsHandler, after guarding and
      //      resolving a room upgrade at the edge, forwards it to the topic's
      //      Durable Object (`idFromName(topic)`) via the
      //      HONO_PREACT_REALTIME binding. No unauthorized connection
      //      reaches the DO: the connector is invoked only after the edge guard
      //      chain allows the upgrade.
      //
      // The DO class, the connector factory, the registry installer, and
      // buildRoomRegistry all live behind hono-preact/server/internal/cloudflare,
      // a Cloudflare-ONLY door kept separate from .../internal/runtime because
      // the DO module value-imports `cloudflare:workers`, which resolves only in
      // workerd. installRealtimeConnector is on the platform-free iso runtime
      // door (hono-preact/internal/runtime). Only this generated CF entry imports
      // the Cloudflare door; the Node entry never does.
      return (
        `import coreApp, { serverImports as __hpServerImports } from ${JSON.stringify(
          ctx.coreAppModuleId
        )};\n` +
        `import {\n` +
        `  HonoPreactRealtimeDO as __HonoPreactRealtimeDO,\n` +
        `  makeCfForwardConnector,\n` +
        `  makeCfPubSubBackend,\n` +
        `  runWithRealtimeRuntime,\n` +
        `  getRealtimeRuntime,\n` +
        `  installRoomRegistry,\n` +
        `  buildRoomRegistry,\n` +
        `  installSocketRegistry,\n` +
        `  buildSocketRegistry,\n` +
        `  makeAssetsPreloadReader,\n` +
        `  makeCfWebSocketUpgrader,\n` +
        `} from 'hono-preact/server/internal/cloudflare';\n` +
        `import {\n` +
        `  installRealtimeConnector,\n` +
        `  installPubSubBackend,\n` +
        `  installWebSocketUpgrader,\n` +
        `} from 'hono-preact/internal/runtime';\n` +
        `import { installPreloadModules } from 'hono-preact/server/internal/runtime';\n` +
        `\n` +
        `// The modulepreload artifact (entry closure + per-route chunk map) is\n` +
        `// read at runtime via the ASSETS binding (the worker builds before the\n` +
        `// client, so it can't be baked in). resolvePreloadManifest memoizes, so\n` +
        `// this runs once per isolate. Not in dev: the file only exists after a\n` +
        `// build, and Vite answers the binding's request with a 403.\n` +
        `if (import.meta.env.PROD) installPreloadModules(makeAssetsPreloadReader());\n` +
        `\n` +
        `installRoomRegistry(() => buildRoomRegistry(__hpServerImports));\n` +
        `installSocketRegistry(() => buildSocketRegistry(__hpServerImports));\n` +
        `installRealtimeConnector(\n` +
        `  makeCfForwardConnector((c) => c.env?.HONO_PREACT_REALTIME)\n` +
        `);\n` +
        `// Cross-isolate pub/sub for live loaders + publish() rides the same DO\n` +
        `// binding (read-only topic subscriptions + a publish fan-out POST).\n` +
        `installPubSubBackend(makeCfPubSubBackend(getRealtimeRuntime));\n` +
        `\n` +
        `// Raw \`upgradeWebSocket\` routes in api.ts upgrade in the worker via a\n` +
        `// WebSocketPair (no Durable Object; the DO is only for fan-out state).\n` +
        `// This upgrader fires onOpen for parity with the Node adapter, unlike\n` +
        `// hono/cloudflare-workers. Independent of the realtime connector above:\n` +
        `// /__sockets goes through the connector, never this upgrader.\n` +
        `installWebSocketUpgrader(makeCfWebSocketUpgrader());\n` +
        `\n` +
        `// Re-export the Durable Object class under the name wrangler.jsonc binds.\n` +
        `export class ${REALTIME_CLASS} extends __HonoPreactRealtimeDO {}\n` +
        `\n` +
        `// Run each request inside its { env, ctx } so the CF pub/sub backend can\n` +
        `// reach the DO binding (env) and keep a publish fan-out alive past the\n` +
        `// response (ctx.waitUntil). AsyncLocalStorage (not a module global)\n` +
        `// because one workerd isolate multiplexes concurrent requests: a global\n` +
        `// would let a later request overwrite an earlier one's runtime between\n` +
        `// its capture and its publish().\n` +
        `export default {\n` +
        `  fetch(request, env, ctx) {\n` +
        `    return runWithRealtimeRuntime(env, ctx, () =>\n` +
        `      coreApp.fetch(request, env, ctx)\n` +
        `    );\n` +
        `  },\n` +
        `};\n`
      );
    },
  };
}
