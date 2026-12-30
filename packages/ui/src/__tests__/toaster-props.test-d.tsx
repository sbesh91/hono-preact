import { expectTypeOf, test } from 'vitest';
import type { ToasterProps } from '../index.js';

test('Toaster takes render and native attributes, and no layout props or ref', () => {
  expectTypeOf<ToasterProps>().toHaveProperty('render');
  expectTypeOf<ToasterProps>().toHaveProperty('aria-label');
  expectTypeOf<ToasterProps>().toHaveProperty('style');
  expectTypeOf<
    Extract<
      keyof ToasterProps,
      'gap' | 'visibleToasts' | 'expand' | 'hotkey' | 'label' | 'ref'
    >
  >().toBeNever();
});
