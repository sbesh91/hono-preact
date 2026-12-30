import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * List the choices a template folder offers: one per subfolder, named after it
 * and labelled by its `template.json`.
 *
 * @param {string} dir absolute path to templates/adapter or templates/feature
 * @returns {import('./layers.mjs').Layer[]}
 */
export function listLayers(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => {
      const manifest = readFileSync(join(dir, name, 'template.json'), 'utf8');
      return { name, label: JSON.parse(manifest).label };
    });
}
