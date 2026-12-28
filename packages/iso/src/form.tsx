import type { ComponentChildren, InputEventHandler, JSX } from 'preact';
import type { DistributiveOmit } from './internal/element-props.js';
import {
  useState,
  useCallback,
  useMemo,
  useRef,
  useEffect,
  useLayoutEffect,
  useId,
} from 'preact/hooks';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type { ActionRef } from './action.js';
import { OPTIMISTIC_BRAND } from './internal/optimistic-brand.js';
import type { UseOptimisticActionResult } from './optimistic-action.js';
import type { OptimisticHandle } from './optimistic.js';
import { beginSubmit, endSubmit } from './internal/form-submit-store.js';
import { FORM_MODULE_FIELD, FORM_ACTION_FIELD } from './internal/contract.js';
import { toError } from './internal/to-error.js';
import { collectFormData } from './internal/form-data.js';
import {
  setLastActionResult,
  getLastActionResult,
} from './internal/action-result-store.js';
import { decodeActionResponse } from './internal/action-envelope.js';
import { applyChannelHeaders } from './internal/channel-sink.js';
import { applyDecodedOutcome } from './internal/decoded-outcome.js';
import type { Serialize } from './internal/serialize.js';
import { useInvalidate, type InvalidateInput } from './use-invalidate.js';
import {
  validateWithSchema,
  mapIssuesToFields,
  logClientSchemaThrew,
} from './validate.js';
import { getValidationIssues } from './get-validation-issues.js';
import { useActionResult } from './use-action-result.js';
import {
  FieldErrorsContext,
  FieldErrorPrefixContext,
  type FieldErrorsMap,
} from './internal/field-errors-context.js';
import { createFieldErrorStore } from './internal/field-error-signal.js';

/**
 * The `action` prop accepts either a plain action stub or the branded value
 * returned by `useOptimisticAction`. The union lets `<Form>` discover the
 * optimistic apply via `OPTIMISTIC_BRAND in action` narrowing without
 * casting away the type.
 *
 * The `never` chunk-type argument on `ActionRef` pins out streaming actions:
 * an action declared with a chunk type has `ActionRef<…, …, TChunk>` with
 * `TChunk` not assignable to `never`, so it fails to satisfy this prop and is a
 * compile error here. That is an honest guarantee, not an accident -- `<Form>`
 * sends `Accept: application/json` (see the submit handler) and reads a single
 * JSON outcome via `decodeActionResponse`; it has no SSE chunk sink, so a
 * streaming action is structurally inadmissible. Streaming actions go through
 * `useAction`, which carries the chunk type and an `onChunk` reader.
 */
type FormActionInput<TPayload, TResult> =
  | ActionRef<TPayload, TResult, never>
  | UseOptimisticActionResult<TPayload, TResult, unknown>;

export type FormProps<TPayload, TResult> = DistributiveOmit<
  JSX.IntrinsicElements['form'],
  'action' | 'method' | 'onSubmit' | 'enctype'
> & {
  action: FormActionInput<TPayload, TResult>;
  children?: ComponentChildren;
  onSuccess?: (
    data: Serialize<TResult>,
    helpers: { reset: (fields?: string[]) => void }
  ) => void;
  onError?: (err: Error) => void;
  invalidate?: InvalidateInput;
  reset?: boolean;
  /**
   * Opt-in client-side pre-validation. Pass the SAME Standard Schema the action
   * declares as its `input` (author it in a shared, non-`.server` module so the
   * browser can import it). Typed to the action's payload so a mismatched schema
   * is a compile error. On submit the form runs it and blocks the POST on
   * failure; the server still re-validates authoritatively.
   */
  schema?: StandardSchemaV1<unknown, TPayload>;
};

function resetFormFields(formEl: HTMLFormElement, fields?: string[]): void {
  if (!fields) {
    formEl.reset();
    return;
  }
  for (const name of fields) {
    const el = formEl.elements.namedItem(name);
    const nodes = el instanceof RadioNodeList ? Array.from(el) : el ? [el] : [];
    for (const node of nodes) {
      if (node instanceof HTMLInputElement) {
        if (node.type === 'checkbox' || node.type === 'radio')
          node.checked = node.defaultChecked;
        else node.value = node.defaultValue;
      } else if (node instanceof HTMLTextAreaElement) {
        node.value = node.defaultValue;
      } else if (node instanceof HTMLSelectElement) {
        for (const opt of Array.from(node.options))
          opt.selected = opt.defaultSelected;
      }
    }
  }
}

function hasOptimisticBrand<TPayload, TResult>(
  action: FormActionInput<TPayload, TResult>
): action is UseOptimisticActionResult<TPayload, TResult, unknown> {
  return OPTIMISTIC_BRAND in action;
}

export function Form<TPayload, TResult>({
  action,
  children,
  onSuccess,
  onError,
  invalidate,
  reset,
  schema,
  onInput: consumerOnInput,
  ...rest
}: FormProps<TPayload, TResult>) {
  const [pending, setPending] = useState(false);
  const [clientErrors, setClientErrors] = useState<FieldErrorsMap>({});
  // A stable per-Form prefix so `<FieldError>` ids are unique across forms and
  // `useFieldErrorProps` can wire `aria-describedby` to them.
  const fieldErrorPrefix = useId();
  // The per-field error store: created once for this Form instance (mirrors
  // `use-room.ts`'s `createSignalRoster` ref) and driven below from the
  // merged `fieldErrors`. Kept as a stable object across renders so
  // `<FieldErrorsContext.Provider value={fieldErrorStore}>` never changes
  // reference -- only `setAll`'s per-field signal writes propagate, which is
  // what gives descendants their per-field granularity.
  const fieldErrorStoreRef = useRef<ReturnType<
    typeof createFieldErrorStore
  > | null>(null);
  if (!fieldErrorStoreRef.current) {
    fieldErrorStoreRef.current = createFieldErrorStore();
  }
  const fieldErrorStore = fieldErrorStoreRef.current;
  const [clearedServerFields, setClearedServerFields] = useState<Set<string>>(
    () => new Set()
  );
  const schemaRef = useRef(schema);
  schemaRef.current = schema;
  // hasSubmittedRef: true once the user has attempted the first submit.
  // Before that, handleInput stays quiet (validating mode not yet active).
  const hasSubmittedRef = useRef(false);
  // Debounce timer ref for live revalidation.
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Sequence guard so a stale async revalidation cannot overwrite a newer one.
  const inputSeq = useRef(0);

  // Clear the debounce timer on unmount so a pending revalidation cannot call
  // setClientErrors after the component has been torn down.
  useEffect(
    () => () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    },
    []
  );

  // Tracks all in-flight submit controllers so unmount can abort each one.
  // A Set (mirroring useAction's inflightRef) handles overlapping submits:
  // an earlier controller is not replaced when a second submit starts, so
  // a late-arriving response from the first cannot trigger window.location.reload
  // after unmount.
  const submitControllerRef = useRef<Set<AbortController>>(new Set());
  // Layout cleanup: runs synchronously on unmount. Preact 11 defers passive
  // (useEffect) cleanup past the next paint, which would let a response that
  // lands in that window reload or redirect a page the user already left.
  useLayoutEffect(
    () => () => {
      for (const ctrl of submitControllerRef.current) ctrl.abort();
      submitControllerRef.current.clear();
    },
    []
  );

  const moduleKey = action.__module;
  const actionName = action.__action;
  const applyInvalidate = useInvalidate();
  const lifecycle = useRef({ onSuccess, onError, invalidate, reset });
  lifecycle.current = { onSuccess, onError, invalidate, reset };

  const optimistic = useMemo(
    () => (hasOptimisticBrand(action) ? action[OPTIMISTIC_BRAND] : undefined),
    [action]
  );

  // When the server returns a fresh response it is authoritative: reset the
  // suppression set so server errors are displayed again.
  //
  // We compare the raw store entry reference (from getLastActionResult, which
  // returns the same Map value object across renders until a new result is
  // stored) rather than a derived result object (which would be recreated on
  // every render) or submittedPayload (which can be a new object reference even
  // when the underlying data has not changed in some runtimes).
  //
  // Derived-state-during-render: if the store entry changed, reset
  // clearedServerFields synchronously before the current render paints.
  // This avoids a useEffect round-trip that can cause a flicker where
  // the cleared set is reset AFTER the child tree sees it.
  const storeEntry = getLastActionResult(action);
  const prevStoreEntryRef = useRef<
    ReturnType<typeof getLastActionResult> | undefined
  >(undefined);
  if (prevStoreEntryRef.current !== storeEntry) {
    prevStoreEntryRef.current = storeEntry;
    if (clearedServerFields.size > 0) {
      // A new server result arrived; discard any optimistic suppressions.
      // setClearedServerFields during render is the React/Preact-approved
      // derived-state pattern (analogous to getDerivedStateFromProps): it
      // schedules a synchronous re-render with the new state before painting.
      setClearedServerFields(new Set());
    }
  }

  // Split into two memos: server errors only recompute when the server result
  // changes; fieldErrors recomputes on keystroke (when clientErrors updates).
  //
  // useActionResult returns a `ReadonlySignal` projecting both the
  // browser-global action-result store AND the request-scoped
  // ActionResultContext (the SSR / no-JS deny re-render path). Reading
  // `.value` during render subscribes this component (Preact's signals
  // integration auto-tracks any `.value` read in a function component's
  // render). Keying the memo on the deny result's underlying data object
  // keeps it stable across unrelated re-renders: useActionResult re-wraps
  // into a new object each recompute, but for a deny its `.data` points at
  // the same stable store/context object until a fresh result arrives. For
  // non-deny results the key is null (no issues).
  const serverResult = useActionResult(
    action as ActionRef<TPayload, TResult, never>
  ).value;
  const serverErrors = useMemo<FieldErrorsMap>(
    () => mapIssuesToFields(getValidationIssues(serverResult)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [serverResult?.kind === 'deny' ? serverResult.data : null]
  );

  // Merge: server errors minus optimistically-cleared fields, then client
  // errors override (live revalidation is always the freshest signal).
  const fieldErrors = useMemo<FieldErrorsMap>(() => {
    const out: FieldErrorsMap = {};
    for (const k of Object.keys(serverErrors)) {
      if (!clearedServerFields.has(k)) out[k] = serverErrors[k]!;
    }
    return { ...out, ...clientErrors };
  }, [serverErrors, clientErrors, clearedServerFields]);

  // Drive the per-field store from the merged map. `setAll` only touches
  // (and notifies) the per-field signals whose messages actually changed, so
  // this unconditional call every render is cheap and does not spuriously
  // re-render an unrelated field's consumer. Writing during render (not in a
  // `useEffect`) means the very first render -- including the server-seeded
  // no-JS/SSR deny path, where `serverErrors` already reflects
  // `ActionResultContext` -- has the store populated before any descendant
  // reads it, so first paint matches the server.
  fieldErrorStore.setAll(fieldErrors);

  const handleSubmit = useCallback(
    async (e: Event) => {
      e.preventDefault();
      // Validating mode begins at first submit.
      hasSubmittedRef.current = true;
      // Invalidate any in-flight debounced revalidation. A debounce whose timer
      // has already fired but whose async validate has not resolved yet will see
      // its captured seq become stale and bail without calling setClientErrors,
      // so the submit's own state writes always win.
      inputSeq.current += 1;
      // Cancel any pending debounced revalidation.
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }

      const formEl = e.currentTarget as HTMLFormElement;
      const resetForm = (fields?: string[]) => resetFormFields(formEl, fields);
      const target =
        typeof window !== 'undefined'
          ? window.location.pathname + window.location.search
          : '/';
      const fd = new FormData(formEl);
      // Source the action identity from props (`action.__module`/`action.__action`),
      // the canonical value this component holds. The hidden inputs rendered
      // below carry the same identity on both SSR and client, so
      // `new FormData(formEl)` already includes it; setting it from props here
      // keeps the submitted identity authoritative and independent of the DOM
      // inputs.
      fd.set(FORM_MODULE_FIELD, moduleKey);
      fd.set(FORM_ACTION_FIELD, actionName);
      const payload = collectFormData(fd) as TPayload;

      if (schemaRef.current) {
        try {
          const result = await validateWithSchema(schemaRef.current, payload);
          if (!result.ok) {
            setClientErrors(mapIssuesToFields(result.issues));
            return; // block the POST; server never sees an invalid payload
          }
          // Valid: clear any prior client errors and fall through to POST.
          setClientErrors({});
        } catch (err) {
          // The schema's validate function threw or rejected. Fail open: let the
          // server validate authoritatively rather than dead-ending the form.
          logClientSchemaThrew(err);
          // Fall through to POST below.
        }
      }

      let handle: OptimisticHandle | undefined;
      if (optimistic) handle = optimistic.addOptimistic(payload);

      const controller = new AbortController();
      submitControllerRef.current.add(controller);

      setPending(true);
      beginSubmit(moduleKey, actionName);
      try {
        const res = await fetch(target, {
          method: 'POST',
          body: fd,
          // `Accept: application/json` opts this submit into the action's
          // single-JSON-outcome path; `decodeActionResponse` reads exactly one
          // envelope. `<Form>` never negotiates an SSE stream, which is why the
          // `never` chunk-type pin on `FormActionInput` is sound: a streaming
          // action could not be consumed here even if the types allowed it.
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        // Applied once, right after fetch resolves, mirroring action.ts's
        // single call site: a denied or errored round-trip must still update
        // the store (a 401 is exactly what should clear a stale hint).
        applyChannelHeaders(res.headers);
        const decoded = await decodeActionResponse(res);
        // Every outcome records a result (or reloads) and returns; `<Form>`
        // never throws a classified outcome (unlike useAction). The shared
        // dispatcher owns the kind switch and redirect attempt; the sink owns
        // the optimistic settle/revert, the result store, and the callbacks.
        applyDecodedOutcome(decoded, {
          success: (data) => {
            handle?.settle();
            setLastActionResult(moduleKey, actionName, {
              kind: 'success',
              data,
              submittedPayload: payload,
            });
            lifecycle.current.onSuccess?.(data as Serialize<TResult>, {
              reset: resetForm,
            });
            applyInvalidate(lifecycle.current.invalidate);
            if (lifecycle.current.reset) resetForm();
          },
          navigated: () => {
            // Same-origin redirect: a full document load follows, so
            // client-side invalidation can't affect the destination. See the
            // matching comment in action.ts's navigated arm.
            handle?.settle();
          },
          crossOriginRedirect: (message) => {
            // Revert optimistic, surface as an error result so
            // useActionResult sees it.
            handle?.revert();
            setLastActionResult(moduleKey, actionName, {
              kind: 'error',
              message,
              submittedPayload: payload,
            });
          },
          deny: (status, message, data, code) => {
            handle?.revert();
            setLastActionResult(moduleKey, actionName, {
              kind: 'deny',
              status,
              message,
              data,
              ...(code !== undefined ? { code } : {}),
              submittedPayload: payload,
            });
          },
          error: (message) => {
            handle?.revert();
            setLastActionResult(moduleKey, actionName, {
              kind: 'error',
              message,
              submittedPayload: payload,
            });
            lifecycle.current.onError?.(new Error(message));
          },
          timeout: (_timeoutMs, message) => {
            handle?.revert();
            setLastActionResult(moduleKey, actionName, {
              kind: 'error',
              message,
              submittedPayload: payload,
            });
            lifecycle.current.onError?.(new Error(message));
          },
          unknown: (outcome, message) => {
            handle?.revert();
            const text =
              message ?? `Unexpected outcome: ${outcome ?? 'unknown'}`;
            setLastActionResult(moduleKey, actionName, {
              kind: 'error',
              message: text,
              submittedPayload: payload,
            });
            lifecycle.current.onError?.(new Error(text));
          },
          malformed: () => {
            // PE fallback policy: a non-envelope body means the POST landed
            // somewhere that didn't speak the action protocol; reload so the
            // server-rendered state wins.
            handle?.revert();
            if (typeof window !== 'undefined') window.location.reload();
          },
        });
      } catch (err) {
        if (controller.signal.aborted) {
          // Cancelled (unmount). Revert any optimistic entry so it is not
          // stranded; do not record a result or call onError (the component
          // is gone).
          handle?.revert();
          return;
        }
        handle?.revert();
        setLastActionResult(moduleKey, actionName, {
          kind: 'error',
          message: err instanceof Error ? err.message : String(err),
          submittedPayload: payload,
        });
        lifecycle.current.onError?.(toError(err));
      } finally {
        submitControllerRef.current.delete(controller);
        setPending(false);
        endSubmit(moduleKey, actionName);
      }
    },
    [moduleKey, actionName, optimistic, applyInvalidate]
  );

  const handleInput = useCallback((e: Event) => {
    // Quiet before first submit; validating mode is not yet active.
    if (!hasSubmittedRef.current) return;
    // Schema-less forms get no live client revalidation; their server errors
    // clear on the next submit.
    if (!schemaRef.current) return;

    const name = (e.target as { name?: string } | null)?.name;
    if (!name) return;

    // Optimistically suppress the server error for this field while the user
    // is editing it; it re-surfaces on the next submit if still server-invalid.
    setClearedServerFields((prev) => {
      if (prev.has(name)) return prev;
      const next = new Set(prev);
      next.add(name);
      return next;
    });

    // Cancel any in-flight debounce timer.
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
    }

    // Capture the form element synchronously before the timer fires; the
    // synthetic event object will be gone by the time the callback runs.
    const formEl = e.currentTarget as HTMLFormElement;
    const schema = schemaRef.current;

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      const seq = (inputSeq.current += 1);
      const record = collectFormData(new FormData(formEl));
      void validateWithSchema(schema, record)
        .then((result) => {
          if (seq !== inputSeq.current) return; // superseded by a newer keystroke
          setClientErrors(result.ok ? {} : mapIssuesToFields(result.issues));
        })
        .catch((err) => {
          // The schema threw or rejected during live revalidation. Log and bail;
          // do not update clientErrors so the user can keep typing.
          logClientSchemaThrew(err);
        });
    }, 150);
  }, []);

  // Compose consumer's onInput with the framework's live-clear handler so both
  // run on every input event. Consumer fires first. useCallback stabilizes the
  // reference so the <form> does not reattach the listener on every render.
  const composedOnInput: InputEventHandler<HTMLFormElement> = useCallback(
    consumerOnInput
      ? (e) => {
          consumerOnInput(e);
          handleInput(e);
        }
      : (e) => handleInput(e),
    [consumerOnInput, handleInput]
  );

  return (
    <form
      {...rest}
      method="post"
      enctype="multipart/form-data"
      onSubmit={handleSubmit}
      onInput={composedOnInput}
    >
      <input type="hidden" name={FORM_MODULE_FIELD} value={moduleKey} />
      <input type="hidden" name={FORM_ACTION_FIELD} value={actionName} />
      <FieldErrorPrefixContext.Provider value={fieldErrorPrefix}>
        <FieldErrorsContext.Provider value={fieldErrorStore}>
          <fieldset disabled={pending} class="hp-form-fieldset">
            {children}
          </fieldset>
        </FieldErrorsContext.Provider>
      </FieldErrorPrefixContext.Provider>
    </form>
  );
}
