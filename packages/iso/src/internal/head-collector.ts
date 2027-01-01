import { createContext } from 'preact';

/** Attributes of one head tag. An `undefined` value is not written. */
export type HeadAttrs = Record<string, string | undefined>;

/** What one server render's head hooks asked for. */
export type HeadStatic = {
  title?: string;
  lang?: string;
  metas?: HeadAttrs[];
  links?: HeadAttrs[];
  /** The values `src/Layout.tsx` set, which the browser cannot compute. */
  layout?: Record<string, string>;
};

/**
 * One server render's head values. A field is `title`, `template`, `lang` or a
 * meta field (`metaField`). `hydrates` is false for a call in `src/Layout.tsx`,
 * which renders on the server only and ranks below every call that hydrates.
 */
export type HeadCollector = {
  set(field: string, value: string, hydrates: boolean): void;
  link(attrs: HeadAttrs): void;
  collect(): HeadStatic;
};

/** `null` in the browser, where the hooks write to the document. */
export const HeadCollectorContext =
  /*#__PURE__*/ createContext<HeadCollector | null>(null);

/** The field a meta tag is ranked under: `property:og:title`, `charset:`. */
export const metaField = (attr: string, name = ''): string => `${attr}:${name}`;

/** The attributes of the tag for a `metaField`. */
export function metaAttrs(
  field: string,
  content: string
): Record<string, string> {
  const at = field.indexOf(':');
  const attr = field.slice(0, at);
  return attr === 'charset'
    ? { charset: content }
    : { [attr]: field.slice(at + 1), content };
}

export const applyTitleTemplate = (
  title: string,
  template: string | undefined
): string => (template ? template.split('%s').join(title) : title);

export function createHeadCollector(): HeadCollector {
  // A parent renders before its child, so the last value set is the innermost.
  const layout = new Map<string, string>();
  const hydrated = new Map<string, string>();
  // Keyed by content: a component that suspends renders again from scratch, and
  // must not emit its link twice.
  const links = new Map<string, HeadAttrs>();
  return {
    set: (field, value, hydrates) =>
      void (hydrates ? hydrated : layout).set(field, value),
    link: (attrs) => void links.set(JSON.stringify(attrs), attrs),
    collect() {
      const fields = new Map([...layout, ...hydrated]);
      const title = fields.get('title');
      return {
        title:
          title == null
            ? undefined
            : applyTitleTemplate(title, fields.get('template')),
        lang: fields.get('lang'),
        metas: [...fields]
          .filter(([field]) => field.includes(':'))
          .map(([field, content]) => metaAttrs(field, content)),
        links: [...links.values()],
        layout: layout.size ? Object.fromEntries(layout) : undefined,
      };
    },
  };
}
