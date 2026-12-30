import { join, basename } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import {
  copyTreeExcept,
  composePackageJson,
  deepMerge,
  renameDotfiles,
  substituteName,
  copyAgentGuidance,
} from './template.mjs';

/**
 * Compose a project from the base template plus the chosen adapter and feature
 * overlays. Files copy with last-write-wins overlay semantics, except
 * package.json, which is produced by deep-merging the per-overlay fragments, and
 * template.json, which describes the overlay to the CLI.
 *
 * @param {string} targetDir absolute destination
 * @param {{ adapter: string, features: string[], version: string }} options
 *   `version` is the CLI's own; `hono-preact` always releases with the same one
 * @param {string} templatesRoot absolute path to templates/
 */
export async function scaffold(targetDir, options, templatesRoot) {
  const overlayDirs = [
    join(templatesRoot, 'base'),
    join(templatesRoot, 'adapter', options.adapter),
    ...options.features.map((name) => join(templatesRoot, 'feature', name)),
  ];

  await mkdir(targetDir, { recursive: true });

  for (const dir of overlayDirs) {
    await copyTreeExcept(dir, targetDir, ['package.json', 'template.json']);
  }

  const name = basename(targetDir);
  const [major, minor] = options.version.split('.');
  // Set the package name STRUCTURALLY (not via the later textual {{name}}
  // substitution) so JSON.stringify escapes it. This is defense-in-depth behind
  // the slug validation in resolve.mjs: even a name that slipped the validator
  // cannot break out of the JSON string to inject a sibling `scripts` key.
  const pkg = deepMerge(
    await composePackageJson(
      overlayDirs.map((dir) => join(dir, 'package.json'))
    ),
    { name, dependencies: { 'hono-preact': `^${major}.${minor}.0` } }
  );
  await writeFile(
    join(targetDir, 'package.json'),
    JSON.stringify(pkg, null, 2) + '\n'
  );

  await renameDotfiles(targetDir);
  await substituteName(targetDir, name);
  await copyAgentGuidance(join(templatesRoot, 'agents'), targetDir, {
    force: true,
  });
}
