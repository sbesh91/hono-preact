import {
  cloneElement,
  type HTMLAttributes,
  type TargetedFocusEvent,
  type TargetedPointerEvent,
  type VNode,
} from 'preact';
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'preact/hooks';
import {
  toastStore,
  type ToastPosition,
  type ToastRecord,
} from './toast-store.js';
import { renderElement, type RenderProp } from '../render-element.js';
import { ToasterContext } from './context.js';
import { ToastAnnouncer, useAnnouncer, announcementText } from './announcer.js';
import { pruneMapToIds } from './prune-map.js';

// No `ref`: Preact 10 does not pass one to a component. Put it on the `render`
// element to get the region.
export type ToasterProps = {
  position?: ToastPosition; // also sets the swipe direction
  render?: RenderProp<{ position: ToastPosition }>;
  children: (toast: ToastRecord) => VNode;
} & Omit<HTMLAttributes<HTMLElement>, 'children' | 'ref'>;

// Subscribe to the store with a force-update; no preact/compat.
function useStoreToasts(): ToastRecord[] {
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => toastStore.subscribe(force), []);
  return toastStore.toasts;
}

export function Toaster(props: ToasterProps): VNode {
  const {
    position = 'bottom-right',
    render,
    children,
    'aria-label': ariaLabel = 'Notifications',
    onPointerEnter,
    onPointerLeave,
    onFocusIn,
    onFocusOut,
    ...rest
  } = props;

  const toasts = useStoreToasts();
  const regionRef = useRef<HTMLElement | null>(null);
  const { politeRef, assertiveRef, announce } = useAnnouncer();

  // Pause auto-dismiss while the user is engaged with the region or the tab is
  // hidden. focusin/out are tracked on the region; visibility on the document.
  const [hovered, setHovered] = useReducer(
    (_: boolean, v: boolean) => v,
    false
  );
  const [focused, setFocused] = useReducer(
    (_: boolean, v: boolean) => v,
    false
  );
  const [docHidden, setDocHidden] = useReducer(
    (_: boolean, v: boolean) => v,
    false
  );
  useEffect(() => {
    const onVis = () => setDocHidden(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  const paused = hovered || focused || docHidden;

  // Promote the region to the top layer. Guarded for the happy-dom test env,
  // which may not implement the Popover API; production browsers always do.
  useEffect(() => {
    const el = regionRef.current;
    if (
      el &&
      typeof el.showPopover === 'function' &&
      !el.matches(':popover-open')
    ) {
      el.showPopover();
    }
  }, []);

  // Announce toasts when they are first shown or when their text changes (e.g.
  // toast.promise updates the same id from loading to success/error). A Map
  // keyed by id stores the last-announced text so content changes re-announce.
  const announced = useRef(new Map<string | number, string>());
  useEffect(() => {
    for (const t of toasts) {
      if (t.dismissed) continue;
      const text = announcementText(t);
      if (!text) continue;
      if (announced.current.get(t.id) === text) continue;
      announced.current.set(t.id, text);
      announce(text, t.important);
    }
    // Prune ids that are no longer in the store so a recycled id re-announces.
    const live = new Set(toasts.map((t) => t.id));
    pruneMapToIds(announced.current, live);
  }, [toasts, announce]);

  const orderedIds = useMemo(() => toasts.map((t) => t.id), [toasts]);
  const heights = useRef(new Map<string | number, number>()).current;
  const [, bumpHeights] = useReducer((n: number, _: void) => n + 1, 0);
  const registerHeight = useCallback(
    (id: string | number, height: number) => {
      if (heights.get(id) === height) return;
      heights.set(id, height);
      bumpHeights();
    },
    [heights]
  );
  // Keep the height registry bounded: drop entries for toasts that have left
  // the store (mirrors the `announced` prune above). Purely a memory concern
  // (stale entries are never read for absent toasts), so no re-render.
  useEffect(() => {
    pruneMapToIds(heights, new Set(orderedIds));
  }, [orderedIds, heights]);

  const ctx = useMemo(
    () => ({
      position,
      expanded: hovered || focused,
      paused,
      orderedIds,
      heights,
      registerHeight,
    }),
    [position, hovered, focused, paused, orderedIds, heights, registerHeight]
  );

  const content = (
    <>
      <ToastAnnouncer politeRef={politeRef} assertiveRef={assertiveRef} />
      <ol>{toasts.map((t) => cloneElement(children(t), { key: t.id }))}</ol>
    </>
  );

  const region = renderElement<{ position: ToastPosition }>({
    render,
    defaultTag: 'section',
    props: {
      ...rest,
      // Also in the props, because a `render` function receives only those.
      children: content,
      ref: regionRef,
      popover: 'manual',
      role: 'region',
      'aria-label': ariaLabel,
      'data-position': position,
      tabIndex: -1,
      onPointerEnter: (event: TargetedPointerEvent<HTMLElement>) => {
        onPointerEnter?.(event);
        setHovered(true);
      },
      onPointerLeave: (event: TargetedPointerEvent<HTMLElement>) => {
        onPointerLeave?.(event);
        setHovered(false);
      },
      onFocusIn: (event: TargetedFocusEvent<HTMLElement>) => {
        onFocusIn?.(event);
        setFocused(true);
      },
      onFocusOut: (event: TargetedFocusEvent<HTMLElement>) => {
        onFocusOut?.(event);
        setFocused(false);
      },
    },
    state: { position },
    children: content,
  });

  return (
    <ToasterContext.Provider value={ctx}>{region}</ToasterContext.Provider>
  );
}
