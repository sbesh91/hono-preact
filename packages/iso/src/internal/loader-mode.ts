/** Fold every chunk through `reduce` into an accumulated value. */
export type AccumulateOptions = {
  initial: unknown;
  reduce: (acc: unknown, chunk: unknown) => unknown;
};

/**
 * How one loader host consumes its loader.
 *
 *  - `fold`: `.View(render, { initial, reduce })`. The host folds every chunk
 *    into an accumulator and renders it.
 *  - `value`: everything else. The response decides what children read: a JSON
 *    result settles the `LoaderState` behind `useData()`, and each value of a
 *    stream is appended to a log that any number of `useData(initial, reduce)`
 *    calls fold independently.
 */
export type LoaderMode =
  | { kind: 'value' }
  | ({ kind: 'fold' } & AccumulateOptions);

// Shared, so a value host keeps one mode identity for its whole lifetime.
export const VALUE_MODE: LoaderMode = { kind: 'value' };
