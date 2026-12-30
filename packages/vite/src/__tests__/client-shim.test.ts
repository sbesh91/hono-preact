import { describe, it, expect } from 'vitest';
import { clientShimPlugin } from '../client-shim.js';

type ApplyFn = (
  _: unknown,
  env: { command: string; mode: string }
) => boolean | undefined;

type ShimPlugin = ReturnType<typeof clientShimPlugin> & {
  apply?: ApplyFn;
  configResolved: (config: { root: string; isProduction: boolean }) => void;
  resolveId: (id: string) => string | undefined;
  load: (id: string) => string | undefined;
  transform: (
    code: string,
    id: string
  ) => { code: string; map: null } | undefined;
};

function makePlugin(): ShimPlugin {
  const plugin = clientShimPlugin() as ShimPlugin;
  plugin.configResolved({ root: '/repo', isProduction: true });
  return plugin;
}

describe('clientShimPlugin', () => {
  it('runs in dev (serve) and in builds', () => {
    const apply = (clientShimPlugin() as ShimPlugin).apply!;
    expect(apply({}, { command: 'serve', mode: 'development' })).toBe(true);
    expect(apply({}, { command: 'build', mode: 'production' })).toBe(true);
  });

  it('resolves the virtual id to a private resolved id', () => {
    const plugin = makePlugin();
    const resolved = plugin.resolveId('virtual:hono-preact/client-shim');
    expect(resolved).toBeDefined();
    expect(resolved!.startsWith('\0')).toBe(true);
    expect(plugin.resolveId('not-the-virtual')).toBeUndefined();
  });

  it('loads the shim source when isProduction is true with NODE_ENV=production', () => {
    const plugin = makePlugin();
    const resolved = plugin.resolveId('virtual:hono-preact/client-shim')!;
    const source = plugin.load(resolved);
    expect(source).toContain('globalThis.process ??=');
    expect(source).toContain('"production"');
  });

  it('loads the shim source with NODE_ENV=development when not production', () => {
    const plugin = clientShimPlugin() as ShimPlugin;
    plugin.configResolved({ root: '/repo', isProduction: false });
    const resolved = plugin.resolveId('virtual:hono-preact/client-shim')!;
    const source = plugin.load(resolved);
    expect(source).toContain('"development"');
  });

  it('does not transform unrelated modules', () => {
    const plugin = makePlugin();
    const result = plugin.transform('// other', '/repo/src/iso.tsx');
    expect(result).toBeUndefined();
  });
});

describe('clientShimPlugin apply gate', () => {
  it('applies during serve', () => {
    const p = clientShimPlugin();
    const apply = p.apply as Function;
    expect(apply({}, { command: 'serve', mode: 'development' })).toBe(true);
  });

  it('applies during a unified build (no client mode)', () => {
    const p = clientShimPlugin();
    const apply = p.apply as Function;
    expect(apply({}, { command: 'build', mode: 'production' })).toBe(true);
  });
});

describe('clientShimPlugin virtual client entry', () => {
  it('injects the shim into the resolved virtual client entry id', () => {
    const plugin = clientShimPlugin();
    (
      plugin as {
        configResolved?: (c: { root: string; isProduction: boolean }) => void;
      }
    ).configResolved?.({
      root: '/proj',
      isProduction: false,
    });

    const result = (
      plugin as {
        transform?: (code: string, id: string) => { code: string } | undefined;
      }
    ).transform?.('console.log("client");', '\0virtual:hono-preact/client');

    expect(result).toBeDefined();
    expect(result?.code).toContain(`import 'virtual:hono-preact/client-shim';`);
    expect(result?.code).toContain('console.log("client");');
  });
});
