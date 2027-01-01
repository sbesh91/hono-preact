import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { MutateResult, UseActionResult } from '../action.js';

/** One dispatched mutation, from the request going out to its outcome. */
export type Submission<TPayload> = {
  readonly id: number;
  readonly payload: TPayload;
};

export type SubmissionOutcome = 'settled' | 'reverted';

export type SubmissionListener<TPayload> = {
  begin(submission: Submission<TPayload>): void;
  end(id: number, outcome: SubmissionOutcome): void;
};

/** Tells listeners when a hook's submissions start and end. */
export type SubmissionChannel<TPayload> = {
  /** Returns the function that ends this submission. Only its first call counts. */
  begin(payload: TPayload): (outcome: SubmissionOutcome) => void;
  inFlight(): readonly Submission<TPayload>[];
  subscribe(listener: SubmissionListener<TPayload>): () => void;
};

export function createSubmissionChannel<
  TPayload,
>(): SubmissionChannel<TPayload> {
  const running = new Map<number, Submission<TPayload>>();
  const listeners = new Set<SubmissionListener<TPayload>>();
  let lastId = 0;

  return {
    begin(payload) {
      const submission = { id: ++lastId, payload };
      running.set(submission.id, submission);
      for (const listener of listeners) listener.begin(submission);

      return (outcome) => {
        if (!running.delete(submission.id)) return;
        for (const listener of listeners) listener.end(submission.id, outcome);
      };
    },
    inFlight: () => [...running.values()],
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** What `<Form>` and `useOptimistic` need from a `useAction` call. */
export type ActionInternals<
  TPayload,
  TResult,
  TDenyData = unknown,
  TParsed = TPayload,
> = Pick<SubmissionChannel<TParsed>, 'inFlight' | 'subscribe'> & {
  readonly module: string;
  readonly action: string;
  readonly schema: StandardSchemaV1<unknown, TParsed> | undefined;
  /** `mutate`, plus what a form needs. */
  submit(
    payload: TPayload,
    opts?: {
      signal?: AbortSignal;
      /** Sent as is, so repeated fields and files keep every entry. */
      body?: FormData;
      /** Runs once validation has passed and the request is about to go out. */
      onStart?: () => void;
    }
  ): Promise<MutateResult<TResult, TDenyData>>;
};

// Keyed by `mutate`, the one stable member of the value `useAction` returns. The
// value itself is rebuilt every render and may be spread or destructured.
const registry = new WeakMap<object, unknown>();

export function registerActionInternals<TPayload, TResult, TDenyData, TParsed>(
  mutate: UseActionResult<TPayload, TResult, TDenyData>['mutate'],
  internals: ActionInternals<TPayload, TResult, TDenyData, TParsed>
): void {
  registry.set(mutate, internals);
}

export function getActionInternals<TPayload, TResult, TDenyData, TParsed>(
  action: UseActionResult<TPayload, TResult, TDenyData, TParsed>
): ActionInternals<TPayload, TResult, TDenyData, TParsed> {
  const internals = registry.get(action.mutate);
  if (!internals) {
    throw new Error(
      'hono-preact: expected the value useAction() returned, but its `mutate` ' +
        'was not created by useAction().'
    );
  }
  // `useAction` is the only writer, and it gives the entry and the value it
  // returns the same type parameters.
  return internals as ActionInternals<TPayload, TResult, TDenyData, TParsed>;
}
