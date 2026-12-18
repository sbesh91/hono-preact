import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const brotli = promisify(brotliCompress);
const gz = promisify(gzip);

// Text formats only: images, fonts and video are already compressed.
const COMPRESSIBLE = /\.(?:js|css|json|svg|txt|html|xml|md|wasm)$/;
// Below this a compressed copy saves less than its own response headers.
const MIN_BYTES = 1024;

/**
 * Write a `.br` and a `.gz` copy next to each compressible file, for
 * `serveStatic({ precompressed: true })` to pick by `Accept-Encoding`. Reads
 * the files back from disk so the copies match the bytes that were written.
 */
export async function precompress(
  dir: string,
  fileNames: readonly string[]
): Promise<void> {
  await Promise.all(
    fileNames
      .filter((name) => COMPRESSIBLE.test(name))
      .map(async (name) => {
        const file = join(dir, name);
        const source = await readFile(file);
        if (source.length < MIN_BYTES) {
          // With `emptyOutDir: false` an earlier, larger build may have left
          // copies behind, and the server would prefer them to this file.
          await Promise.all([
            rm(file + '.br', { force: true }),
            rm(file + '.gz', { force: true }),
          ]);
          return;
        }
        const [br, gzipped] = await Promise.all([
          brotli(source, {
            params: {
              [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY,
              [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
            },
          }),
          gz(source, { level: constants.Z_BEST_COMPRESSION }),
        ]);
        await Promise.all([
          writeFile(file + '.br', br),
          writeFile(file + '.gz', gzipped),
        ]);
      })
  );
}
