import type { ActionRef } from '../action.js';

/** An `ActionRef` plus the identity the Vite plugin gives it. */
export type InternalActionRef<
  TPayload,
  TResult,
  TChunk = never,
  TDenyData = unknown,
  TParsed = TPayload,
> = ActionRef<TPayload, TResult, TChunk, TDenyData, TParsed> & {
  readonly __module: string;
  readonly __action: string;
};

// On the server a ref is the authored function. In the browser it is the stub
// object `packages/vite/src/stub-templates.ts` emits.
function isInternalActionRef<TPayload, TResult, TChunk, TDenyData, TParsed>(
  value: ActionRef<TPayload, TResult, TChunk, TDenyData, TParsed>
): value is InternalActionRef<TPayload, TResult, TChunk, TDenyData, TParsed> {
  return (
    typeof value === 'function' ||
    (typeof value === 'object' &&
      value !== null &&
      '__module' in value &&
      '__action' in value)
  );
}

/** The framework's view of a public ref. Call it once, where the ref enters. */
export function toInternalActionRef<
  TPayload,
  TResult,
  TChunk,
  TDenyData,
  TParsed,
>(
  ref: ActionRef<TPayload, TResult, TChunk, TDenyData, TParsed>
): InternalActionRef<TPayload, TResult, TChunk, TDenyData, TParsed> {
  if (!isInternalActionRef(ref)) {
    throw new Error(
      'hono-preact: expected an action created by ' +
        'serverRoute().action(), but got a value that is not an action.'
    );
  }
  return ref;
}
