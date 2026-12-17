// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/preact';
import { useBoardDrag } from '../use-board-drag.js';

function Card({ touchAction }: { touchAction: string }) {
  const drag = useBoardDrag(
    () => [{ status: 'backlog', rect: { left: 0, right: 100 } }],
    () => {}
  );
  return (
    <div
      data-testid="card"
      data-dragging={drag.draggingId !== null}
      style={{ touchAction }}
      onPointerDown={(e) => drag.onPointerDown('t-1', e)}
    />
  );
}

function dragFrom(touchAction: string, pointerType: string): string | null {
  HTMLElement.prototype.showPopover ??= () => {};
  HTMLElement.prototype.hidePopover ??= () => {};
  const { getByTestId } = render(<Card touchAction={touchAction} />);
  const card = getByTestId('card');
  fireEvent.pointerDown(card, { pointerType, button: 0, clientX: 0 });
  fireEvent.pointerMove(window, { pointerType, clientX: 50 });
  const dragging = card.getAttribute('data-dragging');
  fireEvent.pointerCancel(window);
  return dragging;
}

afterEach(cleanup);

describe('useBoardDrag input types', () => {
  it('leaves a finger to scroll where CSS allows panning', () => {
    expect(dragFrom('auto', 'touch')).toBe('false');
  });
  it('drags with a finger where CSS turns panning off', () => {
    expect(dragFrom('none', 'touch')).toBe('true');
  });
  it('always drags with a mouse', () => {
    expect(dragFrom('auto', 'mouse')).toBe('true');
  });
});
