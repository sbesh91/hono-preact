// An action whose `input` converts has two payload types: what the schema
// accepts, which callers send, and what it produces, which the action receives.
// Run under `pnpm test:types`.
import { describe, expectTypeOf, it } from 'vitest';
import type { Context } from 'hono';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import {
  useAction,
  type ActionRef,
  type UseActionOptions,
  type UseActionResult,
} from '../action.js';
import { Form } from '../form.js';
import type { InferActionPayload } from '../infer.js';
import { useOptimistic } from '../optimistic.js';
import { createCaller } from '../server-caller.js';
import { serverRoute } from '../server-route.js';
import { useActionResult } from '../use-action-result.js';
import { useFormStatus } from '../use-form-status.js';

type Sent = { title: string; due: string; priority?: 'low' | 'high' };
type Parsed = { title: string; due: Date; priority: 'low' | 'high' };

declare const TaskSchema: StandardSchemaV1<Sent, Parsed>;
declare const maybeSchema: typeof TaskSchema | undefined;
declare const c: Context;

const add = serverRoute().action(
  async (_ctx, payload) => {
    expectTypeOf(payload).toEqualTypeOf<Parsed>();
    return { id: 1 };
  },
  { input: TaskSchema }
);

describe('callers send what the schema accepts', () => {
  it('types mutate', () => {
    const { mutate } = useAction(add);
    mutate({ title: 'x', due: '2026-01-01' });
    // @ts-expect-error the schema accepts a string, not a Date
    mutate({ title: 'x', due: new Date() });
    // @ts-expect-error `due` is required
    mutate({ title: 'x' });
    expectTypeOf(add.useAction().mutate).parameter(0).toEqualTypeOf<Sent>();
    expectTypeOf(useAction(add, { schema: TaskSchema }).mutate)
      .parameter(0)
      .toEqualTypeOf<Sent>();
  });

  it('types call()', () => {
    createCaller(c).call(add, { title: 'x', due: '2026-01-01' });
    // @ts-expect-error the schema accepts a string, not a Date
    createCaller(c).call(add, { title: 'x', due: new Date() });
  });

  it('types a streaming call()', () => {
    const stream = serverRoute().action(
      async function* (_ctx, payload) {
        yield payload.due.getTime();
        return 'done';
      },
      { input: TaskSchema }
    );
    createCaller(c).call(stream, { title: 'x', due: '2026-01-01' });
  });

  it('types submittedPayload and InferActionPayload', () => {
    const result = useActionResult(add).value;
    if (result?.kind === 'deny') {
      expectTypeOf(result.submittedPayload).toEqualTypeOf<Sent>();
    }
    expectTypeOf<InferActionPayload<typeof add>>().toEqualTypeOf<Sent>();
  });
});

describe('callbacks receive what the client has', () => {
  it('is the parsed payload with a schema', () => {
    const action = useAction(add, {
      schema: TaskSchema,
      onMutate: (payload) => {
        expectTypeOf(payload).toEqualTypeOf<Parsed>();
      },
      onSuccess: (data, payload) => {
        expectTypeOf(data).toEqualTypeOf<{ id: number }>();
        expectTypeOf(payload).toEqualTypeOf<Parsed>();
      },
      onError: (_failure, payload) => {
        expectTypeOf(payload).toEqualTypeOf<Parsed>();
      },
    });
    useOptimistic(action, [] as Parsed[], (tasks, payload) => {
      expectTypeOf(payload).toEqualTypeOf<Parsed>();
      return [...tasks, payload];
    });
  });

  it('is the sent payload without one', () => {
    const action = useAction(add, {
      onMutate: (payload) => {
        expectTypeOf(payload).toEqualTypeOf<Sent>();
      },
      onSuccess: (_data, payload) => {
        expectTypeOf(payload).toEqualTypeOf<Sent>();
      },
    });
    useOptimistic(action, 0, (count, payload) => {
      expectTypeOf(payload).toEqualTypeOf<Sent>();
      return count + 1;
    });
  });

  it('is either when the schema may be missing', () => {
    useAction(add, {
      schema: maybeSchema,
      onMutate: (payload) => {
        expectTypeOf(payload).toEqualTypeOf<Sent | Parsed>();
      },
    });
  });

  it('types the stub method form the same way', () => {
    add.useAction({
      schema: TaskSchema,
      onMutate: (payload) => {
        expectTypeOf(payload).toEqualTypeOf<Parsed>();
      },
    });
    add.useAction({
      onMutate: (payload) => {
        expectTypeOf(payload).toEqualTypeOf<Sent>();
      },
    });
  });

  it('rejects a schema that produces another shape', () => {
    const wrong = {} as StandardSchemaV1<Sent, Sent>;
    // @ts-expect-error `due` must come out as a Date
    useAction(add, { schema: wrong });
    // @ts-expect-error `due` must come out as a Date
    add.useAction({ schema: wrong });
  });
});

describe('a converting action fits everywhere an action does', () => {
  it('goes to a form, bare or configured', () => {
    Form({ action: add, reset: ['title'] });
    Form({ action: useAction(add), reset: ['due'] });
    Form({ action: useAction(add, { schema: TaskSchema }), reset: ['due'] });
    // @ts-expect-error the payload has no `nope` field
    Form({ action: add, reset: ['nope'] });
  });

  it('goes to useFormStatus', () => {
    useFormStatus(add);
  });

  it('goes through a wrapper hook that forwards options', () => {
    function useTracked<P, R, C, D, Out>(
      action: ActionRef<P, R, C, D, Out>,
      options?: UseActionOptions<P | Out, R, C, D> & {
        schema?: StandardSchemaV1<unknown, Out>;
      }
    ): UseActionResult<P, R, D, P | Out> {
      return useAction(action, { ...options });
    }
    expectTypeOf(useTracked(add).mutate).parameter(0).toEqualTypeOf<Sent>();
  });
});
