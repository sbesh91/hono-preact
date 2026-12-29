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

export interface NodeDevServerOptions {
  /**
   * Paths that must reach SSR in dev even though the dev server would
   * otherwise hand them to Vite. Two things are overridable this way:
   *
   * - the built-in Vite-internal prefixes (`/@`, `/node_modules/`), for an app
   *   route like `/@:username`;
   * - the project-file pass-through, for an app route whose path collides with
   *   a real file on disk (see `dev-passthrough.ts`).
   *
   * A string matches by prefix; a RegExp matches by `.test()`. Matched against
   * the query-stripped request path.
   *
   * This cannot override Vite's own endpoints (its HMR client, `/@id/`,
   * `/@fs/`, `/@react-refresh`): those always reach Vite regardless of any
   * pattern given here, so this option can't break HMR or module loading.
   *
   * @example /^\/@(?!vite\/|id\/|fs\/)[^/]+$/ // an app with /@:username profile routes
   */
  devSsrInclude?: readonly (string | RegExp)[];
}

/**
 * Prefixes Vite owns outright: its HMR client, its module-id and filesystem
 * resolution endpoints, and the React-refresh runtime it injects for JSX
 * fast refresh. Serving any of these from the framework's router instead of
 * Vite's own middleware breaks HMR and module loading, so `devSsrInclude`
 * cannot override them; they are checked before any user pattern.
 */
const VITE_OWNED_PREFIXES = ['/@vite/', '/@id/', '/@fs/', '/@react-refresh'];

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

/**
 * True when `path` matches any force-to-SSR pattern.
 *
 * RegExp patterns are matched flag-normalized (see `normalizePatterns`) even
 * if the caller passes a raw `g`/`y` pattern: a global/sticky RegExp is
 * stateful under `.test()` via `lastIndex`, and this function must give the
 * same answer for the same input regardless of how many times it has been
 * called before.
 */
export function shouldForceSsr(
  path: string,
  patterns: readonly (string | RegExp)[]
): boolean {
  return patterns.some((p) => {
    const stateless = normalizePattern(p);
    return typeof stateless === 'string'
      ? path.startsWith(stateless)
      : stateless.test(path);
  });
}

/**
 * Strip the `g` and `y` flags from a single pattern: both make `.test()`
 * stateful via `lastIndex`, which would make a user's pattern match every
 * other request.
 */
function normalizePattern(p: string | RegExp): string | RegExp {
  if (typeof p === 'string') return p;
  return p.flags.includes('g') || p.flags.includes('y')
    ? new RegExp(p.source, p.flags.replace(/[gy]/g, ''))
    : p;
}

/**
 * Pre-normalize every pattern once at plugin construction, so per-request
 * matching in the dev middleware never re-allocates a stripped-flags RegExp.
 * `shouldForceSsr` still normalizes on every call too, via `normalizePattern`:
 * it is exported as a pure function direct callers may invoke with raw,
 * un-normalized patterns.
 */
function normalizePatterns(
  patterns: readonly (string | RegExp)[]
): readonly (string | RegExp)[] {
  return patterns.map(normalizePattern);
}

/** Vite tags its own HMR and ping sockets with these subprotocols. */
function isViteUpgrade(protocol: string | undefined): boolean {
  return protocol === 'vite-hmr' || protocol === 'vite-ping';
}

export function nodeDevServerPlugin(
  ctx: HonoPreactAdapterContext,
  options: NodeDevServerOptions = {}
): Plugin {
  const forcePatterns = normalizePatterns(options.devSsrInclude ?? []);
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
          // Vite's own endpoints always pass through: no `devSsrInclude`
          // pattern can claim them, so getting that option wrong can't break
          // HMR or module loading.
          if (VITE_OWNED_PREFIXES.some((prefix) => path.startsWith(prefix))) {
            return next();
          }
          // The remaining built-in prefixes (`/@`, `/node_modules/`) are
          // overridable: an app route like /@:username needs to win here, or
          // it disappears into the pass-through below and never reaches SSR
          // in dev, while working fine in production. Only consult the user's
          // patterns for requests that could actually be affected, i.e. ones
          // that already match a built-in prefix.
          if (path.startsWith('/@') || path.startsWith('/node_modules/')) {
            if (!shouldForceSsr(path, forcePatterns)) return next();
          }

          // Ordinary project files carry no distinguishing prefix: a request
          // for `/src/routes.ts` is shaped exactly like one for `/about`, and
          // the client entry statically imports the former. Answering it from
          // the SSR app returns the SSR document, which the browser rejects on
          // strict MIME checking, taking the whole client graph down with it
          // (issue #392). Existence is the discriminator; see dev-passthrough.ts.
          // Overridable via `devSsrInclude`, for an app whose route genuinely
          // collides with a path on disk.
          if (
            isViteProjectFile(path, {
              root: server.config.root,
              publicDir: server.config.publicDir,
              fileExists: isFile,
            }) &&
            !shouldForceSsr(path, forcePatterns)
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
