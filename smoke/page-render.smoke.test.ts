import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walkBootGraph, formatGraphFailures } from './module-graph.js';

/**
 * Does a page actually RENDER?
 *
 * Every other suite in this repo asserts on units. None of them ever issues an
 * HTTP request for a page and looks at the status, and that gap let three
 * independent SSR-500s ship at once in v0.13.0:
 *
 *  1. Prod worker, `/demo/login` only: `preact-render-to-string`'s `prerender`
 *     snapshots `options.__r` at entry, and `@preact/signals` (reachable from
 *     the built entry only through lazy route chunks) installed its adapter
 *     hook mid-render, after the snapshot. `currentComponent` stayed undefined
 *     and the first signals hook threw `__$f` of undefined.
 *  2. Dev, Cloudflare env, EVERY route: `preact/devtools` is injected by
 *     `@preact/preset-vite` in a transform, so the dep scan cannot see it; it
 *     was discovered mid-startup, re-optimized, and left two `?v=` instances of
 *     `@preact/signals` live, each chaining an `options.__r` hook -> the second
 *     called `.S()` on an already-RUNNING effect -> `Cycle detected`.
 *  3. Dev, Node adapter, EVERY page: `Cycle detected` again, single signals
 *     instance this time.
 *
 * All three are module-graph / bundling-order faults. They cannot reproduce
 * under Vitest's own module resolution, so no unit test can ever catch them --
 * only booting the real thing and asking for a page can. #3 in particular hid
 * behind integration tests that DO boot this exact dev server but only ever
 * open WebSockets against it.
 *
 * This suite is deliberately shallow and broad: status codes and content
 * types, no DOM assertions. Its job is "the server can render its pages at
 * all", plus the same shallow question for the three other things a page needs
 * from the real server stack and no unit test can ask -- a declared asset comes
 * back as the asset, an action POST reaches its handler, and every module the
 * page boots is served as JavaScript rather than as the SSR document (#392,
 * where every status code was 200 and no client executed).
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');

type SmokeTarget = {
  /** Display name; also the describe block title. */
  name: string;
  /** App root passed to Vite (and chdir'd into; see the note in `boot`). */
  root: string;
  /** Paths that must render. Keep these to real pages, not API routes. */
  routes: string[];
  /** A module the server runs for `/`, relative to `root`. */
  serverModule: string;
  /**
   * A `honoPreact({ assets })` output name declared by this app, if any. Fetched
   * against the real dev middleware stack and asserted to be non-HTML, proving
   * the asset-serving middleware actually wins the race against the SSR
   * catch-all rather than falling through to the not-found page.
   */
  assetProbe?: string;
  /**
   * A two-step action round-trip run against the real dev server: sign in, then
   * invoke a shell-wide action from a DIFFERENT page than the one whose server
   * module declares it. That cross-route step is the whole point (#401): an
   * action declared in a route's own `.server.ts` is addressable only from that
   * route's URL, so the demo's `log out` button 404'd from every project page
   * while every unit test (which stubs the transport) stayed green.
   */
  actionProbe?: {
    signIn: ActionCall;
    /** Invoked from `path`, which must not be the action's declaring route. */
    invoke: ActionCall;
  };
};

type ActionCall = {
  /** URL the POST goes to; actions post to the current page path. */
  path: string;
  module: string;
  action: string;
  payload: unknown;
};

const TARGETS: SmokeTarget[] = [
  {
    name: 'Node adapter (apps/example-node)',
    root: resolve(repoRoot, 'apps/example-node'),
    routes: ['/', '/about'],
    serverModule: 'src/pages/home.server.ts',
  },
  {
    name: 'Cloudflare adapter (apps/site)',
    root: resolve(repoRoot, 'apps/site'),
    // `/demo/login` is load-bearing: it is the only route in the repo with no
    // loader whose component calls signals hooks directly, which is exactly the
    // shape that produced bug 1. Do not drop it for being "just another page".
    // `/llms.txt` is a declared `honoPreact({ assets })` output (see
    // apps/site/vite.config.ts); it must come back as the generated text, not
    // the SSR not-found page.
    routes: [
      '/',
      '/demo',
      '/demo/login',
      '/demo/cursors',
      '/docs',
      '/llms.txt',
    ],
    serverModule: 'src/routes.ts',
    assetProbe: '/llms.txt',
    actionProbe: {
      signIn: {
        path: '/demo/login',
        module: 'src/pages/demo/login',
        action: 'login',
        payload: { email: 'smoke@example.com', name: 'Smoke' },
      },
      invoke: {
        path: '/demo/projects',
        module: 'src/server/session/auth',
        action: 'logout',
        payload: {},
      },
    },
  },
];

describe.each(TARGETS)(
  'page render smoke: $name',
  ({ root, routes, serverModule, assetProbe, actionProbe }) => {
    let server: ViteDevServer;
    let originalCwd: string;
    let port: number;

    beforeAll(async () => {
      // `honoPreact()` writes its generated server-entry files relative to
      // process.cwd(), and the entry wrapper's bare imports resolve through the
      // app's own node_modules. Apps are normally run from their own directory,
      // so mirror that or the generated files land in the repo root and the
      // bare imports fail to resolve.
      originalCwd = process.cwd();
      process.chdir(root);
      server = await createServer({
        root,
        server: { port: 0 },
        logLevel: 'warn',
        // Force a COLD dep-optimizer run, matching `pnpm dev` (which is
        // `vite --force`). This is not incidental: bug 2 above only reproduces on
        // a cold cache, because it is a late dep discovery forcing a re-optimize
        // mid-startup. Against a warm `node_modules/.vite` the re-optimize never
        // happens and the suite goes green on genuinely broken code.
        optimizeDeps: { force: true },
      });
      await server.listen();
      const addr = server.httpServer!.address();
      port = typeof addr === 'object' && addr ? addr.port : 0;
    }, 180_000);

    afterAll(async () => {
      await server?.close();
      if (originalCwd) process.chdir(originalCwd);
    });

    it.each(routes)('renders %s', async (path) => {
      const res = await fetch(`http://localhost:${port}${path}`);
      const body = await res.text();

      // Redirects are legitimate for guarded routes; anything at or above 400 is
      // not. The body slice goes into the message because an SSR 500 here prints
      // the framework's error page, which names the actual throw.
      expect(
        res.status,
        `${path} -> ${res.status}\n${body.slice(0, 800)}`
      ).toBeLessThan(400);
    });

    it('answers 404 for a URL no route matches', async () => {
      const res = await fetch(`http://localhost:${port}/no-such-page`);
      expect(res.status).toBe(404);
      expect(res.headers.get('content-type')).toMatch(/text\/html/);
    });

    it('serves a `/@handle` URL from the app, not from Vite', async () => {
      const res = await fetch(`http://localhost:${port}/@alice`);
      expect(res.headers.get('content-type')).toMatch(/text\/html/);
    });

    it.skipIf(!assetProbe)(
      'serves a declared asset from the real dev middleware stack, not the SSR page',
      async () => {
        const res = await fetch(`http://localhost:${port}${assetProbe}`);
        const contentType = res.headers.get('content-type') ?? '';
        // The SSR not-found page (the silent-failure mode this guards against)
        // always comes back as text/html; the declared asset thunk never does.
        expect(
          contentType,
          `${assetProbe} -> content-type ${contentType}, looks like the SSR page`
        ).not.toMatch(/text\/html/);
      }
    );

    it('ships a client module graph that loads', async () => {
      const url = `http://localhost:${port}/`;
      const html = await (await fetch(url)).text();
      const result = await walkBootGraph(url, html);

      // A walk that found nothing, or that found the entry and followed no
      // edge, would pass vacuously: exactly the shape of failure this check
      // exists to prevent. Unbundled dev graphs reach a dozen-odd modules here
      // (including `/src/routes.ts`, the #392 module), so a floor of two only
      // fires when the walk itself has stopped working.
      expect(
        result.checked.length,
        `walked too few modules to prove anything: ${JSON.stringify(result.checked)}`
      ).toBeGreaterThanOrEqual(2);
      expect(
        result.failures,
        `modules not served as JavaScript:\n\n${formatGraphFailures(result)}`
      ).toEqual([]);
    });

    it.skipIf(!actionProbe)(
      'reaches a shell-wide action from a page outside its declaring route',
      async () => {
        // skipIf already guarantees this; the guard is how the narrowing
        // carries into the body without an assertion.
        if (!actionProbe) return;
        const probe = actionProbe;
        const post = (call: ActionCall, cookie?: string) =>
          fetch(`http://localhost:${port}${call.path}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Accept: 'application/json',
              ...(cookie ? { Cookie: cookie } : {}),
            },
            body: JSON.stringify({
              module: call.module,
              action: call.action,
              payload: call.payload,
            }),
          });

        const signedIn = await post(probe.signIn);
        expect(signedIn.status, await signedIn.text()).toBeLessThan(400);
        // Strip attributes; only the name=value pair goes back up.
        const cookie = (signedIn.headers.get('set-cookie') ?? '').split(';')[0];
        expect(cookie).not.toBe('');

        const res = await post(probe.invoke, cookie);
        const body = await res.text();
        // A 404 here is the #401 failure mode exactly: the action resolver found
        // nothing for (module, action) at this URL, so the mutation silently
        // never ran.
        expect(
          res.status,
          `${probe.invoke.action} from ${probe.invoke.path} -> ${res.status}\n${body}`
        ).toBe(200);
      }
    );

    // An edit makes the dev server evaluate the app's modules again, next to
    // the Preact it already loaded. Anything that patches Preact and is part of
    // that second pass patches it twice: `Cycle detected` on every page until a
    // restart. The watcher event stands in for the edit, so no file changes.
    it('still renders after a server module is edited', async () => {
      const page = async () => {
        const res = await fetch(`http://localhost:${port}/`);
        return { status: res.status, body: await res.text() };
      };
      expect((await page()).status).toBe(200);
      for (let edit = 1; edit <= 2; edit++) {
        server.watcher.emit('change', resolve(root, serverModule));
        await new Promise((r) => setTimeout(r, 1_000));
        const { status, body } = await page();
        expect(status, `edit ${edit} -> ${status}\n${body.slice(0, 800)}`).toBe(
          200
        );
      }
    });
  }
);
