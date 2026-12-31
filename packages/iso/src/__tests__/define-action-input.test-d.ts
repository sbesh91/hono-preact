import { serverRoute } from '../server-route.js';
import { expectTypeOf } from 'vitest';
import type { StandardSchemaV1 } from '@standard-schema/spec';

import type { ActionRef } from '../action.js';

declare const NewTask: StandardSchemaV1<
  { title: string; count: string },
  { title: string; count: number }
>;

function _probes() {
  // With `input`: handler payload is InferOutput; stub TPayload is InferOutput.
  const create = serverRoute().action(
    async (_ctx, payload) => {
      expectTypeOf(payload).toEqualTypeOf<{ title: string; count: number }>();
      return { id: 1 };
    },
    { input: NewTask }
  );
  expectTypeOf(create).toEqualTypeOf<
    ActionRef<{ title: string; count: number }, { id: number }, never>
  >();

  // Without `input`: payload generic still inferred from usage (existing).
  const plain = serverRoute().action(
    async (_ctx, payload: { x: number }) => payload.x
  );
  expectTypeOf(plain).toEqualTypeOf<ActionRef<{ x: number }, number, never>>();
}

void _probes;
