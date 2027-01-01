import type { ActionTypes } from './action.js';
import type { LoaderRef } from './define-loader.js';

/**
 * Type extractors over an action / loader ref. They let code that does not
 * import the ref (form types, fixtures, adapters) share the inferred payload /
 * result / chunk / data types.
 *
 * They resolve to the AUTHORED type `T` (the server-side truth), not the wire
 * shape. The JSON round-trip is already expressed by the public `Serialize<T>`,
 * so the wire shape is `Serialize<InferActionResult<typeof action>>`. One source
 * of truth; no duplicate wire-vs-server extractor pair.
 *
 * The action helpers read the ref's type-only field (`ActionTypes`, a covariant
 * `readonly [TPayload, TResult, TChunk]` tuple), rather than match
 * `ActionRef<infer P, ...>`. `ActionRef` is invariant in `TPayload`/`TResult`
 * because `useAction` uses them in contravariant parameter positions, so
 * inferring through the whole interface degrades to `never`. That tuple
 * carries the three type params in one purely-covariant site, where inference
 * is reliable.
 */
/** What a caller sends: for an action with `input`, what the schema accepts. */
export type InferActionPayload<A> = ActionTypes<A>[0];

export type InferActionResult<A> = ActionTypes<A>[1];

export type InferActionChunk<A> = ActionTypes<A>[2];

// `LoaderRef` surfaces `T` only covariantly (via its phantom field / `useData`),
// so inferring through the interface is reliable here. The liveness slot is
// matched with `boolean` (it is only ever `true`/`false`), accepting both live
// and non-live loaders.
export type InferLoaderData<L> =
  L extends LoaderRef<infer T, boolean> ? T : never;
