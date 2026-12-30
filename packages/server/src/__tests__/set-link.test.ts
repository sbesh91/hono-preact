import { describe, it, expect } from 'vitest';
import { Hono } from 'hono';
import { setLink } from '../set-link.js';

type Link = Parameters<typeof setLink>[1];

async function linkHeader(...links: Link[]): Promise<string | null> {
  const app = new Hono();
  app.get('/', (c) => {
    for (const link of links) setLink(c, link);
    return c.text('ok');
  });
  const res = await app.request('/');
  expect(res.status).toBe(200);
  return res.headers.get('Link');
}

describe('setLink', () => {
  it('formats a font preload, quoting the values that need it', async () => {
    expect(
      await linkHeader({
        rel: 'preload',
        as: 'font',
        type: 'font/woff2',
        href: '/static/brand.woff2',
        crossorigin: 'anonymous',
      })
    ).toBe(
      '</static/brand.woff2>; rel=preload; as=font; type="font/woff2"; crossorigin'
    );
  });

  it('appends each link', async () => {
    expect(
      await linkHeader(
        { rel: 'preconnect', href: 'https://cdn.example.com' },
        { rel: 'preload', as: 'image', href: '/hero.avif' }
      )
    ).toBe(
      '<https://cdn.example.com>; rel=preconnect, </hero.avif>; rel=preload; as=image'
    );
  });

  it('names the credentials mode when it is not anonymous', async () => {
    expect(
      await linkHeader({
        rel: 'preconnect',
        href: 'https://api.example.com',
        crossorigin: 'use-credentials',
      })
    ).toBe(
      '<https://api.example.com>; rel=preconnect; crossorigin=use-credentials'
    );
  });

  it('escapes quotes and backslashes in a quoted value', async () => {
    expect(
      await linkHeader({ rel: 'preload', href: '/a.css', media: 'a"b\\c' })
    ).toBe('</a.css>; rel=preload; media="a\\"b\\\\c"');
  });

  it('leaves out undefined options', async () => {
    expect(
      await linkHeader({ rel: 'preload', href: '/a.js', as: undefined })
    ).toBe('</a.js>; rel=preload');
  });

  it('encodes characters that would break out of the URL or the header', async () => {
    expect(
      await linkHeader({
        rel: 'preload',
        href: '/a>; rel=stylesheet, </b\r\nx-evil: 1',
      })
    ).toBe('</a%3E;%20rel=stylesheet,%20%3C/b%0D%0Ax-evil:%201>; rel=preload');
  });

  it('encodes non-ASCII characters, whole code points at a time', async () => {
    expect(await linkHeader({ rel: 'preload', href: '/日本/😀.png' })).toBe(
      '</%E6%97%A5%E6%9C%AC/%F0%9F%98%80.png>; rel=preload'
    );
  });

  it('does not encode an encoded URL again', async () => {
    const href = '/a%20b.png?w=1&sig=a%2Fb#x';
    expect(await linkHeader({ rel: 'preload', href })).toBe(
      `<${href}>; rel=preload`
    );
  });

  it('survives half of a surrogate pair', async () => {
    expect(await linkHeader({ rel: 'preload', href: '/\ud83d.png' })).toBe(
      '</%EF%BF%BD.png>; rel=preload'
    );
  });
});
