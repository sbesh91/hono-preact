// @vitest-environment happy-dom
import { createRef } from 'preact';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, act, cleanup, fireEvent } from '@testing-library/preact';
import { Toaster, type ToasterProps } from '../toast/toaster.js';
import { ToastRoot } from '../toast/toast-parts.js';
import { toast } from '../toast/toast.js';
import { toastStore } from '../toast/toast-store.js';

afterEach(() => {
  for (const t of [...toastStore.toasts]) toastStore.remove(t.id);
  cleanup();
});

function Region() {
  return (
    <Toaster position="top-center" aria-label="Alerts">
      {(t) => <div data-testid={`toast-${t.id}`}>{t.title}</div>}
    </Toaster>
  );
}

describe('<Toaster> region', () => {
  it('renders an empty labeled region with both live regions pre-mounted', () => {
    const { getByRole } = render(<Region />);
    const region = getByRole('region', { name: 'Alerts' });
    expect(region).not.toBeNull();
    expect(region.getAttribute('data-position')).toBe('top-center');
    expect(getByRole('status')).not.toBeNull();
    expect(getByRole('alert')).not.toBeNull();
  });

  it('renders a toast via the render prop and announces it politely', () => {
    const { getByTestId, getByRole } = render(<Region />);
    let id: string | number = '';
    act(() => {
      id = toast('Hello');
    });
    expect(getByTestId(`toast-${id}`).textContent).toBe('Hello');
    expect(getByRole('status').textContent).toBe('Hello');
  });

  it('announces an error toast assertively', () => {
    const { getByRole } = render(<Region />);
    act(() => {
      toast.error('Boom');
    });
    expect(getByRole('alert').textContent).toBe('Boom');
  });
});

function Host(props: Omit<ToasterProps, 'children'>) {
  return (
    <Toaster {...props}>
      {(t) => (
        <ToastRoot toast={t} data-testid="toast">
          x
        </ToastRoot>
      )}
    </Toaster>
  );
}

describe('<Toaster> as an element', () => {
  it('uses its defaults for props passed as undefined', () => {
    const { getByRole } = render(
      <Host aria-label={undefined} position={undefined} />
    );
    const region = getByRole('region', { name: 'Notifications' });
    expect(region.getAttribute('data-position')).toBe('bottom-right');
  });

  it('passes native attributes to the region', () => {
    const { getByRole } = render(
      <Host id="toasts" class="toaster" style={{ width: '20px' }} />
    );
    const region = getByRole('region');
    expect(region.id).toBe('toasts');
    expect(region.className).toBe('toaster');
    expect(region.style.width).toBe('20px');
  });

  it('keeps the attributes it depends on', () => {
    const { getByRole } = render(
      <Host popover="auto" role="log" tabIndex={0} />
    );
    const region = getByRole('region');
    expect(region.getAttribute('popover')).toBe('manual');
    expect(region.getAttribute('tabindex')).toBe('-1');
  });

  it('gives the region to an object ref, and focusing it expands the stack', () => {
    const ref = createRef<HTMLElement>();
    const { getByRole, getByTestId } = render(
      <Host render={<section ref={ref} />} />
    );
    expect(ref.current).toBe(getByRole('region'));
    act(() => {
      toast('Hi');
    });
    expect(getByTestId('toast').hasAttribute('data-expanded')).toBe(false);
    act(() => ref.current?.focus());
    expect(getByTestId('toast').hasAttribute('data-expanded')).toBe(true);
  });

  it('gives the region to a function ref', () => {
    const ref = vi.fn();
    const { getByRole } = render(<Host render={<section ref={ref} />} />);
    expect(ref).toHaveBeenLastCalledWith(getByRole('region'));
  });

  it('renders as a given element, joining classes', () => {
    const { getByRole } = render(
      <Host render={<aside class="mine" />} class="toaster" />
    );
    const region = getByRole('region');
    expect(region.tagName).toBe('ASIDE');
    expect(region.className).toBe('mine toaster');
    expect(region.querySelector('[role="status"]')).not.toBeNull();
    expect(region.querySelector('ol')).not.toBeNull();
  });

  it('renders through a function, with the position as state', () => {
    const renderRegion = vi.fn((props: object) => <div {...props} />);
    const { getByRole } = render(
      <Host render={renderRegion} position="top-center" />
    );
    expect(renderRegion).toHaveBeenLastCalledWith(expect.anything(), {
      position: 'top-center',
    });
    const region = getByRole('region');
    expect(region.tagName).toBe('DIV');
    act(() => {
      toast('Hi');
    });
    expect(region.querySelectorAll('ol [data-testid="toast"]')).toHaveLength(1);
    expect(region.querySelector('[role="status"]')).not.toBeNull();
  });

  it('attaches a stable function ref once and cleans it up on unmount', () => {
    const cleanup = vi.fn();
    const ref = vi.fn(() => cleanup);
    const { getByRole, unmount } = render(
      <Host render={<section ref={ref} />} />
    );
    act(() => {
      toast('Hi');
    });
    act(() => getByRole('region').focus());
    expect(ref).toHaveBeenCalledOnce();
    expect(cleanup).not.toHaveBeenCalled();
    unmount();
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it('runs the app handlers and still expands on hover and focus', () => {
    const handlers = {
      onPointerEnter: vi.fn(),
      onPointerLeave: vi.fn(),
      onFocusIn: vi.fn(),
      onFocusOut: vi.fn(),
    };
    const { getByRole, getByTestId } = render(<Host {...handlers} />);
    act(() => {
      toast('Hi');
    });
    const region = getByRole('region');
    const expanded = () => getByTestId('toast').hasAttribute('data-expanded');
    fireEvent.pointerEnter(region);
    expect(expanded()).toBe(true);
    fireEvent.pointerLeave(region);
    expect(expanded()).toBe(false);
    fireEvent.focusIn(region);
    expect(expanded()).toBe(true);
    fireEvent.focusOut(region);
    expect(expanded()).toBe(false);
    for (const handler of Object.values(handlers)) {
      expect(handler).toHaveBeenCalledTimes(1);
    }
  });

  it('opens its popover once', () => {
    const showPopover = vi.fn();
    const matches = vi
      .spyOn(HTMLElement.prototype, 'matches')
      .mockReturnValue(false);
    const had = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'showPopover'
    );
    Object.defineProperty(HTMLElement.prototype, 'showPopover', {
      configurable: true,
      value: showPopover,
    });
    try {
      const { rerender } = render(<Host render={<section ref={() => {}} />} />);
      rerender(<Host render={<section ref={() => {}} />} />);
      expect(showPopover).toHaveBeenCalledTimes(1);
    } finally {
      matches.mockRestore();
      if (had) {
        Object.defineProperty(HTMLElement.prototype, 'showPopover', had);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
      }
    }
  });
});
