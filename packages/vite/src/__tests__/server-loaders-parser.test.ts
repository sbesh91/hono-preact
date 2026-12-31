import { describe, it, expect } from 'vitest';
import { parse } from '@babel/parser';
import type { Program } from '@babel/types';
import {
  parseServerLoaders,
  readCacheKeyParamsOption,
} from '../server-loaders-parser.js';
import { BABEL_PARSER_PLUGINS } from '../parser-options.js';

function parseProgram(code: string): Program {
  return parse(code, {
    sourceType: 'module',
    plugins: BABEL_PARSER_PLUGINS,
    errorRecovery: true,
  }).program;
}

describe('parseServerLoaders', () => {
  it('happy path: returns one entry per loader property', () => {
    const program = parseProgram(`
      export const serverLoaders = {
        summary: serverRoute().loader(async () => ({})),
        cast: serverRoute().loader(async () => [], { cacheKeyParams: '*' }),
      };
    `);
    const entries = parseServerLoaders(program);
    expect(entries).toHaveLength(2);
    expect(entries[0].name).toBe('summary');
    expect(entries[0].call.type).toBe('CallExpression');
    expect(entries[0].optsArg).toBeNull();
    expect(entries[1].name).toBe('cast');
    expect(entries[1].optsArg).not.toBeNull();
    expect(entries[1].optsArg?.type).toBe('ObjectExpression');
  });

  it('returns [] when serverLoaders is absent', () => {
    const program = parseProgram(`
      export const loader = serverRoute().loader(async () => ({}));
    `);
    expect(parseServerLoaders(program)).toEqual([]);
  });

  it('returns [] when serverLoaders is an empty object', () => {
    const program = parseProgram(`
      export const serverLoaders = {};
    `);
    expect(parseServerLoaders(program)).toEqual([]);
  });

  it('skips spread elements in serverLoaders', () => {
    const program = parseProgram(`
      export const serverLoaders = {
        ...extra,
        valid: serverRoute().loader(async () => ({})),
      };
    `);
    const entries = parseServerLoaders(program);
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('valid');
  });

  it('accepts string-literal (hyphenated) keys, mirroring serverActions', () => {
    const program = parseProgram(`
      export const serverLoaders = {
        "string-key": serverRoute().loader(async () => ({})),
        valid: serverRoute().loader(async () => ({})),
      };
    `);
    const entries = parseServerLoaders(program);
    expect(entries).toHaveLength(2);
    expect(entries[0].name).toBe('string-key');
    expect(entries[1].name).toBe('valid');
  });

  it('skips properties with non-Identifier, non-string-literal keys (numeric)', () => {
    const program = parseProgram(`
      export const serverLoaders = {
        1: serverRoute().loader(async () => ({})),
        valid: serverRoute().loader(async () => ({})),
      };
    `);
    const entries = parseServerLoaders(program);
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('valid');
  });

  it('skips properties whose value is not a CallExpression', () => {
    const program = parseProgram(`
      export const serverLoaders = {
        notACall: someValue,
        valid: serverRoute().loader(async () => ({})),
      };
    `);
    const entries = parseServerLoaders(program);
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('valid');
  });

  it('skips call expressions that are not a .loader(...) member call', () => {
    const program = parseProgram(`
      export const serverLoaders = {
        wrong: otherFn(async () => ({})),
        valid: serverRoute().loader(async () => ({})),
      };
    `);
    const entries = parseServerLoaders(program);
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('valid');
  });

  it('a loader with no opts has optsArg === null', () => {
    const program = parseProgram(`
      export const serverLoaders = {
        x: serverRoute().loader(async () => ({})),
      };
    `);
    const [entry] = parseServerLoaders(program);
    expect(entry.optsArg).toBeNull();
  });

  it('a loader with non-ObjectExpression second arg has optsArg === null', () => {
    const program = parseProgram(`
      export const serverLoaders = {
        x: serverRoute().loader(async () => ({}), someVar),
      };
    `);
    const [entry] = parseServerLoaders(program);
    expect(entry.optsArg).toBeNull();
  });

  it('recognizes serverRoute().loader(...) factory calls', () => {
    const program = parseProgram(`
      const route = serverRoute('/things/:id');
      export const serverLoaders = {
        a: route.loader(async () => ({})),
        b: route.loader(async () => ({}), { cacheKeyParams: ['q'] }),
      };
    `);
    const entries = parseServerLoaders(program);
    expect(entries).toHaveLength(2);
    expect(entries[0].name).toBe('a');
    expect(entries[0].optsArg).toBeNull();
    expect(entries[1].name).toBe('b');
    expect(entries[1].optsArg?.type).toBe('ObjectExpression');
  });

  // `routeBound` makes the client refuse a loader consumed with no location, so
  // it must be false exactly when `serverRoute` received no pattern.
  it.each([
    ["serverRoute('/x').loader(fn)", true],
    ['serverRoute().loader(fn)', false],
    ['bound.loader(fn)', true],
    ['routeless.loader(fn)', false],
    ['imported.loader(fn)', true],
  ])('routeBound of %s is %s', (call, expected) => {
    const program = parseProgram(`
      import { imported } from './binder';
      const bound = serverRoute('/x');
      const routeless = serverRoute();
      export const serverLoaders = { x: ${call} };
    `);
    expect(parseServerLoaders(program)[0].routeBound).toBe(expected);
  });

  it('ignores a sibling loaderUse export', () => {
    const program = parseProgram(`
      export const loaderUse = [];
      export const serverLoaders = {
        x: serverRoute().loader(async () => ({})),
      };
    `);
    const entries = parseServerLoaders(program);
    expect(entries).toHaveLength(1);
    expect(entries[0].name).toBe('x');
  });
});

describe('readCacheKeyParamsOption', () => {
  function optsFrom(code: string) {
    const program = parseProgram(`
      export const serverLoaders = { x: serverRoute().loader(fn, ${code}) };
    `);
    const [entry] = parseServerLoaders(program);
    return entry.optsArg!;
  }

  it('returns string[] for array of string literals', () => {
    const opts = optsFrom(`{ cacheKeyParams: ['genre', 'id'] }`);
    expect(readCacheKeyParamsOption(opts)).toEqual(['genre', 'id']);
  });

  it("returns '*' for the wildcard string literal", () => {
    const opts = optsFrom(`{ cacheKeyParams: '*' }`);
    expect(readCacheKeyParamsOption(opts)).toBe('*');
  });

  it('returns undefined when params is absent', () => {
    const opts = optsFrom(`{ cache: true }`);
    expect(readCacheKeyParamsOption(opts)).toBeUndefined();
  });

  it('returns undefined for an unsupported params shape (non-wildcard string)', () => {
    const opts = optsFrom(`{ cacheKeyParams: 'something' }`);
    expect(readCacheKeyParamsOption(opts)).toBeUndefined();
  });

  it('returns undefined for an empty array', () => {
    const opts = optsFrom(`{ cacheKeyParams: [] }`);
    expect(readCacheKeyParamsOption(opts)).toBeUndefined();
  });
});
