import { describe, it, expect } from 'vitest';
import { parseArgs as parse } from '../lib/args.mjs';

const layers = {
  adapters: [
    { name: 'cloudflare', label: 'Cloudflare Workers' },
    { name: 'node', label: 'Node server' },
  ],
  features: [
    { name: 'pwa', label: 'Installable app' },
    { name: 'ui', label: 'UI components' },
  ],
};
const parseArgs = (argv: string[]) => parse(argv, layers);

describe('parseArgs', () => {
  it('parses a bare positional target dir with undefined optionals', () => {
    expect(parseArgs(['my-app'])).toEqual({
      kind: 'scaffold',
      targetDir: 'my-app',
      adapter: undefined,
      features: undefined,
      install: undefined,
      git: undefined,
      yes: false,
      hints: true,
    });
  });

  it('accepts --adapter node (space form)', () => {
    expect(parseArgs(['my-app', '--adapter', 'node']).adapter).toBe('node');
  });

  it('accepts --adapter=cloudflare (equals form)', () => {
    expect(parseArgs(['my-app', '--adapter=cloudflare']).adapter).toBe(
      'cloudflare'
    );
  });

  it('accepts --adapter=node (equals form, node value)', () => {
    expect(parseArgs(['my-app', '--adapter=node']).adapter).toBe('node');
  });

  it('returns kind=help for -h', () => {
    expect(parseArgs(['-h'])).toEqual({ kind: 'help' });
  });

  it('flags can appear before the target dir', () => {
    const r = parseArgs(['--adapter=node', '--no-install', 'my-app']);
    expect(r).toMatchObject({
      kind: 'scaffold',
      targetDir: 'my-app',
      adapter: 'node',
      install: false,
    });
  });

  it('rejects an unknown adapter', () => {
    const r = parseArgs(['my-app', '--adapter=deno']);
    expect(r.kind).toBe('error');
    if (r.kind === 'error') {
      expect(r.message).toMatch(/unknown adapter.*deno/i);
    }
  });

  it('rejects --adapter with a missing value', () => {
    const atEnd = parseArgs(['my-app', '--adapter']);
    expect(atEnd.kind).toBe('error');
    if (atEnd.kind === 'error') {
      expect(atEnd.message).toMatch(/requires a value/i);
    }
    const beforeFlag = parseArgs(['my-app', '--adapter', '--no-git']);
    expect(beforeFlag.kind).toBe('error');
    if (beforeFlag.kind === 'error') {
      expect(beforeFlag.message).toMatch(/requires a value/i);
    }
  });

  it('--with collects features, in both forms, once each', () => {
    expect(parseArgs(['a', '--with', 'ui']).features).toEqual(['ui']);
    expect(
      parseArgs(['a', '--with=ui', '--with', 'pwa', '--with=ui']).features
    ).toEqual(['ui', 'pwa']);
    expect(parseArgs(['a']).features).toBe(undefined);
  });

  it('rejects an unknown feature and a missing one, listing the choices', () => {
    expect(parseArgs(['a', '--with=nope'])).toEqual({
      kind: 'error',
      message: 'unknown feature: nope (expected pwa, ui)',
    });
    for (const argv of [['--with'], ['--with='], ['--with', '--no-git']]) {
      expect(parseArgs(['a', ...argv])).toEqual({
        kind: 'error',
        message: '--with requires a value (pwa, ui)',
      });
    }
  });

  it('--no-install / --no-git set those false; otherwise undefined', () => {
    expect(parseArgs(['a', '--no-install']).install).toBe(false);
    expect(parseArgs(['a', '--no-git']).git).toBe(false);
    expect(parseArgs(['a']).install).toBe(undefined);
    expect(parseArgs(['a']).git).toBe(undefined);
  });

  it('-y / --yes set yes; --no-hints turns hints off', () => {
    expect(parseArgs(['a', '-y']).yes).toBe(true);
    expect(parseArgs(['a', '--yes']).yes).toBe(true);
    expect(parseArgs(['a', '--no-hints']).hints).toBe(false);
  });

  it('still returns help/version', () => {
    expect(parseArgs(['--help'])).toEqual({ kind: 'help' });
    expect(parseArgs(['-v'])).toEqual({ kind: 'version' });
  });

  it('rejects unknown flags and extra positionals', () => {
    const flag = parseArgs(['a', '--bogus']);
    expect(flag.kind).toBe('error');
    if (flag.kind === 'error') {
      expect(flag.message).toMatch(/unknown flag.*--bogus/i);
    }
    const positional = parseArgs(['a', 'b']);
    expect(positional.kind).toBe('error');
    if (positional.kind === 'error') {
      expect(positional.message).toMatch(/unexpected/i);
    }
  });
});

describe('parseArgs — add-agents', () => {
  it('parses add-agents with no flags', () => {
    expect(parseArgs(['add-agents'])).toEqual({
      kind: 'add-agents',
      force: false,
    });
  });
  it('parses add-agents --force', () => {
    expect(parseArgs(['add-agents', '--force'])).toEqual({
      kind: 'add-agents',
      force: true,
    });
  });
  it('rejects an unknown add-agents flag', () => {
    expect(parseArgs(['add-agents', '--bogus'])).toEqual({
      kind: 'error',
      message: 'unknown flag: --bogus',
    });
  });
});
