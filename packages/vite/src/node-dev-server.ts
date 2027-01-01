import * as fs from 'node:fs';
import type { Plugin, ViteBuilder, ViteDevServer } from 'vite';
import { createServerModuleRunner } from 'vite';
import type { HonoPreactAdapterContext } from './adapter.js';
import { toFetchRequest, writeFetchResponse } from './node-request.js';
import { isViteProjectFile } from './dev-passthrough.js';
import { precompress } from './precompress.js';

const NODE_BOOT_ID = 'virtual:hono-preact/node-boot';
const RESOLVED_NODE_BOOT_ID = '\0' + NODE_BOOT_ID;
// The entry reaches the app through its built sibling file, left external, so
// the bundler cannot hoist the app into a shared chunk in another directory:
// the app resolves the client build relative to its own location.
const BUILT_APP_SPECIFIER = './app.js';

/**
 * The module the production build emits as `dist/server/server-entry.js`: it
 * imports the app and listens, and does nothing else. Listening lives here,
 * apart from the app module, so that importing `dist/server/app.js` never
 * starts a server.
 */
export function nodeBootSource(): string {
  return (
    `import { serve } from 'hono-preact/server/internal/node';\n` +
    `import { app, injectWebSocket } from ${JSON.stringify(BUILT_APP_SPECIFIER)};\n` +
    `\n` +
    // PORT=0 asks the OS for a free port, so 0 must survive the parse.
    `const parsed = Number(process.env.PORT || 3000);\n` +
    `const port = Number.isNaN(parsed) ? 3000 : parsed;\n` +
    `const server = serve({ fetch: app.fetch, port }, (info) => {\n` +
    `  console.log(\`hono-preact: listening on http://localhost:\${info.port}\`);\n` +
    `});\n` +
    `injectWebSocket(server);\n`
  );
}

export function nodeBuildPlugin(ctx: HonoPreactAdapterContext): Plugin {
  return {
    name: 'hono-preact:node-build',
    resolveId(id, importer) {
      if (id === NODE_BOOT_ID) return RESOLVED_NODE_BOOT_ID;
      if (importer === RESOLVED_NODE_BOOT_ID && id === BUILT_APP_SPECIFIER) {
        return { id, external: true };
      }
      return undefined;
    },
    load(id) {
      return id === RESOLVED_NODE_BOOT_ID ? nodeBootSource() : undefined;
    },
    config() {
      return {
        environments: {
          // The Node target has no Cloudflare-style plugin to set the client
          // outDir, so set it here. wrapEntry()'s serveStatic expects the
          // client bundle at dist/client.
          client: {
            build: { outDir: 'dist/client' },
          },
          ssr: {
            build: {
              outDir: 'dist/server',
              ssr: true,
              rollupOptions: {
                // Two files: the app (never listens) and the entry that
                // imports it and listens.
                input: {
                  'server-entry': NODE_BOOT_ID,
                  app: ctx.entryWrapperId,
                },
              },
            },
          },
        },
        builder: {
          async buildApp(builder: ViteBuilder) {
            await builder.build(builder.environments.client);
            await builder.build(builder.environments.ssr);
          },
        },
      };
    },
    // writeBundle, not generateBundle: Vite still rewrites chunk code in its
    // own generateBundle, so only the files on disk are final.
    async writeBundle(options, bundle) {
      if (this.environment?.name !== 'client' || !options.dir) return;
      await precompress(options.dir, Object.keys(bundle));
    },
  };
}

/**
 * Prefixes only Vite serves: its HMR client, module-id and filesystem
 * endpoints, the React-refresh runtime, and dependencies, including optimized
 * ones not written to disk yet.
 */
const VITE_OWNED_PREFIXES = [
  '/@vite/',
  '/@id/',
  '/@fs/',
  '/@react-refresh',
  '/node_modules/',
];

/**
 * Existence probe for {@link isViteProjectFile}. A directory is not a file Vite
 * serves, so `/src` must not be claimed just because the folder exists.
 * `statSync` throws on a broken symlink or a permission error; that is a "no",
 * not a crash, so the dev server can never 500 on a routing decision.
 *
 * Deliberately uncached. Files appear and disappear constantly during a dev
 * session (that is what dev *is*), and a stale "no" here would 404 a module the
 * author just created, with a full restart as the only cure. The cost is at
 * most two `stat` calls on requests that reach this branch, which is dev-only
 * and far below the SSR render it gates.
 */
function isFile(absolutePath: string): boolean {
  try {
    return fs.statSync(absolutePath).isFile();
  } catch {
    return false;
  }
}

/** Vite tags its own HMR and ping sockets with these subprotocols. */
function isViteUpgrade(protocol: string | undefined): boolean {
  return protocol === 'vite-hmr' || protocol === 'vite-ping';
}

export function nodeDevServerPlugin(ctx: HonoPreactAdapterContext): Plugin {
  return {
    name: 'hono-preact:node-dev-server',
    apply: 'serve',
    configureServer(server: ViteDevServer) {
      const runner = createServerModuleRunner(server.environments.ssr);

      // Wire the WebSocket upgrade. @hono/node-ws's injectWebSocket(target)
      // just calls target.on('upgrade', fn); we pass a shim that captures
      // that handler so we can invoke it with Node's real upgrade args.
      // Vite's HMR upgrade is Vite's alone: node-ws runs every upgrade through
      // the app and, finding no route, writes an HTTP rejection onto the
      // socket Vite already upgraded, which corrupts the HMR stream.
      server.httpServer?.on('upgrade', async (req, socket, head) => {
        if (isViteUpgrade(req.headers['sec-websocket-protocol'])) return;
        try {
          const { injectWebSocket } = await runner.import(ctx.entryWrapperId);
          if (!injectWebSocket) return;
          let handler:
            | ((req: unknown, socket: unknown, head: unknown) => void)
            | undefined;
          (injectWebSocket as (target: unknown) => void)({
            on(
              event: string,
              fn: (req: unknown, socket: unknown, head: unknown) => void
            ) {
              if (event === 'upgrade') handler = fn;
            },
          });
          handler?.(req, socket, head);
        } catch (err) {
          console.error('[hono-preact] dev ws upgrade error', err);
          socket.destroy();
        }
      });

      // Register the SSR middleware synchronously (not via the returned post
      // hook). The post hook runs after Vite's spaFallbackMiddleware, which
      // rewrites req.url to /index.html and makes the SSR app 404. Synchronous
      // registration puts this ahead of Vite's HTML/SPA middlewares.
      server.middlewares.use(async (req, res, next) => {
        try {
          // Vite-internal requests (its HMR client, source modules under
          // /@fs and /@id, optimized deps) must reach Vite's later
          // middlewares, or client hydration and HMR break. The SSR app only
          // owns application routes, so pass these through. Same model as
          // @hono/vite-dev-server's `exclude` option.
          const path = (req.url ?? '').split('?')[0];
          if (VITE_OWNED_PREFIXES.some((prefix) => path.startsWith(prefix))) {
            return next();
          }
          // Any other `/@` URL is either a module a Vite plugin serves or an
          // app route such as /@alice. Only Vite's resolver knows its plugins.
          if (
            path.startsWith('/@') &&
            (await server.environments.client.pluginContainer.resolveId(path))
          ) {
            return next();
          }

          // Ordinary project files carry no distinguishing prefix: a request
          // for `/src/routes.ts` is shaped exactly like one for `/about`, and
          // the client entry statically imports the former. Answering it from
          // the SSR app returns the SSR document, which the browser rejects on
          // strict MIME checking, taking the whole client graph down with it
          // (issue #392). Existence is the discriminator; see dev-passthrough.ts.
          if (
            isViteProjectFile(path, {
              root: server.config.root,
              publicDir: server.config.publicDir,
              fileExists: isFile,
            })
          ) {
            return next();
          }

          const { default: app } = (await runner.import(
            ctx.entryWrapperId
          )) as { default: { fetch: (request: Request) => Promise<Response> } };

          const request = await toFetchRequest(req);
          const response = await app.fetch(request);
          await writeFetchResponse(res, response);
        } catch (err) {
          next(err);
        }
      });
    },
  };
}
