import type { UserConfig } from 'vite';

/**
 * Vite 8.0.9 is the first version whose bundler knows the `$initial` tag.
 * Older ones drop the tag, so the group would match every module and put the
 * whole app in one chunk.
 */
function supportsInitialTag(viteVersion: string): boolean {
  const [major, minor, patch] = viteVersion.split('.').map((n) => parseInt(n));
  return major > 8 || (major === 8 && (minor > 0 || patch >= 9));
}

function hasOwnChunking(userConfig: UserConfig): boolean {
  return [userConfig.build, userConfig.environments?.client?.build]
    .flatMap((build) => [build?.rollupOptions, build?.rolldownOptions])
    .flatMap((options) => options?.output ?? [])
    .some(
      (output) =>
        output.manualChunks !== undefined ||
        output.advancedChunks !== undefined ||
        output.codeSplitting !== undefined
    );
}

/**
 * Client output options that put everything the entry loads up front into one
 * chunk. Left to itself the bundler splits it by which routes share each
 * module, so every page starts with several tiny requests.
 *
 * Yields to an app's own chunking: `manualChunks` is ignored as soon as
 * `codeSplitting` is set.
 */
export function initialChunkOutput(
  userConfig: UserConfig,
  viteVersion: string
) {
  if (!supportsInitialTag(viteVersion) || hasOwnChunking(userConfig)) return {};
  return {
    codeSplitting: {
      groups: [{ name: 'app', tags: ['$initial' as const] }],
    },
  };
}
