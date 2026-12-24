import { describe, it, expect } from 'vitest';
import { renderAssetHeaders } from '../cf-asset-headers.js';

const IMMUTABLE = '  Cache-Control: public, max-age=31536000, immutable';
const REVALIDATE = '  Cache-Control: public, max-age=0, must-revalidate';

describe('renderAssetHeaders', () => {
  it('marks /static/ immutable and hands unhashed files their revalidate policy back', () => {
    expect(
      renderAssetHeaders('', [
        'client.js',
        'home-B4xUa9_c.js',
        'root-Dk3-PqLm.css',
        'fonts/inter.woff2',
      ])
    ).toBe(
      [
        '/static/*',
        IMMUTABLE,
        '',
        '/static/client.js',
        '  ! Cache-Control',
        REVALIDATE,
        '',
        '/static/fonts/inter.woff2',
        '  ! Cache-Control',
        REVALIDATE,
        '',
      ].join('\n')
    );
  });

  it("keeps the app's own rules ahead of the framework's", () => {
    const out = renderAssetHeaders('/*\n  X-Frame-Options: DENY\n', [
      'client.js',
    ]);
    expect(out?.startsWith('/*\n  X-Frame-Options: DENY\n\n/static/*\n')).toBe(
      true
    );
  });

  it('leaves the file alone when the app already has a /static/ rule', () => {
    expect(
      renderAssetHeaders('/static/*\n  Cache-Control: no-store\n', [
        'client.js',
      ])
    ).toBeUndefined();
  });

  it('leaves the file alone when the rules would exceed the limit', () => {
    const unhashed = Array.from({ length: 100 }, (_, i) => `img/${i}.png`);
    expect(renderAssetHeaders('', unhashed)).toBeUndefined();
    expect(renderAssetHeaders('', unhashed.slice(0, 99))).toBeDefined();
  });
});
