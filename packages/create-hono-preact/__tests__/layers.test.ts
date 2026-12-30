import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listLayers } from '../lib/layers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const templates = resolve(here, '..', 'templates');

describe('listLayers', () => {
  it('names each adapter and feature after its folder, with its label', () => {
    expect(listLayers(join(templates, 'adapter'))).toEqual([
      { name: 'cloudflare', label: 'Cloudflare Workers' },
      { name: 'node', label: 'Node server' },
    ]);
    expect(listLayers(join(templates, 'feature'))).toEqual([
      { name: 'ui', label: 'hono-preact-ui components' },
    ]);
  });
});

describe('features compose', () => {
  // A file shipped by two features would silently keep only the last one, so
  // disjoint files are what lets any set of features combine untested.
  it('no two features ship the same file', () => {
    const files = listLayers(join(templates, 'feature')).flatMap(({ name }) =>
      readdirSync(join(templates, 'feature', name), {
        recursive: true,
        encoding: 'utf8',
        withFileTypes: true,
      })
        .filter((e) => e.isFile())
        .map((e) =>
          relative(join(templates, 'feature', name), join(e.parentPath, e.name))
        )
        .filter((f) => f !== 'package.json' && f !== 'template.json')
    );
    expect(files.filter((f, i) => files.indexOf(f) !== i)).toEqual([]);
  });
});
