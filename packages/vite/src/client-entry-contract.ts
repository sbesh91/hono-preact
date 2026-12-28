import path from 'node:path';
import type { Plugin } from 'vite';

/**
 * Dev-time guard for the custom `clientEntry` contract. The framework's
 * virtual entry calls bootClient() and awaits preloadRoutes(routes) before
 * hydrating. A hand-written entry that skips bootClient silently loses view
 * transitions, history direction tracking, and live-loader stream wiring; one
 * that skips preloadRoutes hydrates in a different order than the server
 * rendered in, so loaders can pick up each other's server-rendered data. When
 * the configured entry is a disk module (not the framework virtual), warn once
 * in dev if its source never references one of them.
 *
 * The check is a reference scan, not a call-graph proof: an entry that
 * imports bootClient but never calls it slips through. That trade keeps the
 * guard a one-regex transform, and the import-without-call case is far
 * rarer than the forgot-entirely case this exists to catch.
 *
 * The scan also only inspects the entry module's own source, not its import
 * graph: an entry that delegates booting to an imported module (e.g. it
 * imports `./bootstrap`, which calls bootClient()) never mentions bootClient
 * itself, so the warning fires even though the app is fine. The warning text
 * says so, so a reader who delegates this way knows to ignore it.
 */
export function clientEntryContractPlugin(clientEntry: string): Plugin {
  let resolvedEntry: string | null = null;
  let isDev = false;
  let warned = false;

  return {
    name: 'hono-preact:client-entry-contract',
    // The framework's own virtual entry always boots correctly; only a
    // disk-based override needs the guard.
    apply: () => !clientEntry.startsWith('virtual:'),
    configResolved(config) {
      resolvedEntry = path.resolve(config.root, clientEntry);
      isDev = config.command === 'serve';
    },
    transform(code, id) {
      if (!isDev || warned || resolvedEntry === null) return;
      // Entry module id: equal to the resolved entry, or `<entry>?<query>`
      // (the same matching clientShimPlugin uses).
      if (!id.startsWith(resolvedEntry)) return;
      const tail = id.length - resolvedEntry.length;
      if (tail !== 0 && id.charCodeAt(resolvedEntry.length) !== 63 /* '?' */)
        return;
      const missing = [
        !/\bbootClient\b/.test(code) &&
          `bootClient(). Import it from 'hono-preact' and call it before hydrate(), or ` +
            `view transitions, history direction tracking, and live-loader streams will ` +
            `silently not work.`,
        !/\bpreloadRoutes\b/.test(code) &&
          `preloadRoutes(routes). Import it from 'hono-preact' and await it before ` +
            `hydrate(), or hydration runs in a different order than the server render ` +
            `and loaders can pick up each other's server-rendered data.`,
      ].filter((reason) => reason !== false);
      if (missing.length === 0) return;
      warned = true;
      for (const reason of missing) {
        this.warn(
          `[hono-preact] custom clientEntry ${JSON.stringify(clientEntry)} never references ` +
            `${reason} This scan only inspects the entry module itself, so if the ` +
            `entry delegates booting to a module it imports (e.g. an imported ` +
            `./bootstrap makes the call), this warning is a false positive and can be ignored.`
        );
      }
    },
  };
}
