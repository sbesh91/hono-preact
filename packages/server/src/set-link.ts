import type { LinkOptions } from '@hono-preact/iso';
import type { Context } from 'hono';

// RFC 8288 allows a bare parameter value only for an RFC 7230 token. Strict
// parsers drop an entry with, say, an unquoted `type=font/woff2`.
const TOKEN = /^[\w!#$%&'*+.^`|~-]+$/;

function param(name: string, value: string): string {
  if (name === 'crossorigin' && value === 'anonymous') return name;
  return `${name}=${TOKEN.test(value) ? value : `"${value.replace(/["\\]/g, '\\$&')}"`}`;
}

// Everything outside printable ASCII, plus the brackets that delimit the URL.
// `%` stays, so an encoded URL is not encoded again.
function encodeHref(href: string): string {
  return href
    .toWellFormed()
    .replace(/[^\x21-\x7e]|[<>]/gu, (char) => encodeURIComponent(char));
}

/**
 * Append a link to the response's `Link` header. Takes the object `useLink`
 * takes, and works wherever there is a Hono context.
 *
 * A CDN can store these headers and replay them to other visitors, so do not
 * pass a per-user or signed URL.
 */
export function setLink(
  c: Context,
  link: LinkOptions & { href: string }
): void {
  const { href, ...params } = link;
  const entry = [`<${encodeHref(href)}>`];
  for (const [name, value] of Object.entries(params))
    if (value != null) entry.push(param(name, value));
  c.header('Link', entry.join('; '), { append: true });
}
