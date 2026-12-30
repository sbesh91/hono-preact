// @vitest-environment node
import { describe, it, expect } from 'vitest';
import * as ui from '../index.js';
import * as table from '../table/index.js';

const PARTS = {
  Dialog: ['Close', 'Description', 'Popup', 'Root', 'Title', 'Trigger'],
  Popover: [
    'Anchor',
    'Arrow',
    'Close',
    'Description',
    'Popup',
    'Positioner',
    'Root',
    'Title',
    'Trigger',
  ],
  Tooltip: ['Arrow', 'Popup', 'Positioner', 'Root', 'Trigger'],
  Menu: [
    'Arrow',
    'CheckboxItem',
    'Group',
    'GroupLabel',
    'Item',
    'Popup',
    'Positioner',
    'RadioGroup',
    'RadioItem',
    'Root',
    'Separator',
    'SubmenuPopup',
    'SubmenuPositioner',
    'SubmenuRoot',
    'SubmenuTrigger',
    'Trigger',
  ],
  Select: [
    'Arrow',
    'Option',
    'OptionGroup',
    'OptionGroupLabel',
    'Popup',
    'Positioner',
    'Root',
    'Trigger',
    'Value',
  ],
  Combobox: [
    'Anchor',
    'Arrow',
    'Clear',
    'Empty',
    'Input',
    'Option',
    'OptionGroup',
    'OptionGroupLabel',
    'Popup',
    'Positioner',
    'Root',
    'Status',
    'Trigger',
    'Value',
  ],
  Listbox: ['Empty', 'Input', 'List', 'Option', 'Root', 'Status'],
  Toast: ['Action', 'Close', 'Description', 'Root', 'Title'],
};

describe('hono-preact-ui exports', () => {
  it.each(Object.entries(PARTS))(
    '%s exposes exactly its parts',
    (name, parts) => {
      expect(Object.keys(Reflect.get(ui, name)).sort()).toEqual(parts);
    }
  );

  it('ContextMenu exposes the same parts as Menu', () => {
    expect(Object.keys(ui.ContextMenu).sort()).toEqual(PARTS.Menu);
  });

  it('exports nothing else', () => {
    expect(Object.keys(ui).sort()).toEqual([
      'Combobox',
      'ContextMenu',
      'Dialog',
      'Listbox',
      'Menu',
      'Popover',
      'Select',
      'Toast',
      'Toaster',
      'Tooltip',
      'matchSubstring',
      'mergeRefs',
      'normalizeSelectionProps',
      'renderElement',
      'toast',
      'useControllableState',
      'useDismiss',
      'useFocusReturn',
      'useListNavigation',
      'useListboxSelection',
      'usePosition',
      'usePositioner',
      'usePresence',
      'useSafeArea',
      'useTypeahead',
    ]);
  });

  it('exposes only Table from the table entry', () => {
    expect(Object.keys(table)).toEqual(['Table']);
    expect(Object.keys(table.Table).sort()).toEqual([
      'Body',
      'Cell',
      'Head',
      'HeaderCell',
      'Root',
      'Row',
    ]);
  });

  it('exposes the imperative toast fn with its variants', () => {
    expect(typeof ui.toast).toBe('function');
    const variants = [
      'success',
      'error',
      'info',
      'warning',
      'loading',
      'custom',
      'promise',
      'dismiss',
    ] as const satisfies readonly (keyof typeof ui.toast)[];
    for (const k of variants) {
      expect(typeof ui.toast[k]).toBe('function');
    }
  });
});
