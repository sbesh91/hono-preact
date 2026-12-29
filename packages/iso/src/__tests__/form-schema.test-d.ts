// Type-level guards for what `<Form>` accepts. Run under `pnpm test:types`.
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { Form } from '../form.js';
import { makeActionRef, useAction, type ActionRef } from '../action.js';

declare const good: StandardSchemaV1<unknown, { title: string }>;
declare const wrong: StandardSchemaV1<unknown, { nope: number }>;
declare const streaming: ActionRef<{ title: string }, number, string>;

const create = makeActionRef(async (_c, _p: { title: string }) => 1, {
  __module: 'm',
  __action: 'a',
});

function _schema() {
  // OK: schema output matches the action payload.
  Form({ action: useAction(create, { schema: good }) });
  // @ts-expect-error schema output { nope: number } != payload { title: string }
  useAction(create, { schema: wrong });
}

function _reset() {
  Form({ action: create, reset: true });
  Form({ action: create, reset: ['title'] });
  Form({ action: useAction(create), reset: ['title'] });
  // @ts-expect-error the payload has no `nope` field
  Form({ action: create, reset: ['nope'] });
  // @ts-expect-error the payload has no `nope` field
  Form({ action: useAction(create), reset: ['nope'] });
}

function _options() {
  // @ts-expect-error callbacks belong to useAction
  Form({ action: create, onSuccess: () => {} });
  // @ts-expect-error so does the schema
  Form({ action: create, schema: good });
  // @ts-expect-error and cache invalidation
  Form({ action: create, invalidate: { refetchActive: true } });
}

function _streaming() {
  // @ts-expect-error a bare streaming stub has nothing reading its chunks
  Form({ action: streaming });
  // OK: useAction can read them.
  Form({ action: useAction(streaming, { onChunk: () => {} }) });
}

void _schema;
void _reset;
void _options;
void _streaming;
