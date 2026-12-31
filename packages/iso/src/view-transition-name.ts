import type { ComponentChildren, CSSProperties, JSX, VNode } from 'preact';
import {
  renderElement,
  type RenderElementRender,
} from './internal/render-element.js';

type StyleProp = JSX.IntrinsicElements['div']['style'];

export interface ViewTransitionNameProps {
  name: string | null | undefined;
  groupClass?: string | string[];
  render?: RenderElementRender;
  children?: ComponentChildren;
}

/**
 * Spell `name` as a CSS identifier. The server writes it into a `style`
 * attribute, where an unescaped `;` would start another declaration, and the
 * browser ignores a name that is not an identifier (`docs/intro`, `3f2a`).
 */
function cssIdent(name: string): string {
  return name.replace(
    /[^\w\u0080-\uffff-]|(?<=^-?)\d/g,
    (char) => `\\${char.charCodeAt(0).toString(16)} `
  );
}

function withStyle(style: StyleProp, own: CSSProperties): StyleProp {
  if (typeof style === 'string') {
    return [
      style,
      own.viewTransitionName &&
        `view-transition-name:${own.viewTransitionName}`,
      own.viewTransitionClass &&
        `view-transition-class:${own.viewTransitionClass}`,
    ]
      .filter(Boolean)
      .join(';');
  }
  return { ...style, ...own };
}

/** The `style` on the element passed to `render`, read out of its signal. */
function styleOf(render: RenderElementRender): StyleProp {
  if (!render || typeof render !== 'object') return undefined;
  const style: StyleProp = Reflect.get(render.props, 'style');
  return style && typeof style === 'object' && isSignal(style)
    ? style.value
    : style;
}

function isSignal(
  style: object
): style is Extract<StyleProp, { peek(): unknown }> {
  return typeof Reflect.get(style, 'peek') === 'function';
}

/**
 * Give an element a `view-transition-name`, and with `groupClass` a
 * `view-transition-class`. Both go in its `style`, merged with the `style` it
 * already has, so a component passed to `render` has to forward that prop.
 */
export function ViewTransitionName(props: ViewTransitionNameProps): VNode {
  const { name, groupClass, render, children } = props;
  const own: CSSProperties = {};
  if (name) own.viewTransitionName = cssIdent(name);
  const classes = [groupClass ?? []]
    .flat()
    .flatMap((cls) => cls.split(/\s+/))
    .filter(Boolean);
  if (classes.length > 0)
    own.viewTransitionClass = classes.map(cssIdent).join(' ');

  return renderElement({
    render,
    defaultTag: 'div',
    props: { style: withStyle(styleOf(render), own) },
    children,
  });
}
