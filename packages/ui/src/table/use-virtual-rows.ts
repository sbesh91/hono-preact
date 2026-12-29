// Served from the `hono-preact-ui/table/virtual` subpath: it is the only part
// of the package that needs `@tanstack/virtual-core`, an optional peer.
import type { RefObject } from 'preact';
import { useLayoutEffect, useReducer, useState } from 'preact/hooks';
import {
  Virtualizer,
  elementScroll,
  observeElementOffset,
  observeElementRect,
} from '@tanstack/virtual-core';

export interface UseVirtualRowsOptions<TRow extends { id: string }> {
  /** The final row model: `table.getRowModel().rows`. */
  rows: TRow[];
  /** The element that scrolls. The table sits inside it. */
  scrollRef: RefObject<Element>;
  /** Row height in pixels, used until a row is measured. */
  estimateSize: number;
  /** Rows rendered beyond each edge of the viewport. */
  overscan?: number;
  /**
   * Height in pixels to assume for the scroll element before it is measured:
   * on the server, and in the first client render. Rows that fit in it are in
   * the server markup.
   */
  initialHeight?: number;
}

export interface VirtualRow<TRow> {
  row: TRow;
  /** Zero-based position of the row in the full row model. */
  index: number;
}

export interface VirtualRows<TRow> {
  /** The rows to render: the visible window plus overscan. */
  rows: VirtualRow<TRow>[];
  /** Height in pixels of the rows above the window. */
  before: number;
  /** Height in pixels of the rows below the window. */
  after: number;
  /**
   * Ref for a rendered row whose height differs from `estimateSize`. The row
   * also needs `data-index={index}`.
   */
  measureElement: (element: Element | null) => void;
  /** The underlying instance, for `scrollToIndex` and the like. */
  virtualizer: Virtualizer<Element, Element>;
}

/**
 * Windows a row model to the rows inside a scroll element. Rows stay in table
 * flow, so the caller renders one spacer row of height `before` above the
 * window and one of height `after` below it.
 */
export function useVirtualRows<TRow extends { id: string }>({
  rows,
  scrollRef,
  estimateSize,
  overscan = 5,
  initialHeight = 0,
}: UseVirtualRowsOptions<TRow>): VirtualRows<TRow> {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const options = {
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimateSize,
    overscan,
    initialRect: { width: 0, height: initialHeight },
    // Keyed by row id, so a measured height follows its row through a sort.
    getItemKey: (index: number) => rows[index].id,
    observeElementRect,
    observeElementOffset,
    scrollToFn: elementScroll,
    onChange: () => rerender(0),
  };
  const [virtualizer] = useState(
    () => new Virtualizer<Element, Element>(options)
  );
  virtualizer.setOptions(options);

  useLayoutEffect(() => virtualizer._didMount(), [virtualizer]);
  // Every render: this is where the instance picks up the scroll element.
  useLayoutEffect(() => virtualizer._willUpdate());

  const items = virtualizer.getVirtualItems();
  return {
    rows: items.map((item) => ({ row: rows[item.index], index: item.index })),
    before: items[0]?.start ?? 0,
    after: virtualizer.getTotalSize() - (items[items.length - 1]?.end ?? 0),
    measureElement: virtualizer.measureElement,
    virtualizer,
  };
}
