import { defineApp, defineServerMiddleware, timeout } from 'hono-preact';
import { setLink } from 'hono-preact/server';
import light from '@/styles/fonts/selawik-light.woff2?url';
import semibold from '@/styles/fonts/selawik-semibold.woff2?url';
import bold from '@/styles/fonts/selawik-bold.woff2?url';
import { streamAudit } from './demo/stream-audit.js';

// Preload exactly the three weights the hero renders above the fold: the light
// (300) lede, the semibold (600) eyebrow + CTAs, and the bold (700) wordmark.
// Regular (400) is body copy further down the page, so it loads on demand via
// its @font-face rather than being preloaded (preloading it just races an unused
// file against these three). font-display stays `optional` in root.css: the
// preload gives the brand font a real chance to win the optional window without
// risking layout shift. The header form lets Cloudflare send them as 103 Early
// Hints, ahead of the document.
const preloadFonts = defineServerMiddleware(async (ctx, next) => {
  if (ctx.scope === 'page') {
    for (const href of [light, semibold, bold]) {
      setLink(ctx.c, {
        rel: 'preload',
        as: 'font',
        type: 'font/woff2',
        href,
        crossorigin: 'anonymous',
      });
    }
  }
  await next();
});

export default defineApp({ use: [timeout(30_000), streamAudit, preloadFonts] });
