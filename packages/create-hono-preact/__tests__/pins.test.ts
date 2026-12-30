import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const readPkg = (rel: string) =>
  JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));

describe('versions a generated app pins', () => {
  // The CLI writes its own version as the hono-preact pin.
  it('create-hono-preact has the version of hono-preact', () => {
    expect(readPkg('../package.json').version).toBe(
      readPkg('../../hono-preact/package.json').version
    );
  });

  it('the ui feature pins the current hono-preact-ui minor', () => {
    const [major, minor] = readPkg('../../ui/package.json').version.split('.');
    const { dependencies } = readPkg('../templates/feature/ui/package.json');
    expect(dependencies['hono-preact-ui']).toBe(`^${major}.${minor}.0`);
  });
});
