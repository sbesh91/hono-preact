import { useContext, useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import {
  applyTitleTemplate,
  HeadCollectorContext,
  metaAttrs,
  metaField,
} from './internal/head-collector.js';
import { NO_ROUTES, RouteManifestContext } from './internal/route-manifest.js';

export interface MetaOptions {
  name?: string;
  httpEquiv?: string;
  charset?: 'utf-8';
  content?: string;
  property?: string;
}

export interface LinkOptions {
  rel:
    | 'shortcut icon'
    | 'apple-touch-icon'
    | 'apple-touch-startup-image'
    | 'alternate'
    | 'fluid-icon'
    | 'icon'
    | 'stylesheet'
    | 'me'
    | 'canonical'
    | 'preload'
    | 'prefetch'
    | 'dns-prefetch'
    | 'preconnect'
    | 'modulepreload';
  as?:
    | 'audio'
    | 'document'
    | 'embed'
    | 'fetch'
    | 'font'
    | 'image'
    | 'object'
    | 'script'
    | 'style'
    | 'track'
    | 'video'
    | 'worker';
  media?: string;
  href?: string;
  sizes?: string;
  crossorigin?: 'anonymous' | 'use-credentials';
  type?: string;
  hreflang?: string;
}

export interface ScriptOptions {
  src?: string;
  id?: string;
  text?: string;
  type?: string;
  async?: boolean;
  defer?: boolean;
  module?: boolean;
  crossorigin?: 'anonymous' | 'use-credentials';
  integrity?: string;
}

/** Marks the tags the hooks own, on the server and in the browser. */
const MARK = 'data-hp-head';

// Each field's mounted values, keyed by the order their hook calls first
// rendered in. A parent renders before its child, so the highest order is the
// innermost call, however late its code loaded.
const mounted = new Map<string, Map<number, string>>();
let renders = 0;

/** What `src/Layout.tsx` set on the server, where alone it renders. */
function layoutValue(field: string): string | undefined {
  const json = document.head.querySelector(`script[${MARK}]`)?.textContent;
  const values: Record<string, string> = json ? JSON.parse(json) : {};
  return values[field];
}

function winner(field: string): string | undefined {
  const values = mounted.get(field);
  return values?.size
    ? values.get(Math.max(...values.keys()))
    : layoutValue(field);
}

function writeTitle(): void {
  let tag = document.head.querySelector('title');
  if (!tag) document.head.append((tag = document.createElement('title')));
  // No attribute means no page set a title, so the text is the default.
  const fallback = (tag.dataset.hpDefault ??= tag.textContent ?? '');
  const title = winner('title');
  tag.textContent =
    title == null ? fallback : applyTitleTemplate(title, winner('template'));
}

function writeLang(): void {
  const html = document.documentElement;
  const fallback = (html.dataset.hpDefaultLang ??= html.lang);
  const lang = winner('lang') ?? fallback;
  if (lang) html.lang = lang;
  else html.removeAttribute('lang');
}

function writeMeta(field: string): void {
  const content = winner(field);
  const attrs = Object.entries(metaAttrs(field, content ?? ''));
  const [attr, name] = attrs[0];
  let tag = [...document.head.querySelectorAll(`meta[${MARK}]`)].find((m) =>
    attr === 'charset' ? m.hasAttribute(attr) : m.getAttribute(attr) === name
  );
  if (content == null) return tag?.remove();
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(MARK, '');
    document.head.append(tag);
  }
  for (const [key, value] of attrs) tag.setAttribute(key, value);
}

function write(field: string): void {
  if (field === 'lang') writeLang();
  else if (field.includes(':')) writeMeta(field);
  // A template alone changes nothing: it applies only to a page's title.
  else if (field === 'title' || winner('title') != null) writeTitle();
}

/** False in `src/Layout.tsx`: the browser hydrates `Routes` and nothing else. */
const useHydrates = (): boolean =>
  useContext(RouteManifestContext) !== NO_ROUTES;

function useHeadField(field: string, value: string): void {
  const hydrates = useHydrates();
  useContext(HeadCollectorContext)?.set(field, value, hydrates);
  const order = useRef(0);
  order.current ||= ++renders;
  useLayoutEffect(() => {
    let values = mounted.get(field);
    if (!values) mounted.set(field, (values = new Map()));
    values.set(order.current, value);
    write(field);
  }, [field, value]);
  useLayoutEffect(
    () => () => {
      mounted.get(field)?.delete(order.current);
      write(field);
    },
    [field]
  );
}

export function useTitle(title: string, template?: boolean): void {
  useHeadField(template ? 'template' : 'title', title);
}

export function useTitleTemplate(template: string): void {
  useHeadField('template', template);
}

export function useLang(language: string): void {
  useHeadField('lang', language);
}

export function useMeta(options: MetaOptions): void {
  const { charset, name, property, httpEquiv, content = '' } = options;
  const field = charset
    ? metaField('charset')
    : name
      ? metaField('name', name)
      : property
        ? metaField('property', property)
        : metaField('http-equiv', httpEquiv);
  useHeadField(field, charset ?? content);
}

const claimedLinks = new WeakSet<Element>();

export function useLink(options: LinkOptions): void {
  const attrs = Object.entries(options).filter(([, value]) => value != null);
  // Unmarked, a Layout's tag is never adopted, and so never removed, by a page.
  const mark = useHydrates() ? '' : undefined;
  useContext(HeadCollectorContext)?.link({
    ...Object.fromEntries(attrs),
    [MARK]: mark,
  });
  const link = useRef<Element | null>(null);
  useLayoutEffect(() => {
    let tag = link.current;
    if (!tag) {
      tag =
        [...document.head.querySelectorAll(`link[${MARK}]`)].find(
          (el) =>
            !claimedLinks.has(el) &&
            attrs.every(([key, value]) => el.getAttribute(key) === value)
        ) ?? document.createElement('link');
      claimedLinks.add((link.current = tag));
    }
    for (const key of tag.getAttributeNames())
      if (key !== MARK && !attrs.some(([name]) => name === key))
        tag.removeAttribute(key);
    for (const [key, value] of attrs) tag.setAttribute(key, value);
    if (!tag.isConnected) {
      tag.setAttribute(MARK, '');
      document.head.append(tag);
    }
  }, [JSON.stringify(attrs)]);
  useLayoutEffect(
    () => () => {
      link.current?.remove();
      link.current = null;
    },
    []
  );
}

const ownedScripts = new Map<string, { tag: Element; users: number }>();

export function useScript(options: ScriptOptions): void {
  const { id, src, text } = options;
  const key = id ? `#${id}` : (src ?? '');
  useEffect(() => {
    let owned = ownedScripts.get(key);
    if (!owned || !key) {
      const rendered =
        key &&
        [...document.scripts].some((s) =>
          id ? s.id === id : s.getAttribute('src') === src
        );
      // The Layout's own tag already does the job, and is not ours to remove.
      if (rendered) return;
      const tag = document.createElement('script');
      const type = options.module ? 'module' : options.type;
      if (type) tag.type = type;
      if (id) tag.id = id;
      if (options.defer) tag.setAttribute('defer', '');
      else if (options.async) tag.setAttribute('async', '');
      if (options.crossorigin)
        tag.setAttribute('crossorigin', options.crossorigin);
      if (options.integrity) tag.setAttribute('integrity', options.integrity);
      if (src) tag.src = src;
      if (text) tag.text = text;
      owned = { tag, users: 0 };
      ownedScripts.set(key, owned);
      document.head.append(tag);
    }
    const { tag } = owned;
    owned.users++;
    return () => {
      if (--owned.users) return;
      tag.remove();
      if (ownedScripts.get(key) === owned) ownedScripts.delete(key);
    };
  }, [key]);
}
