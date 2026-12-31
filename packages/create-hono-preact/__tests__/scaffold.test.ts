import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  mkdtempSync,
  rmSync,
  existsSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scaffold } from '../lib/scaffold.mjs';
import { listLayers } from '../lib/layers.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const templatesRoot = resolve(here, '..', 'templates');

let workDir: string;
beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), 'chp-scaffold-'));
});
afterEach(() => rmSync(workDir, { recursive: true, force: true }));

function readPkg(dir: string) {
  return JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
}

/** Recursively list every file under `dir`, as paths relative to `dir`. */
function listAllFiles(dir: string, base = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listAllFiles(full, base));
    } else {
      out.push(full.slice(base.length + 1));
    }
  }
  return out;
}

const version = '1.2.3';
const allFeatures = listLayers(join(templatesRoot, 'feature')).map(
  (f) => f.name
);

describe('scaffold', () => {
  it('cloudflare: writes wrangler.jsonc and cloudflare devDeps, no node deps', async () => {
    const target = join(workDir, 'cf');
    await scaffold(
      target,
      { adapter: 'cloudflare', features: [], pm: 'pnpm', version },
      templatesRoot
    );
    expect(existsSync(join(target, 'wrangler.jsonc'))).toBe(true);
    expect(existsSync(join(target, 'src', 'pages', 'home.tsx'))).toBe(true);
    const pkg = readPkg(target);
    expect(pkg.devDependencies).toHaveProperty('wrangler');
    expect(pkg.devDependencies).not.toHaveProperty('@hono/node-server');
    // Neither names a file the framework generates: the adapter supplies the
    // entry, and the build tells wrangler where its config is.
    expect(pkg.scripts.deploy).toBe('wrangler deploy');
    expect(readFileSync(join(target, 'wrangler.jsonc'), 'utf8')).not.toContain(
      '"main"'
    );
    expect(pkg.dependencies).not.toHaveProperty('hono-preact-ui');
    expect(pkg.name).toBe('cf');
    // The bundled agent recipes verify with `pnpm typecheck`.
    expect(pkg.scripts.typecheck).toBe('tsc --noEmit');
  });

  it('node: writes node devDeps and start script, no wrangler.jsonc', async () => {
    const target = join(workDir, 'nd');
    await scaffold(
      target,
      { adapter: 'node', features: [], pm: 'pnpm', version },
      templatesRoot
    );
    expect(existsSync(join(target, 'wrangler.jsonc'))).toBe(false);
    const pkg = readPkg(target);
    expect(pkg.devDependencies).not.toHaveProperty('wrangler');
    expect(pkg.scripts).toHaveProperty('start');
  });

  it.each([
    ['pnpm', 'pnpm build', true],
    ['npm', 'npm run build', false],
    ['bun', 'bun run build', false],
    ['yarn', 'yarn build', false],
  ] as const)(
    '%s: the README runs scripts with it, and only pnpm gets its config',
    async (pm, build, hasConfig) => {
      for (const adapter of ['node', 'cloudflare']) {
        const target = join(workDir, `${pm}-${adapter}`);
        await scaffold(
          target,
          { adapter, features: [], pm, version },
          templatesRoot
        );
        const readme = readFileSync(join(target, 'README.md'), 'utf8');
        expect(readme).toContain(`\n${build}\n`);
        expect(readme).not.toContain('{{');
        expect(existsSync(join(target, 'pnpm-workspace.yaml'))).toBe(hasConfig);
      }
    }
  );

  it("pins hono-preact to the CLI version's minor", async () => {
    const target = join(workDir, 'pin');
    await scaffold(
      target,
      { adapter: 'node', features: [], pm: 'pnpm', version },
      templatesRoot
    );
    expect(readPkg(target).dependencies['hono-preact']).toBe('^1.2.0');
  });

  // An app's manifest is the app's own: it lists what the app uses, and
  // hono-preact owns the libraries it integrates.
  it.each([
    ['node', []],
    ['cloudflare', ['@cloudflare/vite-plugin', 'wrangler']],
  ] as const)('%s: lists only what the app uses', async (adapter, extra) => {
    const target = join(workDir, `deps-${adapter}`);
    await scaffold(
      target,
      { adapter, features: [], pm: 'pnpm', version },
      templatesRoot
    );
    const pkg = readPkg(target);
    expect(
      Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).sort()
    ).toEqual(
      [...extra, 'hono', 'hono-preact', 'preact', 'typescript', 'vite'].sort()
    );
  });

  it('with ui: adds hono-preact-ui and a Dialog import in home.tsx', async () => {
    const target = join(workDir, 'ui');
    await scaffold(
      target,
      { adapter: 'node', features: ['ui'], pm: 'pnpm', version },
      templatesRoot
    );
    const pkg = readPkg(target);
    expect(pkg.dependencies).toHaveProperty('hono-preact-ui');
    const home = readFileSync(join(target, 'src', 'pages', 'home.tsx'), 'utf8');
    expect(home).toContain("from 'hono-preact-ui'");
    expect(home).toContain('<Dialog.Root>');
  });

  it('without ui: home.tsx has no hono-preact-ui import', async () => {
    const target = join(workDir, 'noui');
    await scaffold(
      target,
      { adapter: 'node', features: [], pm: 'pnpm', version },
      templatesRoot
    );
    const home = readFileSync(join(target, 'src', 'pages', 'home.tsx'), 'utf8');
    expect(home).not.toContain('hono-preact-ui');
  });

  it('substitutes the project name and copies agent guidance', async () => {
    const target = join(workDir, 'my-app');
    await scaffold(
      target,
      { adapter: 'cloudflare', features: [], pm: 'pnpm', version },
      templatesRoot
    );
    expect(readPkg(target).name).toBe('my-app');
    const layout = readFileSync(join(target, 'src', 'Layout.tsx'), 'utf8');
    expect(layout).toContain('defaultTitle="my-app"');
    expect(layout).not.toContain('{{name}}');
    const home = readFileSync(join(target, 'src', 'pages', 'home.tsx'), 'utf8');
    expect(home).not.toContain('{{name}}');
    expect(existsSync(join(target, 'AGENTS.md'))).toBe(true);
    expect(existsSync(join(target, '.gitignore'))).toBe(true);
  });

  it('leaves no literal {{name}} placeholder anywhere in the scaffolded tree', async () => {
    // Substitution is gated on a file-extension allowlist (see
    // SUBSTITUTABLE_EXTENSIONS in lib/template.mjs), so a template file added
    // in an unlisted extension would silently ship the placeholder. Walk
    // every file the scaffolder produces, not just the substitutable ones,
    // to catch that. Turn on every feature so the walk covers the largest
    // file set.
    const target = join(workDir, 'placeholder-check');
    await scaffold(
      target,
      { adapter: 'cloudflare', features: allFeatures, pm: 'pnpm', version },
      templatesRoot
    );
    expect(existsSync(join(target, 'template.json'))).toBe(false);
    const offenders = listAllFiles(target).filter((relPath) =>
      readFileSync(join(target, relPath), 'utf8').includes('{{name')
    );
    expect(offenders).toEqual([]);
  });
});

describe('feature/ui home.tsx parity with base', () => {
  // The UI overlay forks the whole home page (overlays are file-granular), so
  // guard the shared core: if a base edit changes the loader usage or the
  // welcome copy, the UI overlay must be updated to match or this fails.
  it('keeps the base loader usage and welcome copy', () => {
    const baseHome = readFileSync(
      join(templatesRoot, 'base', 'src', 'pages', 'home.tsx'),
      'utf8'
    );
    const uiHome = readFileSync(
      join(templatesRoot, 'feature', 'ui', 'src', 'pages', 'home.tsx'),
      'utf8'
    );
    for (const marker of [
      'serverLoaders.default.View(',
      "HomeView.displayName = 'Home'",
      'export default HomeView;',
      "Welcome to {'{{name}}'}",
    ]) {
      expect(baseHome).toContain(marker);
      expect(uiHome).toContain(marker);
    }
  });
});

describe('base app-config.ts', () => {
  it('starts the app with a time limit, since the framework has no default', () => {
    const file = join(templatesRoot, 'base', 'src', 'app-config.ts');
    expect(readFileSync(file, 'utf8')).toContain(
      'export default defineApp({ use: [timeout(30_000)] })'
    );
  });
});

describe('base routes.ts idioms', () => {
  const routes = readFileSync(
    join(templatesRoot, 'base', 'src', 'routes.ts'),
    'utf8'
  );

  it('relies on .server.ts auto-discovery (no explicit server: wiring)', () => {
    expect(routes).not.toContain('server:');
  });

  it('registers the route tree for typed params and paths', () => {
    expect(routes).toContain('as const');
    expect(routes).toContain('interface RegisteredRoutes');
    // The canonical tree-form registration: derives paths AND subtree
    // patterns from the tree structure (the paths form types subtrees
    // heuristically instead).
    expect(routes).toContain('tree: typeof routeTree');
  });
});
