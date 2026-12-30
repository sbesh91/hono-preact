// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dialog, Popover, toast, Toast, Toaster } from '../index.js';

beforeEach(() => {
  toast.dismiss();
});
afterEach(cleanup);

// These parts merge two refs of their own before the app's.
describe('a function ref on a render element', () => {
  it('attaches once across re-renders of Dialog.Popup', () => {
    const ref = vi.fn();
    const tree = () => (
      <Dialog.Root defaultOpen>
        <Dialog.Popup render={<dialog ref={ref} />}>Hi</Dialog.Popup>
      </Dialog.Root>
    );
    const { rerender } = render(tree());
    rerender(tree());
    rerender(tree());
    expect(ref).toHaveBeenCalledOnce();
  });

  it('attaches once across re-renders of Popover.Positioner', () => {
    const ref = vi.fn();
    const tree = () => (
      <Popover.Root defaultOpen>
        <Popover.Trigger>Open</Popover.Trigger>
        <Popover.Positioner render={<div ref={ref} />}>
          <Popover.Popup>Hi</Popover.Popup>
        </Popover.Positioner>
      </Popover.Root>
    );
    const { rerender } = render(tree());
    rerender(tree());
    rerender(tree());
    expect(ref).toHaveBeenCalledOnce();
  });

  it('attaches once across re-renders of Toast.Root', () => {
    const ref = vi.fn();
    const tree = () => (
      <Toaster>
        {(t) => <Toast.Root toast={t} render={<li ref={ref} />} />}
      </Toaster>
    );
    const { rerender } = render(tree());
    act(() => {
      toast('Hi');
    });
    rerender(tree());
    rerender(tree());
    expect(ref).toHaveBeenCalledOnce();
  });
});
