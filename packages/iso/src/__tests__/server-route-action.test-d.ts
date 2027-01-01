// `serverRoute(r).action` infers its payload, result and guard deny type. The
// route binding only selects the page's guards: an action reads its data from
// the payload, not from route params.
import { expectTypeOf } from 'vitest';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { serverRoute } from '../server-route.js';
import type { ActionRef } from '../action.js';
import { defineServerMiddleware } from '../define-middleware.js';
import { deny } from '../outcomes.js';

declare const NewComment: StandardSchemaV1<
  { body: string; count: string },
  { body: string; count: number }
>;

function _probes() {
  const route = serverRoute('/things/:id');

  // With `input`: the handler receives InferOutput; callers send InferInput.
  const create = route.action(
    async (_ctx, payload) => {
      expectTypeOf(payload).toEqualTypeOf<{ body: string; count: number }>();
      return { id: 1 };
    },
    { input: NewComment }
  );
  expectTypeOf(create).toEqualTypeOf<
    ActionRef<
      { body: string; count: string },
      { id: number },
      never,
      unknown,
      { body: string; count: number }
    >
  >();

  // Without `input`: payload generic is inferred from usage.
  const plain = route.action(async (_ctx, payload: { x: number }) => payload.x);
  expectTypeOf(plain).toEqualTypeOf<ActionRef<{ x: number }, number, never>>();
}

function _denyData() {
  const quota = defineServerMiddleware('action', async (_ctx, next) => {
    if (Math.random() > 1) {
      return deny({ status: 403, message: 'no', data: { reason: 'quota' } });
    }
    await next();
  });
  const binder = serverRoute('/things/:id');
  expectTypeOf(binder.action(async () => 1, { use: [quota] })).toEqualTypeOf<
    ActionRef<unknown, number, never, { reason: string }>
  >();
  expectTypeOf(
    binder.action(async () => 1, { use: [quota], input: NewComment })
  ).toEqualTypeOf<
    ActionRef<
      { body: string; count: string },
      number,
      never,
      { reason: string },
      { body: string; count: number }
    >
  >();
}

void _probes;
void _denyData;
