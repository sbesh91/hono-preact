import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { findSourceFile, requireSourceFile } from '../source-files.js';

describe('source files', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'hp-source-files-'));
    fs.mkdirSync(path.join(root, 'src'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const write = (file: string) => {
    const abs = path.join(root, 'src', file);
    fs.writeFileSync(abs, '');
    return abs;
  };

  it.each(['ts', 'tsx', 'js', 'jsx'])('finds app-config.%s', (ext) => {
    const abs = write(`app-config.${ext}`);
    expect(findSourceFile(root, 'appConfig').resolved).toBe(abs);
  });

  it('reports an absent file with every name it looked for', () => {
    const file = findSourceFile(root, 'api');
    expect(file.resolved).toBeUndefined();
    expect(file.candidates.map((c) => path.basename(c))).toEqual([
      'api.ts',
      'api.tsx',
      'api.js',
      'api.jsx',
    ]);
  });

  it('refuses two files for one role, since one would be ignored', () => {
    write('app-config.ts');
    write('app-config.js');
    expect(() => findSourceFile(root, 'appConfig')).toThrow(
      /app-config\.ts.*app-config\.js/
    );
  });

  it('names the file and the root when a required file is missing', () => {
    expect(() => requireSourceFile(root, 'routes')).toThrow(
      /src\/routes\.ts.*\.tsx, \.js or \.jsx/
    );
    expect(() => requireSourceFile(root, 'routes')).toThrow(root);
    const abs = write('routes.js');
    expect(requireSourceFile(root, 'routes')).toBe(abs);
  });
});
