import { describe, expect, it } from 'vitest';
import { defineRoutes, defineServerMiddleware, deny } from '@hono-preact/iso';
import type { ComponentChildren } from 'preact';
import { createServerEntry } from '../create-server-entry.js';

const Layout = ({ children }: { children?: ComponentChildren }) => (
  <html>
    <head />
    <body>{children}</body>
  </html>
);
const page = (name: string) => async () => ({
  default: (props: { pathParams: Record<string, string> }) => (
    <p>
      {name}:{JSON.stringify(props.pathParams.id ?? null)}
    </p>
  ),
});
const nested = async () => ({
  default: ({ children }: { children?: ComponentChildren }) => (
    <section>{children}</section>
  ),
});

const app = createServerEntry({
  layout: Layout,
  routes: defineRoutes([
    { path: '/café', view: page('top') },
    {
      path: '/docs',
      layout: nested,
      children: [
        { path: 'café', view: page('accent') },
        { path: 'Getting Started', view: page('space') },
        { path: 'item/:id', view: page('item') },
        {
          path: 'privé',
          view: page('guarded'),
          use: [
            defineServerMiddleware(async () => {
              throw deny(403, 'no');
            }),
          ],
        },
      ],
    },
  ]),
});

describe('encoded URLs', () => {
  it.each([
    ['/caf%C3%A9', 'top:null'],
    ['/docs/caf%C3%A9', 'accent:null'],
    ['/docs/Getting%20Started', 'space:null'],
    ['/docs/item/caf%C3%A9', 'item:&quot;café&quot;'],
    ['/docs/item/100%25', 'item:&quot;100%&quot;'],
    ['/docs/item/a%2Fb', 'item:&quot;a/b&quot;'],
  ])('%s renders its route', async (url, text) => {
    const html = await (await app.request(url)).text();
    expect(html.replace(/<!--.*?-->/g, '')).toContain(text);
  });

  it('runs the guard on a non-ASCII route', async () => {
    const res = await app.request('/docs/priv%C3%A9');
    expect(res.status).toBe(403);
    expect(await res.text()).not.toContain('guarded');
  });
});
