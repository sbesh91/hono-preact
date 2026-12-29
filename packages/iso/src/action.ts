import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Context } from 'hono';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import { useInvalidate, type InvalidateInput } from './use-invalidate.js';
import type {
  ActionUse,
  ActionUseElements,
  DenyOf,
} from './internal/use-types.js';
import { beginSubmit, endSubmit } from './internal/form-submit-store.js';
import { createActionOutcomeRecorder } from './internal/action-outcome-recorder.js';
import { runSchemaGate } from './internal/action-schema-gate.js';
import {
  createSubmissionChannel,
  registerActionInternals,
  type ActionInternals,
  type SubmissionChannel,
} from './internal/action-internals.js';
import {
  decodeActionResponse,
  toDenyRecord,
} from './internal/action-envelope.js';
import type { DenyRecord } from './internal/deny-record.js';
import { applyDecodedOutcome } from './internal/decoded-outcome.js';
import { validateTimeoutMs, timeoutMessage } from './internal/timeout.js';
import type { Serialize } from './internal/serialize.js';
import type { ServerCaller } from './server-caller.js';
import { FORM_MODULE_FIELD, FORM_ACTION_FIELD } from './internal/contract.js';
import { toError } from './internal/to-error.js';
import { applyChannelHeaders } from './internal/channel-sink.js';

export type ActionRef<
  TPayload,
  TResult,
  TChunk = never,
  TDenyData = unknown,
> = {
  readonly __module: string;
  readonly __action: string;
  readonly __phantom?: readonly [TPayload, TResult, TChunk];
  // One signature per options arm rather than one taking the union: TypeScript
  // resolves a contextual callback parameter against a single signature, but
  // gives up (leaving the parameter an implicit `any`) when the options type is
  // a union offering two callback arities. Splitting on the `onMutate`
  // discriminant is what types `onError: (err) => ...` as `Error`.
  useAction<TSnapshot = unknown>(
    options: UseActionWithMutate<TPayload, TResult, TChunk, TSnapshot>
  ): UseActionResult<TPayload, TResult, TDenyData>;
  useAction(
    options?: UseActionWithoutMutate<TPayload, TResult, TChunk>
  ): UseActionResult<TPayload, TResult, TDenyData>;
  // Third signature, for a caller forwarding an options value that is already
  // typed as the union (a wrapper hook, say). Object literals never reach it:
  // they match one of the two arms above first, which is what keeps their
  // callback parameters inferred.
  useAction<TSnapshot = unknown>(
    options?: UseActionOptions<TPayload, TResult, TChunk, TSnapshot>
  ): UseActionResult<TPayload, TResult, TDenyData>;
};

export type ActionCtx = {
  c: Context;
  signal: AbortSignal;
  call: ServerCaller['call'];
};

export type ActionFn<TPayload, TResult, TChunk = never> =
  | ((ctx: ActionCtx, payload: TPayload) => Promise<TResult>)
  | ((ctx: ActionCtx, payload: TPayload) => Promise<ReadableStream<TChunk>>)
  | ((
      ctx: ActionCtx,
      payload: TPayload
    ) => AsyncGenerator<TChunk, TResult, unknown>);

export type DefineActionOptions<
  TChunk = never,
  TResult = unknown,
  U extends ActionUseElements = ActionUseElements,
> = {
  /**
   * Per-action middleware and (for streaming actions) stream observers.
   * Attached to the function as a non-enumerable property; the
   * page-actions-handler reads it through the typed `ActionEntry` map built at
   * module-load time (`packages/server/src/page-actions-handler.ts`).
   */
  use?: U & ActionUse<TChunk, TResult, boolean>;
  /**
   * Per-action timeout in milliseconds. When omitted, the handler applies
   * its configured default (30s). Pass `false` to disable the timeout for
   * this action.
   */
  timeoutMs?: number | false;
  /**
   * Standard Schema validating the action payload. When provided, the handler
   * receives the schema's validated output (`InferOutput`) and the client-facing
   * stub's payload type is the same `InferOutput`. The server enforces it before
   * the handler runs; a failure becomes `deny(422)` with issues. The framework
   * does not coerce, the schema does (e.g. `z.coerce.number()`).
   */
  input?: StandardSchemaV1;
};

/** `DefineActionOptions` plus the fields the framework sets. */
export type InternalActionOptions<
  TChunk = never,
  TResult = unknown,
  U extends ActionUseElements = ActionUseElements,
> = DefineActionOptions<TChunk, TResult, U> & {
  /**
   * The module key the client-side `useAction` hook will reference in its
   * RPC envelope. Production wires this through the Vite plugin's
   * client-stub emission; test code can pass it directly to construct a
   * properly-shaped stub without bypassing the type system.
   */
  __module?: string;
  /** The action name the client-side `useAction` hook will reference. */
  __action?: string;
  /**
   * Set by `serverRoute(r).action(fn)` via `_defineRouteAction`. Threads the
   * action's owning route pattern so the page-actions handler resolves its
   * page-level `use` chain by that EXACT pattern rather than fuzzy-matching the
   * request URL. Read server-side off the function in `extractActions`
   * (`packages/server/src/page-action-resolvers.ts`).
   */
  __routeId?: string;
};

export class TimeoutError extends Error {
  readonly kind = 'timeout' as const;
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super(timeoutMessage(timeoutMs));
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

// `const U` on each overload is what makes the deny inference reach the caller:
// it captures the `use` array as a literal TUPLE, so each guard keeps its own
// `TDeny` instead of widening to the array's element type before `DenyOf` can
// read it. `U`'s default is the erased array shape, so an action with no `use`
// (or one holding a pre-typed array) degrades to `unknown` rather than `never`.
export function defineAction<
  TInput extends StandardSchemaV1,
  TResult,
  TChunk = never,
  const U extends ActionUseElements = ActionUseElements,
>(
  fn: ActionFn<StandardSchemaV1.InferOutput<TInput>, TResult, TChunk>,
  opts: DefineActionOptions<TChunk, TResult, U> & { input: TInput }
): ActionRef<StandardSchemaV1.InferOutput<TInput>, TResult, TChunk, DenyOf<U>>;
export function defineAction<
  TPayload,
  TResult,
  TChunk = never,
  const U extends ActionUseElements = ActionUseElements,
>(
  fn: ActionFn<TPayload, TResult, TChunk>,
  opts?: DefineActionOptions<TChunk, TResult, U>
): ActionRef<TPayload, TResult, TChunk, DenyOf<U>>;
export function defineAction(
  fn: ActionFn<unknown, unknown, unknown>,
  opts?: InternalActionOptions<unknown, unknown>
): ActionRef<unknown, unknown, unknown> {
  return makeActionRef(fn, opts);
}

/**
 * Builds every action ref. Overloads mirror `defineAction`, over the options
 * the framework may set. Tests use it to build a stub with a module and name.
 */
export function makeActionRef<
  TInput extends StandardSchemaV1,
  TResult,
  TChunk = never,
  const U extends ActionUseElements = ActionUseElements,
>(
  fn: ActionFn<StandardSchemaV1.InferOutput<TInput>, TResult, TChunk>,
  opts: InternalActionOptions<TChunk, TResult, U> & { input: TInput }
): ActionRef<StandardSchemaV1.InferOutput<TInput>, TResult, TChunk, DenyOf<U>>;
export function makeActionRef<
  TPayload,
  TResult,
  TChunk = never,
  const U extends ActionUseElements = ActionUseElements,
>(
  fn: ActionFn<TPayload, TResult, TChunk>,
  opts?: InternalActionOptions<TChunk, TResult, U>
): ActionRef<TPayload, TResult, TChunk, DenyOf<U>>;
export function makeActionRef(
  // `unknown` widens the impl to accept all overloads; the permissive types are
  // bounded here and do not escape to callers (each overload narrows them).
  fn: ActionFn<unknown, unknown, unknown>,
  opts?: InternalActionOptions<unknown, unknown>
): ActionRef<unknown, unknown, unknown> {
  validateTimeoutMs(opts?.timeoutMs, 'defineAction');
  // SHAPE NOTE: `ActionRef` describes the CLIENT-side shape produced by the
  // Vite plugin (`packages/vite/src/server-only.ts`) — an object with
  // `__module`, `__action`, and a `useAction` method. `defineAction` runs on
  // the SERVER side and returns the raw function with metadata attached via
  // `Object.defineProperty`. These are two different runtime shapes unified
  // under one type so consumers can import a server action and use it
  // identically on both sides; the plugin handles the substitution at the
  // value level. The `as unknown as` cast at the return is the single
  // bounded acknowledgement of this dual-shape contract. A future cleanup
  // could split into `ServerActionImpl` / `ActionRef` types if the lie
  // starts to bite, but for now it's localized and documented.
  //
  // `Object.defineProperty` is used instead of direct assignment so a frozen
  // module export (strict ESM, HMR-frozen modules) does not throw.
  // The key union pins the form-field constants to the typed ActionRef
  // property names at compile time; a divergence fails here, not at runtime.
  const attach = (
    key: 'use' | 'timeoutMs' | '__module' | '__action' | 'input' | '__routeId',
    value: unknown
  ) => {
    Object.defineProperty(fn, key, {
      value,
      configurable: true,
      writable: true,
      enumerable: false,
    });
  };
  if (opts?.use) attach('use', opts.use);
  if (opts?.timeoutMs !== undefined) attach('timeoutMs', opts.timeoutMs);
  if (opts?.input) attach('input', opts.input);
  if (opts?.__module !== undefined) attach(FORM_MODULE_FIELD, opts.__module);
  if (opts?.__action !== undefined) attach(FORM_ACTION_FIELD, opts.__action);
  if (opts?.__routeId !== undefined) attach('__routeId', opts.__routeId);
  return fn as unknown as ActionRef<unknown, unknown, unknown>;
}

/**
 * Internal route-binding helper used by `serverRoute(r).action(fn, opts)`.
 * Threads `__routeId` into the action metadata. NOT exported from `index.ts`;
 * imported directly from `action.js` by `server-route.ts` and tests only.
 *
 * A single signature (no public overloads) by design: unlike `_defineRouteLoader`
 * (whose overloads thread `LoaderCtx<...>` param typing inferred from the route),
 * an action's `ActionCtx` exposes no route params, so the route id is purely a
 * server-side page-use binding with nothing to infer. The caller-facing payload /
 * result / `input` typing lives on `RouteBinder.action`'s overloads
 * (`server-route.ts`); this helper only forwards `fn` and the extra `__routeId`.
 */
export function _defineRouteAction(
  routeId: string,
  fn: ActionFn<unknown, unknown, unknown>,
  opts?: DefineActionOptions<unknown, unknown>
): ActionRef<unknown, unknown, unknown> {
  return makeActionRef(fn, { ...opts, __routeId: routeId });
}

type UseActionOptionsCommon<TPayload, TChunk = never> = {
  /**
   * How to update loader caches after the action commits. Two orthogonal
   * decisions:
   *
   * - `clear`: loader caches to clear. Each ref's `.invalidate()` is called
   *   (cache cleared, no immediate refetch).
   * - `refetchActive`: re-RUN the active page's loader, the one wrapping this
   *   `useAction` call. Triggers a real fetch through `/__loaders`; it is NOT
   *   a no-op even when nothing observable changed. Defaults to true when the
   *   active loader appears in `clear`.
   *
   * Omit entirely to do nothing. See `/docs/reloading` for the full model.
   */
  invalidate?: InvalidateInput;
  // Chunks arrive over the wire as JSON, so the client sees `Serialize<TChunk>`.
  onChunk?: (chunk: Serialize<TChunk>) => void;
  /**
   * Opt-in client-side Standard Schema pre-validation, for `mutate` and for a
   * `<Form>` given this action. Pass the SAME Standard Schema the action declares as its
   * `input` (author it in a shared, non-`.server` module so the browser can
   * import it); it is typed to the action's payload, so a mismatched schema is a
   * compile error. When set, the payload is validated before the request
   * and, on failure, rejected locally as the same `deny(422)` the server would
   * produce (no round-trip). Fails open: if the schema's validate throws, the
   * request proceeds and the server validates authoritatively. The client never
   * coerces the sent payload; the server re-validates and coerces.
   */
  schema?: StandardSchemaV1<unknown, TPayload>;
};

/**
 * Options when `onMutate` is provided. `onSuccess` / `onError` receive the
 * value `onMutate` returned for this specific mutation as the second
 * parameter, so concurrent calls can be paired with their own snapshot.
 */
export type UseActionWithMutate<TPayload, TResult, TChunk, TSnapshot> =
  UseActionOptionsCommon<TPayload, TChunk> & {
    onMutate: (payload: TPayload) => TSnapshot;
    onError?: (err: Error, snapshot: TSnapshot) => void;
    onSuccess?: (data: Serialize<TResult>, snapshot: TSnapshot) => void;
  };

/**
 * Options when `onMutate` is not provided. `onSuccess` / `onError` take
 * only the result / error — there is no snapshot to thread through.
 */
export type UseActionWithoutMutate<TPayload, TResult, TChunk> =
  UseActionOptionsCommon<TPayload, TChunk> & {
    onMutate?: undefined;
    onError?: (err: Error) => void;
    onSuccess?: (data: Serialize<TResult>) => void;
  };

/**
 * Discriminated by `onMutate`. Providing `onMutate` requires the
 * `onSuccess` / `onError` callbacks to accept the snapshot; omitting
 * `onMutate` types those callbacks as single-argument.
 */
export type UseActionOptions<
  TPayload,
  TResult,
  TChunk = never,
  TSnapshot = unknown,
> =
  | UseActionWithMutate<TPayload, TResult, TChunk, TSnapshot>
  | UseActionWithoutMutate<TPayload, TResult, TChunk>;

/**
 * The value `mutate` resolves to. A five-arm discriminated union, keyed
 * uniformly on `kind`, so callers can chain on success without awaiting then
 * probing the hook's `data`/`error` state, and without leaking unhandled
 * rejections in fire-and-forget callers.
 *
 * - Success: `{ ok: true, kind: 'success', data }`. `data` is `undefined` for
 *   streaming actions that close without emitting a `result` SSE event (the
 *   type reflects this honestly: callers must narrow before using `data`).
 * - Navigated: `{ ok: true, kind: 'navigated' }`. The action issued a
 *   same-origin redirect and navigation is in flight. There is no result
 *   value, `onSuccess` does not fire, and the component this was called from
 *   is probably unmounting: do not assume it is still mounted after awaiting
 *   this arm. Declared loaders are NOT invalidated, because the redirect is
 *   a full document load: the destination receives a fresh SSR payload and
 *   fresh in-memory loader caches, and client-side invalidation cannot affect it.
 * - Denied: `{ ok: false, kind: 'deny', deny }`. A guard (or a schema) refused
 *   the request. `deny` is the structured envelope -- status, message, the
 *   optional typed `code`, and `data` typed as the action's inferred deny
 *   type -- so a caller can branch on the REASON without re-parsing a message
 *   string. This is the parity the loader path gets from `LoaderDenyError`.
 * - Aborted: `{ ok: false, kind: 'aborted', error }`. The mutation was
 *   cancelled (unmount or a caller-supplied `signal`), not failed. `onError`
 *   still fires, so an optimistic wrapper reverts its pending entry instead
 *   of stranding it, but the hook's `error` state is deliberately NOT set: a
 *   cancellation is not a rendered failure. A deny that was already decided
 *   before the abort still reports `kind: 'deny'`, never `'aborted'`: the
 *   server's answer takes precedence over the client giving up on waiting
 *   for it.
 * - Failed: `{ ok: false, kind: 'error', error }`. Everything else: a thrown
 *   handler, a transport failure, a timeout, a malformed envelope.
 *
 * The deny and error arms write the hook's `error` state; `onError` fires for
 * both except the client-side schema pre-validation deny, which short-circuits
 * before any request. Existing UI that renders `error` is unchanged; the
 * structure is additive to the RETURN value only.
 */
export type MutateResult<TResult, TDenyData = unknown> =
  | { ok: true; kind: 'success'; data: Serialize<TResult> | undefined }
  | { ok: true; kind: 'navigated' }
  | { ok: false; kind: 'deny'; deny: DenyRecord<TDenyData> }
  | { ok: false; kind: 'aborted'; error: Error }
  | { ok: false; kind: 'error'; error: Error };

export type UseActionResult<TPayload, TResult, TDenyData = unknown> = {
  mutate: (
    payload: TPayload,
    opts?: { signal?: AbortSignal }
  ) => Promise<MutateResult<TResult, TDenyData>>;
  pending: boolean;
  error: Error | null;
  data: Serialize<TResult> | null;
};

function hasFileValues(payload: unknown): boolean {
  if (typeof File === 'undefined') return false;
  if (typeof payload !== 'object' || payload === null) return false;
  return Object.values(payload as Record<string, unknown>).some(
    (v) => v instanceof File
  );
}

function toFormData(payload: unknown): FormData {
  const fd = new FormData();
  for (const [key, value] of Object.entries(
    payload as Record<string, unknown>
  )) {
    if (key === FORM_MODULE_FIELD || key === FORM_ACTION_FIELD) continue;
    if (value instanceof File || typeof value === 'string') {
      fd.append(key, value);
    } else {
      fd.append(key, JSON.stringify(value));
    }
  }
  return fd;
}

/**
 * The terminal outcome of consuming a streaming action response: at most one
 * `result` value and at most one `error`. The caller checks `error` first (a
 * terminal `error` / `timeout` event, or a malformed `result`, supersedes any
 * value), then surfaces `result` when present, then falls back to
 * `data: undefined` for a stream that closed without a `result` event.
 */
type DecodedActionStream<TResult> = {
  result: Serialize<TResult> | undefined;
  error: Error | null;
};

/**
 * Drain the SSE body of a streaming action to its terminal outcome. `message`
 * events are forwarded to `onChunk` as they arrive; `result` / `timeout` /
 * `error` events resolve into the returned `{ result, error }`. Keeping this off
 * `useAction`'s mutate callback lets that callback read as request-build →
 * dispatch → record without the event-decode loop inlined. The `sse-decoder`
 * import stays dynamic here so it is only pulled in when a streaming response
 * actually arrives.
 */
async function decodeActionStream<TResult, TChunk>(
  body: NonNullable<Response['body']>,
  onChunk: ((chunk: Serialize<TChunk>) => void) | undefined
): Promise<DecodedActionStream<TResult>> {
  const { readSSE } = await import('./internal/sse-decoder.js');
  let result: Serialize<TResult> | undefined;
  let error: Error | null = null;
  for await (const ev of readSSE(body)) {
    if (ev.event === 'message') {
      try {
        onChunk?.(JSON.parse(ev.data) as Serialize<TChunk>);
      } catch {
        // malformed JSON in stream: skip
      }
    } else if (ev.event === 'result') {
      try {
        result = JSON.parse(ev.data) as Serialize<TResult>;
      } catch (e) {
        error = new Error(
          `Malformed result event in stream: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    } else if (ev.event === 'timeout') {
      try {
        const parsed = JSON.parse(ev.data) as { timeoutMs?: number };
        error = new TimeoutError(parsed.timeoutMs ?? 0);
      } catch (e) {
        error = new Error(
          `Malformed timeout event in stream: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    } else if (ev.event === 'error') {
      try {
        const parsed = JSON.parse(ev.data) as {
          message?: string;
          name?: string;
        };
        error = new Error(parsed.message ?? 'Streamed error');
        if (parsed.name) error.name = parsed.name;
      } catch (e) {
        error = new Error(
          `Malformed error event in stream: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }
  }
  return { result, error };
}

/**
 * Overloaded on the presence of `onMutate` rather than taking the options union
 * directly. A contextual callback parameter resolves against a single candidate
 * signature; offered a union with two callback arities, TypeScript resolves
 * nothing and the parameter falls back to an implicit `any`. Each overload
 * hands the checker one shape, so `onError: (err) => ...` types as `Error` and
 * the `onMutate` arm still threads its snapshot through as the second argument.
 *
 * A third signature accepts the options union itself, so a wrapper forwarding
 * an already-typed options value still resolves; an object literal matches one
 * of the two arms above first and never reaches it.
 *
 * The type-parameter list is identical across all three so an explicit type
 * argument means the same thing whichever one resolves.
 */
export function useAction<
  TPayload,
  TResult,
  TChunk = never,
  TSnapshot = unknown,
  TDenyData = unknown,
>(
  stub: ActionRef<TPayload, TResult, TChunk, TDenyData>,
  options: UseActionWithMutate<TPayload, TResult, TChunk, TSnapshot>
): UseActionResult<TPayload, TResult, TDenyData>;
export function useAction<
  TPayload,
  TResult,
  TChunk = never,
  TSnapshot = unknown,
  TDenyData = unknown,
>(
  stub: ActionRef<TPayload, TResult, TChunk, TDenyData>,
  options?: UseActionWithoutMutate<TPayload, TResult, TChunk>
): UseActionResult<TPayload, TResult, TDenyData>;
export function useAction<
  TPayload,
  TResult,
  TChunk = never,
  TSnapshot = unknown,
  TDenyData = unknown,
>(
  stub: ActionRef<TPayload, TResult, TChunk, TDenyData>,
  options?: UseActionOptions<TPayload, TResult, TChunk, TSnapshot>
): UseActionResult<TPayload, TResult, TDenyData>;
export function useAction<
  TPayload,
  TResult,
  TChunk = never,
  TSnapshot = unknown,
  TDenyData = unknown,
>(
  stub: ActionRef<TPayload, TResult, TChunk, TDenyData>,
  options?: UseActionOptions<TPayload, TResult, TChunk, TSnapshot>
): UseActionResult<TPayload, TResult, TDenyData> {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // The hook surfaces the wire value (`Serialize<TResult>`), not the
  // server-side `TResult`: the result was JSON round-tripped to reach here.
  const [data, setData] = useState<Serialize<TResult> | null>(null);
  const applyInvalidate = useInvalidate();

  const stubRef = useRef(stub);
  stubRef.current = stub;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // In-flight AbortControllers for this hook instance. Unmount aborts all of
  // them. We deliberately do NOT abort a prior controller when a new mutate
  // starts: concurrent mutations are frequently intentional (a row of
  // independent saves), so fire-many semantics are preserved.
  const inflightRef = useRef<Set<AbortController>>(new Set());
  // Layout cleanup: runs synchronously on unmount. Preact 11 defers passive
  // (useEffect) cleanup past the next paint, which would let a response that
  // lands in that window run onSuccess / invalidate for a component that is gone.
  useLayoutEffect(
    () => () => {
      for (const ctrl of inflightRef.current) ctrl.abort();
      inflightRef.current.clear();
    },
    []
  );

  const channelRef = useRef<SubmissionChannel<TPayload> | null>(null);
  channelRef.current ??= createSubmissionChannel<TPayload>();
  const channel = channelRef.current;

  const submit = useCallback<
    ActionInternals<TPayload, TResult, TDenyData>['submit']
  >(async (payload, opts) => {
    // Client pre-validation gate: see `internal/action-schema-gate.ts`.
    // The `!aborted` guard is load-bearing: a signal that was already
    // aborted before mutate was called must fall through to the request
    // path, which unwinds the abort through the in-flight machinery.
    const gateStub = stubRef.current;
    const schema = optionsRef.current?.schema;
    if (schema && !opts?.signal?.aborted) {
      const decision = await runSchemaGate({
        schema,
        payload,
        signal: opts?.signal,
        recorder: createActionOutcomeRecorder(
          gateStub.__module,
          gateStub.__action,
          payload
        ),
      });
      if (decision.kind === 'aborted') {
        return {
          ok: false,
          kind: 'aborted',
          error: toError(opts?.signal?.reason),
        };
      }
      if (decision.kind === 'denied') {
        setError(new Error(decision.message));
        // The deny arm, for parity with the server's authoritative 422: the
        // same logical failure must not report a different `kind` (or a
        // different field) depending on whether the client happened to catch
        // it first. The issues ride `issues`, never `data`: `data` is typed
        // as the action's inferred deny type, which the framework's
        // validation envelope is not.
        return {
          ok: false,
          kind: 'deny',
          deny: {
            status: 422,
            message: decision.message,
            issues: decision.issues,
          },
        };
      }
    }

    const controller = new AbortController();
    inflightRef.current.add(controller);
    const onCallerAbort = () => controller.abort();
    if (opts?.signal) {
      if (opts.signal.aborted) controller.abort();
      else opts.signal.addEventListener('abort', onCallerAbort);
    }

    // Drop this submission, and stay pending while any other is in flight.
    const finish = () => {
      inflightRef.current.delete(controller);
      setPending(inflightRef.current.size > 0);
    };

    setPending(true);
    setError(null);
    opts?.onStart?.();
    const endSubmission = channel.begin(payload);

    const currentStub = stubRef.current;
    const currentOptions = optionsRef.current;

    // Resolve the callback discriminant once for this mutation. The runtime
    // value `callbacks` carries the typed onSuccess/onError handlers plus
    // the snapshot (when onMutate is set) so subsequent invokeSuccess /
    // invokeError calls don't need to re-narrow currentOptions.
    type Callbacks =
      | {
          kind: 'with-mutate';
          snapshot: TSnapshot;
          onSuccess?: (data: Serialize<TResult>, snapshot: TSnapshot) => void;
          onError?: (err: Error, snapshot: TSnapshot) => void;
        }
      | {
          kind: 'without-mutate';
          onSuccess?: (data: Serialize<TResult>) => void;
          onError?: (err: Error) => void;
        };

    const callbacks: Callbacks = currentOptions?.onMutate
      ? {
          kind: 'with-mutate',
          snapshot: currentOptions.onMutate(payload),
          onSuccess: currentOptions.onSuccess,
          onError: currentOptions.onError,
        }
      : {
          kind: 'without-mutate',
          onSuccess: currentOptions?.onSuccess,
          onError: currentOptions?.onError,
        };

    const invokeSuccess = (data: Serialize<TResult>) => {
      if (callbacks.kind === 'with-mutate') {
        callbacks.onSuccess?.(data, callbacks.snapshot);
      } else {
        callbacks.onSuccess?.(data);
      }
    };
    const invokeError = (err: Error) => {
      if (callbacks.kind === 'with-mutate') {
        callbacks.onError?.(err, callbacks.snapshot);
      } else {
        callbacks.onError?.(err);
      }
    };

    const target =
      typeof window !== 'undefined'
        ? window.location.pathname + window.location.search
        : '/';

    let finalResult: Serialize<TResult> | undefined;
    // Set by the deny sink below, read by `failure` after the invocation
    // unwinds. A deny still THROWS (that is what keeps `error` state and
    // `onError` firing, and what unwinds past `applyInvalidate`); this local
    // is how the structured envelope survives that throw, since an `Error`
    // cannot carry the typed record without becoming a second public type.
    let denied: DenyRecord<TDenyData> | null = null;
    const failure = (e: Error): MutateResult<TResult, TDenyData> =>
      denied
        ? { ok: false, kind: 'deny', deny: denied }
        : { ok: false, kind: 'error', error: e };
    // Cancellation variant of `failure`: a deny the server already decided
    // still wins over the abort (the caller giving up on waiting does not
    // erase an answer that already arrived), so this defers to `failure`
    // when `denied` is set and only returns the aborted arm otherwise.
    const abortedFailure = (e: Error): MutateResult<TResult, TDenyData> =>
      denied ? failure(e) : { ok: false, kind: 'aborted', error: e };
    // Binds (module, action, payload) once and tracks whether any branch has
    // written to the store, so the outer catch's "only if nothing recorded"
    // rule cannot drift from the branches that set it. See
    // `internal/action-outcome-recorder.ts`.
    const recorder = createActionOutcomeRecorder(
      currentStub.__module,
      currentStub.__action,
      payload
    );
    beginSubmit(currentStub.__module, currentStub.__action);
    try {
      let response: Response;
      const fd =
        opts?.body ?? (hasFileValues(payload) ? toFormData(payload) : null);
      if (fd) {
        fd.set(FORM_MODULE_FIELD, currentStub.__module);
        fd.set(FORM_ACTION_FIELD, currentStub.__action);
        response = await fetch(target, {
          method: 'POST',
          headers: { Accept: 'application/json, text/event-stream;q=0.9' },
          body: fd,
          signal: controller.signal,
        });
      } else {
        response = await fetch(target, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream;q=0.9',
          },
          body: JSON.stringify({
            module: currentStub.__module,
            action: currentStub.__action,
            payload,
          }),
          signal: controller.signal,
        });
      }

      // Applied once, right after fetch resolves and above the content-type
      // branch, so both the streaming and JSON arms see it. A guard that
      // publishes on a streaming action must still reach the store even
      // though the streaming arm never calls decodeActionResponse.
      applyChannelHeaders(response.headers);

      const contentType = response.headers.get('Content-Type') ?? '';
      if (contentType.includes('text/event-stream') && response.body) {
        const { result: resultValue, error: streamError } =
          await decodeActionStream<TResult, TChunk>(
            response.body,
            currentOptions?.onChunk
          );

        if (streamError) {
          recorder.error(streamError.message);
          throw streamError;
        }
        if (resultValue !== undefined) {
          recorder.success(resultValue);
          endSubmission('settled');
          setData(resultValue);
          setError(null);
          finalResult = resultValue;
          invokeSuccess(resultValue);
        } else {
          // Streaming action closed without emitting a `result` event;
          // resolve with `data: undefined`. `onSuccess` is not called
          // in this branch since there is no result value to deliver
          // (matches the static-action path where onSuccess only fires
          // with a real value).
          finalResult = undefined;
          endSubmission('settled');
        }
      } else {
        // Uniform envelope path. All non-streaming responses carry a JSON
        // body shaped as { __outcome, ... } regardless of HTTP status.
        // Failures throw to the surrounding catch (which sets `error`/`data`
        // and returns `{ ok: false }`); success falls through to
        // `applyInvalidate` below; a same-origin redirect returns the
        // navigated arm without invalidating.
        const decoded = await decodeActionResponse(response);
        const navigated = applyDecodedOutcome(decoded, {
          success: (data) => {
            const result = data as Serialize<TResult>;
            recorder.success(result);
            endSubmission('settled');
            setData(result);
            setError(null);
            finalResult = result;
            invokeSuccess(result);
          },
          navigated: () => endSubmission('settled'),
          crossOriginRedirect: (message) => {
            throw new Error(message);
          },
          deny: (status, message, data, code) => {
            recorder.deny({ status, message, data, code });
            denied = toDenyRecord<TDenyData>({ status, message, data, code });
            throw new Error(message);
          },
          error: (message) => {
            recorder.error(message);
            throw new Error(message);
          },
          timeout: (timeoutMs, message) => {
            recorder.error(message);
            throw new TimeoutError(timeoutMs);
          },
          unknown: (outcome) => {
            throw new Error(`Unknown action outcome: ${outcome}`);
          },
          malformed: (httpStatus) => {
            throw new Error(`Malformed envelope (HTTP ${httpStatus})`);
          },
        });
        if (navigated) {
          // Same-origin redirect issued and navigation is in flight. Settle
          // rather than parking forever: an unsettled promise dead-ends
          // `await mutate()`, never runs `.finally()`, and leaks. Do NOT
          // invalidate here: assignSafeRedirect drives this through
          // `window.location.assign`, a full document load, so the
          // destination gets a fresh SSR payload and fresh in-memory
          // loader caches. Nothing invalidated client-side can affect it,
          // and issuing one races the document teardown.
          // finish() is a no-op after unmount, same as the abort branch
          // below: navigation may be slow, blocked, or cancelled, and the
          // component this was called from can still be mounted to observe
          // it, so the framework must not leave `pending` stuck at true.
          finish();
          return { ok: true, kind: 'navigated' };
        }
      }

      applyInvalidate(currentOptions?.invalidate);
    } catch (err) {
      const e = toError(err);
      if (controller.signal.aborted) {
        // Cancelled (unmount or caller signal). Do not persist an error
        // outcome, but run onError so an optimistic wrapper reverts its
        // pending entry instead of stranding it. finish() is a no-op
        // after unmount.
        endSubmission('reverted');
        invokeError(e);
        finish();
        return abortedFailure(e);
      }
      // Write to the store only for unclassified errors (network failures,
      // parse errors); a branch that already classified this keeps its
      // richer record.
      recorder.fallbackError(e.message);
      endSubmission('reverted');
      setError(e);
      invokeError(e);
      finish();
      return failure(e);
    } finally {
      inflightRef.current.delete(controller);
      opts?.signal?.removeEventListener('abort', onCallerAbort);
      endSubmit(currentStub.__module, currentStub.__action);
    }
    finish();
    return { ok: true, kind: 'success', data: finalResult };
  }, []);

  const mutate = useCallback<
    UseActionResult<TPayload, TResult, TDenyData>['mutate']
  >((payload, opts) => submit(payload, { signal: opts?.signal }), []);

  const internalsRef = useRef<ActionInternals<
    TPayload,
    TResult,
    TDenyData
  > | null>(null);
  if (!internalsRef.current) {
    internalsRef.current = {
      get module() {
        return stubRef.current.__module;
      },
      get action() {
        return stubRef.current.__action;
      },
      get schema() {
        return optionsRef.current?.schema;
      },
      inFlight: channel.inFlight,
      subscribe: channel.subscribe,
      submit,
    };
    registerActionInternals(mutate, internalsRef.current);
  }

  return { mutate, pending, error, data };
}
