export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';

export function detectPackageManager(
  env: Record<string, string | undefined>
): PackageManager;

export function runPrefix(pm: PackageManager): string;
