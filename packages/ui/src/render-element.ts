import {
  cloneElement,
  h,
  type ComponentChildren,
  type VNode,
  type HTMLAttributes,
} from 'preact';
import { mergeRefs, type AnyRef } from './merge-refs.js';

type Props = Record<string, unknown>;

// A render override for a compound part: a VNode (element to clone), a string
// (tag name), a function called with the merged framework props and the
// part's `state`, or undefined (use the default tag).
export type RenderProp<State = Record<never, never>> =
  | VNode
  | string
  | ((props: Props, state: State) => VNode)
  | undefined;

interface RenderElementOptions<State> {
  render?: RenderProp<State>;
  defaultTag: string;
  props: Props; // framework-controlled props (ref, aria-*, data-*, handlers)
  state?: State; // passed to the function form
  children?: ComponentChildren;
}

function joinClass(a: unknown, b: unknown): string | undefined {
  const parts: string[] = [];
  if (typeof a === 'string' && a.length > 0) parts.push(a);
  if (typeof b === 'string' && b.length > 0) parts.push(b);
  if (parts.length === 0) return undefined;
  return parts.join(' ');
}

// Compose a user handler with a framework handler, user-first: this matches
// how a part chains its own onX prop with its internal logic (the part calls
// the caller's handler, then does its own work). Both sides run
// unconditionally; neither can veto the other by, say, calling
// preventDefault (parts that need that guard read event.defaultPrevented
// themselves).
function composeHandlers(
  user: (...args: unknown[]) => unknown,
  framework: (...args: unknown[]) => unknown
): (...args: unknown[]) => void {
  return (...args) => {
    user(...args);
    framework(...args);
  };
}

function isCallable(value: unknown): value is (...args: unknown[]) => unknown {
  return typeof value === 'function';
}

// Event-handler naming convention (onClick, onKeyDown, onFocus, ...). Only
// keys matching this get composed on a function collision; every other
// colliding function prop (e.g. a `format` render-prop callback) is not a
// handler pair the framework is chaining, so composing it would call a
// function the framework never intended to invoke at all.
const HANDLER_KEY = /^on[A-Z]/;

// Framework props win over user props, except `class`/`className` (joined),
// `ref` (merged so both the user ref and our ref fire), and handler-named
// function props that collide on both sides (composed user-first instead of
// the framework handler silently replacing the user's).
function mergeProps(user: Props, framework: Props): Props {
  const out: Props = { ...user };
  for (const key of Object.keys(framework)) {
    if (key === 'class' || key === 'className') {
      const userClass = (user.class ?? user.className) as unknown;
      const merged = joinClass(userClass, framework[key]);
      if (merged !== undefined) out.class = merged;
      delete out.className;
    } else if (key === 'ref') {
      out.ref = mergeRefs(
        user.ref as Parameters<typeof mergeRefs>[0],
        framework.ref as Parameters<typeof mergeRefs>[0]
      );
    } else {
      const userVal = user[key];
      const fwVal = framework[key];
      if (HANDLER_KEY.test(key) && isCallable(userVal) && isCallable(fwVal)) {
        out[key] = composeHandlers(userVal, fwVal);
      } else {
        out[key] = fwVal;
      }
    }
  }
  return out;
}

// A part is an interactive trigger - its own behavior depends on the
// resolved DOM element being focusable - when its framework props wire a
// click, key, or focus handler. Presentational parts (Title, Description,
// Separator, GroupLabel, Anchor, ...) never carry these, so this stays false
// for them; it only trips for parts like Tooltip.Trigger (onFocus opens the
// tooltip) or a button-flavored action (onClick) whose contract requires the
// element to actually receive focus/clicks. That keeps the check narrow
// enough to avoid false positives on non-interactive parts.
const TRIGGER_HANDLER_KEYS = ['onClick', 'onKeyDown', 'onFocus'] as const;

function isInteractiveTrigger(props: Props): boolean {
  return TRIGGER_HANDLER_KEYS.some((key) => typeof props[key] === 'function');
}

const FOCUSABLE_TAG = /^(button|a|input|select|textarea|summary)$/i;
const DISABLEABLE_TAG = /^(button|input|select|textarea)$/i;

function isDisableableElement(
  el: HTMLElement
): el is HTMLElement & { disabled: boolean } {
  return DISABLEABLE_TAG.test(el.tagName);
}

function isFocusable(el: HTMLElement): boolean {
  // An explicit tabindex attribute always wins: an author-set tabindex, even
  // -1, declares focusability intent regardless of tag. Roving-tabindex
  // parts (e.g. Menu.Item) set tabIndex={-1} while unhighlighted, and menu
  // popup/popover/combobox parts use tabindex="-1" intentionally while
  // remaining focusable via script, so -1 must not count as non-focusable.
  if (el.hasAttribute('tabindex')) return true;
  if (!FOCUSABLE_TAG.test(el.tagName)) return false;
  // An <a> is only focusable when it is a real hyperlink: without an href
  // it renders but never enters the tab order.
  if (/^a$/i.test(el.tagName) && !el.hasAttribute('href')) return false;
  // A disabled form control is removed from the tab order entirely.
  if (isDisableableElement(el) && el.disabled) return false;
  return true;
}

const warnedTriggerElements = new WeakSet<HTMLElement>();

function warnIfNotFocusable(el: HTMLElement): void {
  if (warnedTriggerElements.has(el) || isFocusable(el)) return;
  warnedTriggerElements.add(el);
  console.warn(
    `renderElement: <${el.tagName.toLowerCase()}> is used as an interactive trigger ` +
      '(it receives a click, key, or focus handler) but is not focusable. ' +
      'Render it as a <button> (or another natively focusable element), or add tabindex={0}.'
  );
}

const triggerRef: AnyRef<HTMLElement> = (el) => {
  if (el) warnIfNotFocusable(el);
};

// Dev-only: append the focusability check to whatever ref is already going
// out for this element, once per resolved node (WeakSet dedupes remounts of
// the same element within a session). Typing `ref` as mergeRefs' own
// AnyRef<HTMLElement> (rather than `unknown`) lets both `mergeRefs` args
// below pass structurally, with no cast.
function withTriggerWarn(
  ref: AnyRef<HTMLElement>,
  props: Props
): AnyRef<HTMLElement> {
  // Guarded: a Node server loads this package externalized, where
  // `import.meta.env` is undefined. The trigger warning is client-only.
  if (
    typeof import.meta.env === 'undefined' ||
    !import.meta.env.DEV ||
    !isInteractiveTrigger(props)
  )
    return ref;
  return mergeRefs(ref, triggerRef);
}

export function renderElement<State = Record<never, never>>(
  opts: RenderElementOptions<State>
): VNode {
  const { render, defaultTag, props, state, children } = opts;

  if (typeof render === 'function') {
    // Exempt from the focusable-trigger warn: the caller returns its own
    // VNode and owns whatever ref that VNode carries, so there is no
    // resolved-element ref here for renderElement to check.
    return render(mergeProps({}, props), state as State);
  }
  if (render && typeof render === 'object' && 'type' in render) {
    // Preact 10 keeps an element's `ref` on the VNode, not in its props.
    const merged = mergeProps({ ...render.props, ref: render.ref }, props);
    merged.ref = withTriggerWarn(merged.ref as AnyRef<HTMLElement>, props);
    const mergedChildren: ComponentChildren =
      children !== undefined
        ? children
        : ((render.props as { children?: ComponentChildren })?.children ??
          null);
    return cloneElement(render, merged, mergedChildren);
  }
  // A plain default-tag render (no `render` override at all) is out of
  // scope for the warn: framework props here are often just a presentational
  // part's ...rest spread of consumer props (e.g. SelectValue, ComboboxValue),
  // and a consumer onClick on those would otherwise false-positive. Only a
  // string-tag override counts as the caller actually choosing this element.
  const hasRenderOverride = typeof render === 'string';
  const tag = hasRenderOverride ? render : defaultTag;
  const tagProps: Props =
    hasRenderOverride && isInteractiveTrigger(props)
      ? {
          ...props,
          ref: withTriggerWarn(props.ref as AnyRef<HTMLElement>, props),
        }
      : props;
  return h(tag, tagProps as HTMLAttributes, children) as VNode;
}
