import type { PackageManager } from './detect-pm.mjs';

export function scaffold(
  targetDir: string,
  options: {
    adapter: string;
    features: string[];
    pm: PackageManager;
    version: string;
  },
  templatesRoot: string
): Promise<void>;
