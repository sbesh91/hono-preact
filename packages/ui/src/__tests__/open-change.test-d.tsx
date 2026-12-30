// Type-level assertions for the open-change callback (runs under
// `pnpm test:types` only).
import { describe, it, expectTypeOf } from 'vitest';
import { useControllableState } from '../use-controllable-state.js';
import type { DialogRootProps, OpenChangeDetails } from '../index.js';

type Setter = ReturnType<typeof useControllableState<boolean>>[1];
type DetailsSetter = ReturnType<
  typeof useControllableState<boolean, [OpenChangeDetails]>
>[1];

describe('open-change types', () => {
  it('accepts a plain boolean setter as onOpenChange', () => {
    expectTypeOf<(open: boolean) => void>().toExtend<
      NonNullable<DialogRootProps['onOpenChange']>
    >();
  });

  it('adds setter arguments only when Details is given', () => {
    expectTypeOf<Setter>().parameters.toEqualTypeOf<[boolean]>();
    expectTypeOf<DetailsSetter>().parameters.toEqualTypeOf<
      [boolean, OpenChangeDetails]
    >();
  });
});
