// @vitest-environment happy-dom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, act, cleanup, fireEvent } from '@testing-library/preact';
import { Toaster } from '../toast/toaster.js';
import { ToastRoot, ToastTitle } from '../toast/toast-parts.js';
import { toast } from '../toast/toast.js';
import { toastStore } from '../toast/toast-store.js';

afterEach(() => {
  for (const t of [...toastStore.toasts]) toastStore.remove(t.id);
  cleanup();
});

function App() {
  return (
    <Toaster>
      {(t) => (
        <ToastRoot toast={t} data-testid={`root-${t.id}`}>
          <ToastTitle />
        </ToastRoot>
      )}
    </Toaster>
  );
}

describe('toast stacking attributes', () => {
  it('marks the newest toast as front and sets index vars', () => {
    const { getByTestId } = render(<App />);
    let a: string | number = '';
    let b: string | number = '';
    act(() => {
      a = toast('first');
    });
    act(() => {
      b = toast('second');
    });
    const front = getByTestId(`root-${b}`); // newest
    const back = getByTestId(`root-${a}`);
    expect(front.getAttribute('data-front')).toBe('');
    expect(front.style.getPropertyValue('--toasts-before')).toBe('0');
    expect(back.getAttribute('data-front')).toBeNull();
    expect(back.style.getPropertyValue('--toasts-before')).toBe('1');
    expect(back.style.getPropertyValue('--toast-index')).toBe('1');
  });

  it('toggles data-expanded on the toasts when the region is hovered', () => {
    const { getByTestId, getByRole } = render(<App />);
    let id: string | number = '';
    act(() => {
      id = toast('only');
    });
    const root = getByTestId(`root-${id}`);
    expect(root.hasAttribute('data-expanded')).toBe(false);
    act(() => {
      fireEvent.pointerEnter(getByRole('region'));
    });
    expect(root.getAttribute('data-expanded')).toBe('');
  });
});

describe('toast stacking heights', () => {
  let resize: Map<Element, () => void>;
  const heights: Record<string, number> = {};

  beforeEach(() => {
    resize = new Map();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private callback: () => void) {}
        observe(el: Element) {
          resize.set(el, this.callback);
        }
        disconnect() {}
      }
    );
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      function (this: HTMLElement) {
        return heights[this.textContent ?? ''] ?? 0;
      }
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function threeToasts() {
    Object.assign(heights, { back: 60, middle: 50, front: 40 });
    const utils = render(<App />);
    const [back, middle, front] = ['back', 'middle', 'front'].map((title) => {
      let id: string | number = '';
      act(() => {
        id = toast(title);
      });
      return utils.getByTestId(`root-${id}`);
    });
    const before = () =>
      [front, middle, back].map((el) =>
        el.style.getPropertyValue('--toasts-height-before')
      );
    return { ...utils, front, back, before };
  }

  it('sums the heights in front, collapsed and expanded', () => {
    const { before, getByRole } = threeToasts();
    expect(before()).toEqual(['0px', '40px', '90px']);
    fireEvent.pointerEnter(getByRole('region'));
    expect(before()).toEqual(['0px', '40px', '90px']);
  });

  it('follows a toast in front that grows', () => {
    const { before, front } = threeToasts();
    heights.front = 60;
    act(() => resize.get(front)?.());
    expect(before()).toEqual(['0px', '60px', '110px']);
  });

  it('leaves the offset to the app', () => {
    const { back } = threeToasts();
    expect(back.style.getPropertyValue('--toast-offset')).toBe('');
    expect(back.style.getPropertyValue('--toasts-visible')).toBe('');
  });
});
