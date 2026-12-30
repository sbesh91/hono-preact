import { Tooltip } from 'hono-preact-ui';

interface TooltipExampleProps {
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
}

export function TooltipExample({
  side = 'top',
  align = 'center',
}: TooltipExampleProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger class="docs-tooltip-trigger">Hover me</Tooltip.Trigger>
      <Tooltip.Positioner
        side={side}
        align={align}
        class="docs-tooltip-positioner"
      >
        <Tooltip.Popup class="docs-tooltip">
          <Tooltip.Arrow class="docs-tooltip__arrow" />
          Saved to your library
        </Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Root>
  );
}
