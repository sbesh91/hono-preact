import * as fs from 'node:fs';
import * as path from 'node:path';

const SOURCE_FILES = {
  layout: 'src/Layout',
  routes: 'src/routes',
  api: 'src/api',
  appConfig: 'src/app-config',
} as const;

const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx'] as const;

/** Registry folder for route-less server modules, relative to the root. */
export const SERVER_DIR = 'src/server';

export type SourceFileName = keyof typeof SOURCE_FILES;

export interface SourceFile {
  /** Every absolute path the lookup accepts, whether or not it exists. */
  candidates: readonly string[];
  /** The one that exists, or `undefined` when none does. */
  resolved: string | undefined;
}

/**
 * Find one of the app's framework files under the Vite root. Two files for one
 * role throw: only one can load, and an app-config that is skipped without a
 * word takes the app's guards with it.
 */
export function findSourceFile(root: string, name: SourceFileName): SourceFile {
  const candidates = EXTENSIONS.map((ext) =>
    path.resolve(root, SOURCE_FILES[name] + ext)
  );
  const found = candidates.filter((file) => fs.existsSync(file));
  if (found.length > 1) {
    throw new Error(
      `[hono-preact] found ${found.map((f) => `'${path.relative(root, f)}'`).join(' and ')} ` +
        `in '${root}'. Keep one of them; the framework loads a single file.`
    );
  }
  return { candidates, resolved: found[0] };
}

/** {@link findSourceFile} for a file the app cannot run without. */
export function requireSourceFile(root: string, name: SourceFileName): string {
  const { resolved } = findSourceFile(root, name);
  if (resolved === undefined) {
    throw new Error(
      `[hono-preact] missing '${SOURCE_FILES[name]}.ts' (or .tsx, .js or .jsx) in '${root}'. ` +
        `Files are found relative to the Vite \`root\`.`
    );
  }
  return resolved;
}
