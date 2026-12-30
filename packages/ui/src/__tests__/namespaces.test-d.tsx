import { expectTypeOf, test } from 'vitest';
import type { JSX } from 'preact';
import { Combobox, ContextMenu, Dialog, Menu, Select } from '../index.js';

test('every Dialog part has its props type beside it', () => {
  expectTypeOf(Dialog.Root).parameter(0).toEqualTypeOf<Dialog.RootProps>();
  expectTypeOf(Dialog.Trigger)
    .parameter(0)
    .toEqualTypeOf<Dialog.TriggerProps>();
  expectTypeOf(Dialog.Popup).parameter(0).toEqualTypeOf<Dialog.PopupProps>();
  expectTypeOf(Dialog.Title).parameter(0).toEqualTypeOf<Dialog.TitleProps>();
  expectTypeOf(Dialog.Description)
    .parameter(0)
    .toEqualTypeOf<Dialog.DescriptionProps>();
  expectTypeOf(Dialog.Close).parameter(0).toEqualTypeOf<Dialog.CloseProps>();
});

test('a handler that takes only the state fits onOpenChange', () => {
  expectTypeOf<(open: boolean) => void>().toExtend<
    Dialog.RootProps['onOpenChange']
  >();
});

test('a generic part keeps its type argument through the namespace', () => {
  const root: JSX.Element = (
    <Select.Root<number>
      onValueChange={(value) => {
        expectTypeOf(value).toEqualTypeOf<number | null>();
      }}
    />
  );
  void root;
});

test('ContextMenu shares the Menu part types', () => {
  expectTypeOf<ContextMenu.ItemProps>().toEqualTypeOf<Menu.ItemProps>();
});

test('supporting types live in their namespace', () => {
  expectTypeOf<Combobox.Filter>().toEqualTypeOf<
    ((label: string, query: string) => boolean) | null
  >();
});
