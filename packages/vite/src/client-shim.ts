import type { Plugin } from 'vite';
import { VIRTUAL_CLIENT_ENTRY_ID } from './client-entry.js';

const VIRTUAL_ID = 'virtual:hono-preact/client-shim';
const RESOLVED_ID = '\0' + VIRTUAL_ID;
const CLIENT_ENTRY_ID = '\0' + VIRTUAL_CLIENT_ENTRY_ID;

/**
 * Defines a minimal `process` object on the global so libraries that read
 * `process.env.NODE_ENV` at module-evaluation time in the browser do not
 * throw a `ReferenceError`. The shim is `??=` so it never clobbers an
 * existing `process` (other shims, polyfills, runtime injection).
 *
 * Mounted by transforming the generated client entry to prepend an import
 * of a virtual module that carries the shim source. This guarantees the
 * shim runs before the app's modules.
 */
export function clientShimPlugin(): Plugin {
  let shimSource = '';

  return {
    name: 'hono-preact:client-shim',
    enforce: 'pre',
    apply(_, { command }) {
      // The shim is needed for dev and for the build. The `transform` hook
      // below self-gates to the client entry module, so it never injects
      // into SSR/worker code regardless of build environment.
      return command === 'serve' || command === 'build';
    },
    configResolved(config) {
      const nodeEnv = config.isProduction ? 'production' : 'development';
      shimSource = `globalThis.process ??= { env: { NODE_ENV: ${JSON.stringify(nodeEnv)} } };\n`;
    },
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
    },
    load(id) {
      if (id === RESOLVED_ID) return shimSource;
    },
    transform(code, id) {
      if (id !== CLIENT_ENTRY_ID) return;
      return {
        code: `import '${VIRTUAL_ID}';\n${code}`,
        map: null,
      };
    },
  };
}
