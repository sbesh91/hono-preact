import { expectTypeOf, test } from 'vitest';
import type {
  Combobox,
  ContextMenu,
  Menu,
  Popover,
  PositioningProps,
  Select,
  Tooltip,
} from '../index.js';

type PlacementKeys<Props> = Extract<keyof Props, keyof PositioningProps>;

test('every Positioner takes the placement props', () => {
  expectTypeOf<
    Pick<Popover.PositionerProps, keyof PositioningProps>
  >().toEqualTypeOf<PositioningProps>();
  expectTypeOf<
    Pick<Tooltip.PositionerProps, keyof PositioningProps>
  >().toEqualTypeOf<PositioningProps>();
  expectTypeOf<
    Pick<Menu.PositionerProps, keyof PositioningProps>
  >().toEqualTypeOf<PositioningProps>();
  expectTypeOf<
    Pick<Menu.SubmenuPositionerProps, keyof PositioningProps>
  >().toEqualTypeOf<PositioningProps>();
  expectTypeOf<
    Pick<Select.PositionerProps, keyof PositioningProps>
  >().toEqualTypeOf<PositioningProps>();
  expectTypeOf<
    Pick<Combobox.PositionerProps, keyof PositioningProps>
  >().toEqualTypeOf<PositioningProps>();
  expectTypeOf<ContextMenu.PositionerProps>().toEqualTypeOf<Menu.PositionerProps>();
  expectTypeOf<ContextMenu.SubmenuPositionerProps>().toEqualTypeOf<Menu.SubmenuPositionerProps>();
});

test('no Root takes them', () => {
  expectTypeOf<PlacementKeys<Popover.RootProps>>().toBeNever();
  expectTypeOf<PlacementKeys<Tooltip.RootProps>>().toBeNever();
  expectTypeOf<PlacementKeys<Menu.RootProps>>().toBeNever();
  expectTypeOf<PlacementKeys<Menu.SubmenuRootProps>>().toBeNever();
  expectTypeOf<PlacementKeys<ContextMenu.RootProps>>().toBeNever();
  expectTypeOf<PlacementKeys<ContextMenu.SubmenuRootProps>>().toBeNever();
  expectTypeOf<PlacementKeys<Select.RootProps>>().toBeNever();
  expectTypeOf<PlacementKeys<Combobox.RootProps>>().toBeNever();
});
