import type { Context } from 'hono';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { InternalLoaderRef, LoaderRef } from './define-loader.js';
import { isInternalLoaderRef } from './internal/loader-ref.js';
import type { ActionRef } from './action.js';
import { isOutcome, type Outcome } from './outcomes.js';
import {
  coerceLoaderLocation,
  coerceActionInput,
} from './internal/loader-schema.js';
import { armTimeout } from './internal/deadline.js';
import { dispatchServer } from './internal/middleware-runner.js';
import { partitionUse } from './internal/use-partitioner.js';
import { runRequestScope, getRequestStore } from './cache.js';
import type {
  ServerLoaderCtx,
  ServerActionCtx,
  ServerMiddleware,
  Middleware,
} from './define-middleware.js';

export type CallResult<T> =
  | { ok: true; value: T }
  | { ok: false; outcome: Outcome };

export type CallLoaderLocation = {
  path?: string;
  pathParams?: Record<string, string>;
  searchParams?: Record<string, string>;
};

/** Options for calling a single-value loader. */
export type CallLoaderOptions = { location?: CallLoaderLocation };

/**
 * Options for calling a streaming loader. `signal` is composed with the
 * request's own signal (`AbortSignal.any`) and threaded to the loader as
 * `ctx.signal`, so a caller (typically a test) can abort the stream it is
 * draining.
 */
export type CallStreamOptions = CallLoaderOptions & { signal?: AbortSignal };

// Overload order is load-bearing. The streaming loader overload is listed
// FIRST (mirroring makeLoaderRef); a LoaderRef<T, false> cannot match it
// because its useData is a function, never assignable to `never`. The
// non-streaming action overload precedes the streaming one: an
// ActionRef<P, R, never> would otherwise match the generic streaming overload
// with TChunk inferred as never.
export interface ServerCaller {
  /**
   * Call a streaming loader. Middleware and schema coercion run when the
   * generator is PRODUCED; iterating the returned generator runs the loader
   * body. This mirrors the HTTP handler, where the SSE pump iterates outside
   * the middleware dispatch (and outside the request scope), so an error
   * thrown mid-stream propagates from the generator, not as an outcome.
   */
  call<T>(
    loader: LoaderRef<T, true>,
    opts?: CallStreamOptions
  ): Promise<CallResult<AsyncGenerator<T, void, unknown>>>;
  call<T>(
    loader: LoaderRef<T, false>,
    opts?: CallLoaderOptions
  ): Promise<CallResult<T>>;
  call<TPayload, TResult, TParsed>(
    action: ActionRef<TPayload, TResult, never, unknown, TParsed>,
    payload: TPayload
  ): Promise<CallResult<TResult>>;
  /**
   * Call a streaming action. Iterate the returned generator for its chunks;
   * the generator's return value (the final `next()`'s `value` when `done`)
   * is the action's `TResult`.
   */
  call<TPayload, TResult, TChunk, TParsed>(
    action: ActionRef<TPayload, TResult, TChunk, unknown, TParsed>,
    payload: TPayload
  ): Promise<CallResult<AsyncGenerator<TChunk, TResult, unknown>>>;
}

// Server-side action metadata is attached to the raw function by makeActionRef
// (non-enumerable `use` / `input`). The public ActionRef type does not declare
// these (they are server-only), so reading them off the imported value is the
// sanctioned structural-read boundary for a user-defined module export.
type ServerActionView = {
  (
    ctx: { c: Context; signal: AbortSignal; call: ServerCaller['call'] },
    payload: unknown
  ): unknown;
  use?: ReadonlyArray<unknown>;
  input?: StandardSchemaV1;
  __module?: string;
  __action?: string;
};

// The in-process `call()` path runs server middleware only: it has no client
// leg and no streaming pump, so a valid client middleware or observer is
// correctly skipped. What must NOT be skipped is an entry the framework
// cannot classify -- silently discarding one here is the same fail-open
// `partitionUse` closes, so classify before filtering. Shared by both the
// loader and action legs; `source` names whichever one called it so the
// error points at the right `use` array.
//
// The `runs === 'server'` narrowing lives at each leg's call site, where the
// scope is a literal. Classification proves `runs` and nothing else: the scope
// an entry was authored for is a guarantee of the `use` array's own type
// (`LoaderUse` / `ActionUse`), which this boundary reads as `unknown`.
function classifiedUse(
  use: ReadonlyArray<unknown> | undefined,
  source: string
): ReadonlyArray<Middleware> {
  return partitionUse(use ?? [], source).middleware;
}

export function createCaller(c: Context): ServerCaller {
  return callerFor(c, c.req.raw.signal);
}

/**
 * A caller whose units run under `signal`: the request's own, or the signal of
 * the unit making the calls, so that unit's deadline also aborts what it
 * started.
 */
export function callerFor(c: Context, signal: AbortSignal): ServerCaller {
  const caller: ServerCaller = {
    call: ((ref: unknown, arg?: unknown) =>
      isInternalLoaderRef(ref)
        ? callLoader(
            c,
            signal,
            ref,
            // The erased-impl seam: the public overloads guarantee this shape.
            arg as CallStreamOptions | undefined
          )
        : callAction(
            c,
            signal,
            ref as ServerActionView,
            arg
          )) as ServerCaller['call'],
  };
  return caller;
}

// Run `inner` in the active request scope when one exists (so the loader cache
// and request-scoped state are shared with the outer request), else open a
// fresh scope bound to `c` for the standalone (test) path.
async function inScope<T>(c: Context, inner: () => Promise<T>): Promise<T> {
  return getRequestStore()
    ? inner()
    : runRequestScope(inner, { honoContext: c });
}

async function callLoader<T>(
  c: Context,
  callerSignal: AbortSignal,
  ref: InternalLoaderRef<T, boolean>,
  opts: CallStreamOptions | undefined
): Promise<CallResult<T>> {
  const location = opts?.location;
  // Compose the caller-supplied signal (streaming calls: lets the caller abort
  // the stream it is draining) with the signal this caller runs under.
  const { middleware: serverMw, signal } = armTimeout(
    classifiedUse(
      ref.use,
      `the loader's own \`use\` for ${ref.__moduleKey ?? '<unkeyed>'}`
    ).filter((m): m is ServerMiddleware<'loader'> => m.runs === 'server'),
    opts?.signal ? AbortSignal.any([callerSignal, opts.signal]) : callerSignal
  );
  const ctx: ServerLoaderCtx = {
    scope: 'loader',
    c,
    signal,
    location: {
      path: location?.path ?? c.req.path,
      pathParams: location?.pathParams ?? {},
      searchParams: location?.searchParams ?? {},
    },
    module: ref.__moduleKey ?? '',
    loader: ref.__loaderName ?? '',
  };
  const dispatch = await inScope(c, () =>
    dispatchServer<T, 'loader'>({
      middleware: serverMw,
      ctx,
      inner: async () => {
        const { pathParams, searchParams } = await coerceLoaderLocation(
          { searchSchema: ref.searchSchema, paramsSchema: ref.paramsSchema },
          location?.pathParams ?? {},
          location?.searchParams ?? {}
        );
        const value = await ref.fn({
          c,
          location: {
            path: location?.path ?? c.req.path,
            pathParams,
            searchParams,
          },
          signal,
          call: callerFor(c, signal).call,
        } as Parameters<typeof ref.fn>[0]);
        if (isOutcome(value)) throw value;
        return value as T;
      },
    })
  );
  return dispatch.kind === 'ok'
    ? { ok: true, value: dispatch.value }
    : { ok: false, outcome: dispatch.outcome };
}

async function callAction<TResult>(
  c: Context,
  callerSignal: AbortSignal,
  ref: ServerActionView,
  payload: unknown
): Promise<CallResult<TResult>> {
  if (typeof ref !== 'function') {
    throw new Error(
      'hono-preact: call() expected a loader or an action, but got a value ' +
        'that is neither.'
    );
  }
  const { middleware: serverMw, signal } = armTimeout(
    classifiedUse(ref.use, "the action's own `use`").filter(
      (m): m is ServerMiddleware<'action'> => m.runs === 'server'
    ),
    callerSignal
  );
  const ctx: ServerActionCtx = {
    scope: 'action',
    c,
    signal,
    module: ref.__module ?? '',
    action: ref.__action ?? '',
    payload,
  };
  const dispatch = await inScope(c, () =>
    dispatchServer<TResult, 'action'>({
      middleware: serverMw,
      ctx,
      inner: async () => {
        const effective = ref.input
          ? await coerceActionInput(ref.input, payload)
          : payload;
        const value = await ref(
          { c, signal, call: callerFor(c, signal).call },
          effective
        );
        if (isOutcome(value)) throw value;
        return value as TResult;
      },
    })
  );
  return dispatch.kind === 'ok'
    ? { ok: true, value: dispatch.value }
    : { ok: false, outcome: dispatch.outcome };
}
