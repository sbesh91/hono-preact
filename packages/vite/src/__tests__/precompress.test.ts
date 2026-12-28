import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { precompress } from '../precompress.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hono-preact-precompress-'));
  fs.mkdirSync(path.join(dir, 'static'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const write = (name: string, body: string | Buffer): void =>
  fs.writeFileSync(path.join(dir, name), body);
const files = (): string[] =>
  (fs.readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => f !== 'static')
    .sort();

describe('precompress', () => {
  it('writes .br and .gz copies that decompress to the original', async () => {
    const source = 'export const x = "hello";\n'.repeat(200);
    write('static/app.js', source);
    await precompress(dir, ['static/app.js']);
    const br = fs.readFileSync(path.join(dir, 'static/app.js.br'));
    const gz = fs.readFileSync(path.join(dir, 'static/app.js.gz'));
    expect(brotliDecompressSync(br).toString()).toBe(source);
    expect(gunzipSync(gz).toString()).toBe(source);
    expect(br.length).toBeLessThan(source.length / 10);
  });

  it('removes stale copies when a file drops below the size threshold', async () => {
    write('llms.txt', 'docs '.repeat(500));
    await precompress(dir, ['llms.txt']);
    write('llms.txt', 'short');
    await precompress(dir, ['llms.txt']);
    expect(files()).toEqual(['llms.txt']);
  });

  it('skips small files and formats that are already compressed', async () => {
    write('static/tiny.js', 'x');
    write('static/photo.png', Buffer.alloc(5000, 1));
    write('llms.txt', 'docs '.repeat(500));
    await precompress(dir, ['static/tiny.js', 'static/photo.png', 'llms.txt']);
    expect(files()).toEqual([
      'llms.txt',
      'llms.txt.br',
      'llms.txt.gz',
      'static/photo.png',
      'static/tiny.js',
    ]);
  });
});
