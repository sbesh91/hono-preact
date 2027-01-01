// @vitest-environment happy-dom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  getPreloadedDeny,
  getPreloadedReads,
  deletePreloadedData,
  deletePreloadedDeny,
} from '../preload.js';

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('getPreloadedDeny', () => {
  it('reads a present deny marker', () => {
    const el = document.createElement('section');
    el.id = 'L1';
    el.dataset.loaderDeny = JSON.stringify({ message: 'nope' });
    document.body.appendChild(el);
    expect(getPreloadedDeny('L1')).toEqual({ present: true, message: 'nope' });
  });

  it('reads the limit when the loader timed out', () => {
    const el = document.createElement('section');
    el.id = 'L5';
    el.dataset.loaderDeny = JSON.stringify({ message: 'm', timeoutMs: 40 });
    document.body.appendChild(el);
    expect(getPreloadedDeny('L5')).toEqual({
      present: true,
      message: 'm',
      timeoutMs: 40,
    });
  });

  it('reports absent when the element or attribute is missing', () => {
    expect(getPreloadedDeny('missing')).toEqual({ present: false });
    const el = document.createElement('section');
    el.id = 'L2';
    document.body.appendChild(el);
    expect(getPreloadedDeny('L2')).toEqual({ present: false });
  });

  it('reports absent on malformed JSON', () => {
    const el = document.createElement('section');
    el.id = 'L3';
    el.dataset.loaderDeny = '{not json';
    document.body.appendChild(el);
    expect(getPreloadedDeny('L3')).toEqual({ present: false });
  });

  it('deletePreloadedDeny clears the attribute', () => {
    const el = document.createElement('section');
    el.id = 'L4';
    el.dataset.loaderDeny = JSON.stringify({ message: 'x' });
    document.body.appendChild(el);
    deletePreloadedDeny('L4');
    expect('loaderDeny' in el.dataset).toBe(false);
  });
});

describe('getPreloadedReads', () => {
  const seed = (search?: string) => {
    const el = document.createElement('section');
    el.id = 'L6';
    if (search !== undefined) el.dataset.loaderSearch = search;
    document.body.appendChild(el);
    return el;
  };

  it('reads the names, and takes a missing list for every param', () => {
    expect(getPreloadedReads('L6')).toBe('*');
    const el = seed('page,sort');
    expect(getPreloadedReads('L6')).toEqual(new Set(['page', 'sort']));
    el.dataset.loaderSearch = '';
    expect(getPreloadedReads('L6')).toEqual(new Set());
  });

  it.each([deletePreloadedData, deletePreloadedDeny])(
    'is cleared with the payload it describes',
    (clear) => {
      const el = seed('page');
      clear('L6');
      expect(el.hasAttribute('data-loader-search')).toBe(false);
    }
  );
});
