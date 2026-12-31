import { describe, it, expect, vi } from 'vitest';
import { serverLoaderValidationPlugin } from '../server-loader-validation.js';
import type { Plugin } from 'vite';

type TransformFn = (code: string, id: string) => void;

function transform(code: string, id: string): { error: string | null } {
  const plugin = serverLoaderValidationPlugin() as Plugin & {
    transform: TransformFn;
  };
  const context = {
    error: vi.fn((msg: string) => {
      throw new Error(msg);
    }),
  };
  try {
    plugin.transform.call(context as any, code, id);
    return { error: null };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

describe('serverLoaderValidationPlugin', () => {
  it('ignores files that are not *.server.* files', () => {
    const { error } = transform('export default function() {}', 'movies.tsx');
    expect(error).toBeNull();
  });

  it('rejects a *.server.* file with only a default export', () => {
    const code = `export default async function serverLoader() { return {}; }`;
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain('may not use a default export');
  });

  it('rejects a *.server.* file with default + serverGuards named export', () => {
    const code = [
      'export default async function serverLoader() { return {}; }',
      'export const serverGuards = [];',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain('may not use a default export');
  });

  it('fails when a *.server.* file has a disallowed named export', () => {
    const code = [
      'export const helper = () => {};',
      'export default async function serverLoader() { return {}; }',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain('found: helper');
  });

  it('disallowed-export error names the correct remediation', () => {
    const code = [
      'export const helper = () => {};',
      'export const serverLoaders = {};',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain(
      'Export loaders via `serverLoaders` and actions via `serverActions`.'
    );
  });

  it('fails when a *.server.* file has neither serverLoaders nor serverActions', () => {
    const code = `export const serverGuards = [];`;
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain(
      "must export at least one of 'serverLoaders', 'serverActions', 'serverRooms', or 'serverSockets'"
    );
  });

  it('fails when a *.server.* file has multiple disallowed named exports', () => {
    const code = [
      'export const helper = () => {};',
      'export const util = () => {};',
      'export const serverLoaders = {};',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain('helper');
    expect(error).toContain('util');
  });

  it('fails when a *.server.* file uses export * from', () => {
    const code = [
      `export * from './helpers.js';`,
      `export default async function serverLoader() { return {}; }`,
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain('export *');
  });

  it('reports both errors when a file has disallowed exports AND neither serverLoaders nor serverActions', () => {
    const code = `export const helper = () => {};`;
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain('found: helper');
    expect(error).toContain(
      "must export at least one of 'serverLoaders', 'serverActions', 'serverRooms', or 'serverSockets'"
    );
  });

  it('rejects a *.server.* file with default + serverActions named export', () => {
    const code = [
      "import { serverRoute } from '@hono-preact/iso';",
      'export const serverActions = {',
      '  create: serverRoute().action(async (_ctx, payload) => ({ ok: true })),',
      '};',
      'export default async function serverLoader() { return {}; }',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain('may not use a default export');
  });

  it('passes a *.server.* file with only serverActions (no default export)', () => {
    const code = [
      "import { serverRoute } from '@hono-preact/iso';",
      'export const serverActions = {',
      '  create: serverRoute().action(async (_ctx, payload) => ({ ok: true })),',
      '};',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toBeNull();
  });

  it('still fails when a *.server.* file has no serverLoaders and no serverActions', () => {
    const code = `export const serverGuards = [];`;
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain(
      "must export at least one of 'serverLoaders', 'serverActions', 'serverRooms', or 'serverSockets'"
    );
  });

  it('rejects a *.server.* file with serverGuards named export (removed from allowlist)', () => {
    const code = [
      'export const serverGuards = [];',
      'export const serverActions = {};',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain('found: serverGuards');
  });

  it('rejects a *.server.* file with pageUse as a named export (no longer recognized)', () => {
    const code = [
      'export const pageUse = [];',
      'export const serverActions = {};',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain('found: pageUse');
  });

  it('error message lists all allowed named exports', () => {
    const code = [
      'export const unauthorized = () => {};',
      'export const serverLoaders = {};',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toContain("'serverActions'");
    expect(error).toContain("'serverLoaders'");
    expect(error).toContain("'serverRooms'");
    expect(error).toContain("'serverSockets'");
    expect(error).not.toContain("'loaderUse'");
    expect(error).not.toContain("'actionUse'");
    expect(error).not.toContain("'pageUse'");
    expect(error).not.toContain("'actionGuards'");
    expect(error).not.toContain("'loader'");
    expect(error).not.toContain("'cache'");
  });

  // pin the iteration order of the allowed-names list against the
  // shared contract. A future reorder of RECOGNIZED_SERVER_EXPORTS that
  // breaks the readable grouping would slip past the unordered toContain
  // assertions.
  it('error message lists the allowed exports in the contract order', () => {
    const code = [
      'export const unauthorized = () => {};',
      'export const serverLoaders = {};',
    ].join('\n');
    const { error } = transform(code, 'movies.server.ts');
    expect(error).toMatch(/'serverActions'.*'serverLoaders'/);
  });

  describe('unrecognized export shape validation', () => {
    it('rejects pageUse = [] as an unrecognized export (not a use-export)', () => {
      const code = [
        'export const pageUse = [];',
        'export const serverLoaders = {};',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toContain('found: pageUse');
    });
  });

  describe('serverLoaders named export', () => {
    it('passes a *.server.* file with only serverLoaders (no default export)', () => {
      const code = [
        "import { serverRoute } from '@hono-preact/iso';",
        'const serverLoader = async () => ({});',
        'export const serverLoaders = { default: serverRoute().loader(serverLoader) };',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toBeNull();
    });

    it('passes a *.server.* file with serverLoaders + serverActions', () => {
      const code = [
        "import { serverRoute } from '@hono-preact/iso';",
        'const serverLoader = async () => ({});',
        'export const serverLoaders = { default: serverRoute().loader(serverLoader) };',
        'export const serverActions = { foo: serverRoute().action(async () => ({ ok: true })) };',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toBeNull();
    });
  });

  describe('serverSockets named export', () => {
    it('passes a *.server.* file with only serverSockets (no default export)', () => {
      const code = [
        "import { serverRoute } from '@hono-preact/iso';",
        'export const serverSockets = { chat: serverRoute().socket({}) };',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toBeNull();
    });
  });

  describe('exhaustive declaration node type handling (#335)', () => {
    it('rejects `export class` in a .server.ts like any unrecognized export', () => {
      const code = [
        'export class Sneaky {}',
        'export const serverLoaders = {};',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toContain('may only export');
      expect(error).toContain('Sneaky');
    });

    it('rejects `export enum` in a .server.ts', () => {
      const code = [
        'export enum Mode { A }',
        'export const serverLoaders = {};',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toContain('may only export');
      expect(error).toContain('Mode');
    });

    it('fails loudly on an unhandled exported declaration node type', () => {
      const code = [
        'export namespace NS { export const x = 1; }',
        'export const serverLoaders = {};',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).not.toBeNull();
      expect(error).toContain('TSModuleDeclaration');
      expect(error).toContain('movies.server.ts');
    });

    it('regression: export function / export const still collect', () => {
      const code = [
        'export function f() {}',
        'export const c = 1;',
        'export const serverLoaders = {};',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toContain('may only export');
      expect(error).toContain('f');
      expect(error).toContain('c');
    });
  });

  describe('legacy loader and cache named exports', () => {
    it('rejects legacy "loader" named export (use serverLoaders instead)', () => {
      const code = [
        'export const serverLoaders = {};',
        'export const loader = serverRoute().loader(serverLoader);',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toContain('found: loader');
    });

    it('rejects "cache" named export', () => {
      const code = [
        'export const serverLoaders = {};',
        "export const cache = createCache('movies-list');",
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toContain('found: cache');
    });

    it('rejects a default export (use serverLoaders instead)', () => {
      const code = [
        'export const serverLoaders = {};',
        'export default async function serverLoader() { return {}; }',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toContain('may not use a default export');
    });
  });

  describe('erased declare-only exports', () => {
    it('accepts `export declare function f(): void` (erased at runtime)', () => {
      const code = [
        'export const serverLoaders = {};',
        'export declare function f(): void;',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toBeNull();
    });

    it('accepts overload signatures (TSDeclareFunction with a real implementation)', () => {
      const code = [
        'export function serverLoaders(x: string): void;',
        'export function serverLoaders(x: number): void;',
        'export function serverLoaders(x: any): void {}',
      ].join('\n');
      const { error } = transform(code, 'movies.server.ts');
      expect(error).toBeNull();
    });
  });
});
