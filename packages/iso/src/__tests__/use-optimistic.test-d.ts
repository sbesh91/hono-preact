// Type-level guards for `useOptimistic`. Run under `pnpm test:types`.
import { expectTypeOf } from 'vitest';
import type { ReadonlySignal } from '@preact/signals';
import { useAction, type ActionRef } from '../action.js';
import { useOptimistic } from '../optimistic.js';

type Task = { id: string; done: boolean };

declare const finish: ActionRef<{ id: string }, { ok: true }>;
declare const importTasks: ActionRef<{ url: string }, number, string>;
declare const tasks: Task[];

function _probes() {
  // The payload type comes from the action, with no annotation.
  const view = useOptimistic(useAction(finish), tasks, (current, payload) => {
    expectTypeOf(current).toEqualTypeOf<Task[]>();
    expectTypeOf(payload).toEqualTypeOf<{ id: string }>();
    return current.filter((task) => task.id !== payload.id);
  });
  expectTypeOf(view).toEqualTypeOf<ReadonlySignal<Task[]>>();

  // A streaming action has a projection too.
  useOptimistic(useAction(importTasks), 0, (count, payload) => {
    expectTypeOf(payload).toEqualTypeOf<{ url: string }>();
    return count + 1;
  });

  // @ts-expect-error a stub has no submissions; pass what useAction returns
  useOptimistic(finish, tasks, (current) => current);
}

void _probes;
