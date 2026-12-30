/**
 * Read `npm_config_user_agent` to pick a package manager. Falls back to pnpm.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {import('./detect-pm.mjs').PackageManager}
 */
export function detectPackageManager(env) {
  const ua = env.npm_config_user_agent ?? '';
  if (ua.startsWith('npm/')) return 'npm';
  if (ua.startsWith('pnpm/')) return 'pnpm';
  if (ua.startsWith('yarn/')) return 'yarn';
  if (ua.startsWith('bun/')) return 'bun';
  return 'pnpm';
}

/**
 * What goes before a script name to run it. `npm build` and `bun build` are the
 * tools' own commands, so those two need `run`.
 *
 * @param {import('./detect-pm.mjs').PackageManager} pm
 */
export function runPrefix(pm) {
  return pm === 'npm' || pm === 'bun' ? `${pm} run` : pm;
}
