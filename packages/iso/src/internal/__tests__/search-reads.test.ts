import { describe, expect, it } from 'vitest';
import { runRequestScope } from '../../cache.js';
import {
  decodeSearchReads,
  encodeSearchReads,
  sameForReads,
} from '../search-reads.js';
import { SearchReadTracker } from '../search-read-tracker.js';
import {
  setDocumentSearchReads,
  trackDocumentSearch,
  withDocumentReads,
} from '../document-search-reads.js';

const readsOf = (read: (search: Record<string, string>) => unknown) => {
  const tracker = new SearchReadTracker();
  read(tracker.track({ a: '1', b: '2' }));
  return tracker.reads;
};

describe('SearchReadTracker', () => {
  it.each<[string, (s: Record<string, string>) => unknown]>([
    ['a property', (s) => s.a],
    ['destructuring', ({ a }) => a],
    ['in', (s) => 'a' in s],
    ['Object.hasOwn', (s) => Object.hasOwn(s, 'a')],
  ])('records the one name read by %s', (_, read) => {
    expect(readsOf(read)).toEqual(new Set(['a']));
  });

  it('records a name that is absent', () => {
    expect(readsOf((s) => s.missing)).toEqual(new Set(['missing']));
  });

  it.each<[string, (s: Record<string, string>) => unknown]>([
    ['a spread', (s) => ({ ...s })],
    ['a rest pattern', ({ a: _a, ...rest }) => rest],
    ['Object.keys', (s) => Object.keys(s)],
    ['JSON.stringify', (s) => JSON.stringify(s)],
    ['URLSearchParams', (s) => new URLSearchParams(s)],
  ])('records every param for %s', (_, read) => {
    expect(readsOf(read)).toBe('*');
  });

  it('records nothing when nothing is read', () => {
    expect(readsOf(() => {})).toEqual(new Set());
  });
});

describe('the wire form', () => {
  it.each([
    [new Set<string>()],
    [new Set(['page', 'a,b', 'ü&='])],
    ['*' as const],
  ])('round-trips %o', (reads) => {
    const encoded = encodeSearchReads(reads);
    // Header values are limited to visible ASCII.
    expect(encoded).toMatch(/^[\x21-\x7e]*$/);
    expect(decodeSearchReads(encoded)).toEqual(reads);
  });

  it('treats absent reads as every param', () => {
    expect(decodeSearchReads(null)).toBe('*');
    expect(decodeSearchReads(undefined)).toBe('*');
  });

  it('falls back to every param for names it cannot send', () => {
    expect(encodeSearchReads(new Set(['\ud800']))).toBe('*');
    expect(encodeSearchReads(new Set(['x'.repeat(2000)]))).toBe('*');
  });
});

describe('sameForReads', () => {
  const at = (path: string, searchParams: Record<string, string>) => ({
    path,
    pathParams: {},
    searchParams,
  });

  it('compares the path and the params that were read', () => {
    const reads = new Set(['a']);
    const from = at('/x', { a: '1' });
    expect(sameForReads(reads, from, at('/x', { a: '1', b: '2' }))).toBe(true);
    expect(sameForReads(reads, from, at('/x', { a: '2' }))).toBe(false);
    expect(sameForReads(reads, from, at('/x', {}))).toBe(false);
    expect(sameForReads(reads, from, at('/y', { a: '1' }))).toBe(false);
  });

  it('compares every param, in any order, for `*`', () => {
    const from = at('/x', { a: '1', b: '2' });
    expect(sameForReads('*', from, at('/x', { b: '2', a: '1' }))).toBe(true);
    expect(sameForReads('*', from, at('/x', { a: '1' }))).toBe(false);
    expect(sameForReads('*', at('/x', { a: '1' }), from)).toBe(false);
  });
});

describe('document reads', () => {
  it('are added to every loader in the same request only', async () => {
    await runRequestScope(async () => {
      setDocumentSearchReads(new SearchReadTracker());
      void trackDocumentSearch({ team: 'a' }).team;
      expect(withDocumentReads(new Set(['page']))).toEqual(
        new Set(['team', 'page'])
      );
      expect(withDocumentReads('*')).toBe('*');
    });
    await runRequestScope(async () => {
      expect(withDocumentReads(new Set(['page']))).toEqual(new Set(['page']));
    });
  });
});
