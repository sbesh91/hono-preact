import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { firstDifference, generateReport } from '../api-report.mjs';

const FILES = {
  'package.json': JSON.stringify({
    name: 'fixture',
    type: 'module',
    exports: {
      '.': { types: './dist/index.d.ts', import: './dist/index.js' },
      './internal': { types: './dist/internal.d.ts' },
    },
  }),
  'dist/index.d.ts': `
/** A doc comment. */
export declare const limit: number;
export declare function parse(input: string): string;
export declare function parse(input: number): number;
export { dep } from 'some-dep';
export { open as openDialog } from './open.js';
`,
  'dist/open.d.ts': `
import type { Deep } from './deep.js';
interface OpenOptions { deep: Deep }
export declare function open(o: OpenOptions): void;
`,
  'dist/deep.d.ts': `export interface Deep { deepField: string }`,
  'dist/internal.d.ts': `export declare const secret: string;`,
  'dist/box.d.ts': `
import type { Deep } from './deep.js';
export interface BoxRootProps { deep: Deep }
export declare function BoxRoot(props: BoxRootProps): void;
`,
  'dist/box-parts.d.ts': `export { BoxRoot as Root, type BoxRootProps as RootProps } from './box.js';`,
  'node_modules/some-dep/package.json': JSON.stringify({
    name: 'some-dep',
    types: './index.d.ts',
  }),
  'node_modules/some-dep/index.d.ts': `export declare const dep: { depBody: string };`,
};

function writeFixture(files) {
  const dir = mkdtempSync(join(tmpdir(), 'api-report-'));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

function reportWith(index) {
  const dir = writeFixture({ ...FILES, 'dist/index.d.ts': index });
  try {
    return generateReport(dir);
  } finally {
    rmSync(dir, { recursive: true });
  }
}

// Each report is a TypeScript compile, which is slow on CI under coverage.
describe('generateReport', { timeout: 60_000 }, () => {
  let dir;
  let noDist;
  let report;

  beforeAll(() => {
    dir = writeFixture(FILES);
    noDist = writeFixture({ 'package.json': FILES['package.json'] });
    report = generateReport(dir);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true });
    rmSync(noDist, { recursive: true });
  });

  it('sorts exports by name, whatever order the barrel lists them in', () => {
    const [entry] = report.split('## Reachable, not exported');
    expect(entry.match(/^### .*/gm)).toEqual([
      '### dep',
      '### limit',
      '### openDialog',
      '### parse',
    ]);
  });

  it('prints each overload', () => {
    expect(report.match(/function parse\(/g)).toHaveLength(2);
  });

  it('prints a value with its type', () => {
    expect(report).toContain('const limit: number');
  });

  it('names a dependency re-export without its body', () => {
    expect(report).toContain("dep (re-export from 'some-dep')");
    expect(report).not.toContain('depBody');
  });

  it('heads a renamed export with its public name', () => {
    expect(report).toContain('### openDialog');
  });

  it('lists unexported types reached through any number of hops', () => {
    const tail = report.split('## Reachable, not exported')[1];
    expect(tail).toContain('interface OpenOptions');
    expect(tail).toContain('deepField');
  });

  it('lists the members of a namespace export under dotted names', () => {
    const [entry, tail] = reportWith(
      `export * as Box from './box-parts.js';`
    ).split('## Reachable, not exported');
    expect(entry.match(/^### .*/gm)).toEqual([
      '### Box.Root',
      '### Box.RootProps',
    ]);
    expect(entry).toContain('function BoxRoot(props: BoxRootProps): void');
    expect(tail).toContain('### Deep');
    expect(tail).not.toContain('### BoxRootProps');
  });

  it('omits internal entry points', () => {
    expect(report).not.toContain('secret');
  });

  it('strips doc comments', () => {
    expect(report).not.toContain('A doc comment');
  });

  it('is stable across runs', () => {
    expect(generateReport(dir)).toBe(report);
  });

  it('errors with the build command when dist is missing', () => {
    expect(() => generateReport(noDist)).toThrow(/build/);
  });

  it('names the original of a renamed dependency re-export', () => {
    expect(reportWith("export { dep as other } from 'some-dep';")).toContain(
      "other (re-export of dep from 'some-dep')"
    );
  });

  it('marks a value that is exported as a type only', () => {
    const own = reportWith("export type { open } from './open.js';");
    expect(own).toContain('### open (type only)');
    const dep = reportWith("export type { dep } from 'some-dep';");
    expect(dep).toContain('### dep (type only)');
    const viaImport = reportWith(
      "import type { open } from './open.js';\nexport { open };"
    );
    expect(viaImport).toContain('### open (type only)');
  });

  it('does not mark an interface, which has no value to lose', () => {
    expect(reportWith("export type { Deep } from './deep.js';")).toContain(
      '### Deep\n'
    );
  });

  it('errors on a type-only star export, which it cannot mark', () => {
    expect(() => reportWith("export type * from './open.js';")).toThrow(
      /Name the exports/
    );
  });

  it('errors on a star export of a dependency, which hides its names', () => {
    expect(() => reportWith("export * from 'some-dep';")).toThrow(
      /Name the exports/
    );
  });

  it('errors when the built types do not resolve', () => {
    expect(() => reportWith("export * from './missing.js';")).toThrow(
      /missing\.js[\s\S]*build/i
    );
  });

  it('changes when a signature changes', () => {
    const changed = writeFixture({
      ...FILES,
      'dist/deep.d.ts': `export interface Deep { deepField: number }`,
    });
    const diff = firstDifference(report, generateReport(changed));
    rmSync(changed, { recursive: true });
    expect(diff?.fresh).toContain('deepField: number');
  });
});

describe('firstDifference', () => {
  it('reports the first differing line', () => {
    expect(firstDifference('a\nb', 'a\nc')).toEqual({
      line: 2,
      committed: 'b',
      fresh: 'c',
    });
  });

  it('is null for equal text', () => {
    expect(firstDifference('a', 'a')).toBeNull();
  });

  it('reports a line only one side has', () => {
    expect(firstDifference('a', 'a\nb')).toEqual({
      line: 2,
      committed: '',
      fresh: 'b',
    });
  });
});
