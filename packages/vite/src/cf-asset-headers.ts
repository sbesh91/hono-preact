// Cloudflare serves static assets with `max-age=0, must-revalidate` unless a
// `_headers` file in the assets directory says otherwise, so a browser
// revalidates every content-hashed chunk on every visit. This writes the
// `_headers` rules that mark the hashed files under /static/ immutable.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { Plugin } from 'vite';

// A build hash in the file name ([name]-[hash].ext, the framework's own chunk
// and asset patterns). Only trusted for files the build emitted: a file from
// the public directory is never treated as hashed, whatever its name.
const HASHED = /-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/;
const IMMUTABLE = 'public, max-age=31536000, immutable';
const REVALIDATE = 'public, max-age=0, must-revalidate';
// Cloudflare rejects a `_headers` file with more rules than this.
const MAX_RULES = 100;

function countRules(headers: string): number {
  return headers.split('\n').filter((line) => /^[^\s#]/.test(line)).length;
}

export type AssetHeadersResult =
  | { text: string }
  | { skipped: 'app-rule' | 'rule-limit' };

/**
 * The `_headers` text for a client build: the app's own file (from its public
 * directory) followed by the framework's caching rules. `staticFiles` are the
 * files under `static/`, relative to it; `publicFiles` are the ones among them
 * that came from the public directory.
 *
 * `/static/*` gets the immutable policy, and each unhashed file is then given
 * the revalidate policy back. `_headers` has no pattern for "has a hash", and
 * the reverse default (one rule per hashed file) would hit the rule limit on
 * any real app. The detach line is required: two rules that set the same
 * header are otherwise joined into one conflicting value. Cloudflare applies
 * rules in byte order of their pattern, so `/static/*` always runs before a
 * `/static/<name>` rule regardless of where either sits in the file.
 *
 * Skips, leaving the app's file alone, when the app already has a rule under
 * `/static/` (it owns that policy) or the result would not fit the rule limit.
 */
export function renderAssetHeaders(
  appHeaders: string,
  staticFiles: readonly string[],
  publicFiles: readonly string[] = []
): AssetHeadersResult {
  if (/^\/static\//m.test(appHeaders)) return { skipped: 'app-rule' };
  const fromPublic = new Set(publicFiles);
  const unhashed = staticFiles
    .filter((f) => fromPublic.has(f) || !HASHED.test(f))
    .sort();
  if (countRules(appHeaders) + 1 + unhashed.length > MAX_RULES) {
    return { skipped: 'rule-limit' };
  }
  const rules = [
    `/static/*\n  Cache-Control: ${IMMUTABLE}`,
    ...unhashed.map(
      (f) => `/static/${f}\n  ! Cache-Control\n  Cache-Control: ${REVALIDATE}`
    ),
  ];
  const prefix = appHeaders.trim() === '' ? '' : appHeaders.trimEnd() + '\n\n';
  return { text: prefix + rules.join('\n\n') + '\n' };
}

const SKIP_REASON = {
  'app-rule': 'the app already has a /static/ rule, so that policy is its own',
  'rule-limit': `the rules would exceed Cloudflare's ${MAX_RULES}-rule limit`,
};

// Files under `dir`, as forward-slash paths relative to it. Empty when `dir`
// does not exist.
async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, {
    recursive: true,
    withFileTypes: true,
  }).catch(() => []);
  return entries
    .filter((e) => e.isFile())
    .map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'));
}

async function readIfPresent(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return '';
  }
}

export function cfAssetHeadersPlugin(): Plugin {
  let publicDir = '';
  return {
    name: 'hono-preact:cf-asset-headers',
    apply: 'build',
    applyToEnvironment: (env) => env.name === 'client',
    configResolved(config) {
      publicDir = config.publicDir;
    },
    writeBundle: {
      // After every other plugin has written, so the directory listing below
      // is the final set of files (public-directory copies included).
      order: 'post',
      async handler(options) {
        if (!options.dir) return;
        const staticFiles = await listFiles(join(options.dir, 'static'));
        const publicFiles = publicDir
          ? await listFiles(join(publicDir, 'static'))
          : [];
        // Read from the public directory, not the out dir: the copy in the
        // out dir may be this plugin's own output from an earlier build.
        const appHeaders = publicDir
          ? await readIfPresent(join(publicDir, '_headers'))
          : '';
        const result = renderAssetHeaders(appHeaders, staticFiles, publicFiles);
        if ('skipped' in result) {
          this.warn(
            `not writing cache rules to _headers: ${SKIP_REASON[result.skipped]}. ` +
              'Hashed chunks keep the default revalidate policy.'
          );
          return;
        }
        await writeFile(join(options.dir, '_headers'), result.text);
      },
    },
  };
}
