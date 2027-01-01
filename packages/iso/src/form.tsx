import type { ComponentChildren, InputEventHandler, JSX } from 'preact';
import type { DistributiveOmit } from './internal/element-props.js';
import {
  useState,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useEffect,
  useId,
} from 'preact/hooks';
import {
  useAction,
  type ActionRef,
  type MutateResult,
  type UseActionResult,
} from './action.js';
import { getValidationIssues } from './get-validation-issues.js';
import { ActionResultContext } from './action-result-context.js';
import { getActionInternals } from './internal/action-internals.js';
import { FORM_MODULE_FIELD, FORM_ACTION_FIELD } from './internal/contract.js';
import { collectFormData } from './internal/form-data.js';
import {
  validateWithSchema,
  mapIssuesToFields,
  logClientSchemaThrew,
} from './validate.js';
import {
  FieldErrorsContext,
  FieldErrorPrefixContext,
  type FieldErrorsMap,
} from './internal/field-errors-context.js';
import { createFieldErrorStore } from './internal/field-error-signal.js';

/**
 * What a form submits to: the value `useAction` returned, or a bare action stub
 * when there is nothing to configure.
 *
 * The `never` chunk type keeps a bare streaming stub out, since nothing would
 * read its chunks. A streaming action goes through `useAction`, which takes
 * `onChunk`.
 */
type FormActionInput<TPayload, TResult, TDenyData, TParsed> =
  | ActionRef<TPayload, TResult, never, unknown, TParsed>
  | ActionValue<TPayload, TResult, TDenyData>;

// A form sends and never reads the parsed payload, so any parsed type fits.
type ActionValue<TPayload, TResult, TDenyData> = UseActionResult<
  TPayload,
  TResult,
  TDenyData,
  unknown
>;

export type FormProps<
  TPayload,
  TResult,
  TDenyData = unknown,
  TParsed = TPayload,
> = DistributiveOmit<
  JSX.IntrinsicElements['form'],
  'action' | 'method' | 'onSubmit' | 'enctype'
> & {
  action: FormActionInput<TPayload, TResult, TDenyData, TParsed>;
  children?: ComponentChildren;
  /**
   * What to clear after a successful submission: `true` for the whole form, or
   * the names of the fields to clear.
   */
  reset?: boolean | (keyof NoInfer<TPayload> & string)[];
};

type ActionValueFormProps<TPayload, TResult, TDenyData> = Omit<
  FormProps<TPayload, TResult, TDenyData>,
  'action'
> & { action: ActionValue<TPayload, TResult, TDenyData> };

type StubFormProps<TPayload, TResult, TDenyData, TParsed> = Omit<
  FormProps<TPayload, TResult, TDenyData>,
  'action'
> & { action: ActionRef<TPayload, TResult, never, unknown, TParsed> };

const NO_ERRORS: FieldErrorsMap = {};

function resetFormFields(
  formEl: HTMLFormElement,
  fields: true | readonly string[]
): void {
  if (fields === true) {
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

function isActionValue<TPayload, TResult, TDenyData, TParsed>(
  action: FormActionInput<TPayload, TResult, TDenyData, TParsed>
): action is ActionValue<TPayload, TResult, TDenyData> {
  return 'mutate' in action;
}

export function Form<
  TPayload,
  TResult,
  TDenyData = unknown,
  TParsed = TPayload,
>({ action, ...rest }: FormProps<TPayload, TResult, TDenyData, TParsed>) {
  return isActionValue(action) ? (
    <ActionValueForm {...rest} action={action} />
  ) : (
    <StubForm {...rest} action={action} />
  );
}

/** A form that owns its submissions: they are cancelled when it unmounts. */
function StubForm<TPayload, TResult, TDenyData, TParsed>({
  action: stub,
  ...rest
}: StubFormProps<TPayload, TResult, TDenyData, TParsed>) {
  return <ActionValueForm {...rest} action={useAction(stub)} />;
}

function ActionValueForm<TPayload, TResult, TDenyData>({
  action,
  children,
  reset,
  onInput: consumerOnInput,
  ...rest
}: ActionValueFormProps<TPayload, TResult, TDenyData>) {
  const internals = getActionInternals(action);
  const internalsRef = useRef(internals);
  internalsRef.current = internals;
  const { module: moduleKey, action: actionName } = internals;
  const resetRef = useRef(reset);
  resetRef.current = reset;

  // This form's own submission, not `action.pending`: other forms and `mutate`
  // calls can share the action, and must not lock this one.
  const [pending, setPending] = useState(false);
  // Issues the schema found in the browser, replaced as a whole by each live
  // revalidation.
  const [clientErrors, setClientErrors] = useState(NO_ERRORS);
  // Issues the server found in this form's last submission. `null` until it has
  // submitted, while a no-JS deny re-render can still supply them.
  const [submitErrors, setSubmitErrors] = useState<FieldErrorsMap | null>(null);
  // Fields edited since those server issues arrived, whose issue is out of date.
  const [clearedServerFields, setClearedServerFields] = useState<
    ReadonlySet<string>
  >(() => new Set());
  // A stable per-Form prefix so `<FieldError>` ids are unique across forms and
  // `useFieldErrorProps` can wire `aria-describedby` to them.
  const fieldErrorPrefix = useId();
  // The per-field error store: created once for this Form instance and driven
  // below from the merged `fieldErrors`. Kept as a stable object across renders
  // so `<FieldErrorsContext.Provider value={fieldErrorStore}>` never changes
  // reference -- only `setAll`'s per-field signal writes propagate, which is
  // what gives descendants their per-field granularity.
  const fieldErrorStoreRef = useRef<ReturnType<
    typeof createFieldErrorStore
  > | null>(null);
  if (!fieldErrorStoreRef.current) {
    fieldErrorStoreRef.current = createFieldErrorStore();
  }
  const fieldErrorStore = fieldErrorStoreRef.current;

  // True once the user has attempted the first submit. Before that,
  // handleInput stays quiet (validating mode not yet active).
  const hasSubmittedRef = useRef(false);
  // True from submit until its outcome, including while the schema validates,
  // when the fieldset is not locked yet.
  const submittingRef = useRef(false);
  // Debounce timer ref for live revalidation.
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Sequence guard so a stale async revalidation cannot overwrite a newer one.
  const inputSeq = useRef(0);

  // Drops a revalidation that is waiting or running, so it cannot overwrite what
  // happens next.
  const cancelRevalidation = () => {
    inputSeq.current += 1;
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  };

  // Clear the debounce timer on unmount so a pending revalidation cannot call
  // setClientErrors after the component has been torn down.
  useEffect(
    () => () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    },
    []
  );

  // A form can switch actions (`editing ? update : create`). The issues belong
  // to the action that produced them, so drop them in the same render.
  const identity = `${moduleKey}::${actionName}`;
  const identityRef = useRef(identity);
  if (identityRef.current !== identity) {
    identityRef.current = identity;
    cancelRevalidation();
    hasSubmittedRef.current = false;
    setClientErrors(NO_ERRORS);
    setSubmitErrors(null);
    setClearedServerFields(new Set());
  }

  // The no-JS path: the server re-rendered the page with the outcome of a plain
  // form post. The post does not say which form sent it, so every form for the
  // action shows the issues.
  const rendered = useContext(ActionResultContext);
  const renderedErrors = useMemo<FieldErrorsMap>(
    () =>
      rendered &&
      rendered.module === moduleKey &&
      rendered.action === actionName
        ? mapIssuesToFields(getValidationIssues(rendered))
        : NO_ERRORS,
    [rendered, moduleKey, actionName]
  );
  const serverErrors = submitErrors ?? renderedErrors;

  // Merge: server errors minus the fields edited since, then client errors
  // override (live revalidation is always the freshest signal).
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
  // `useEffect`) means the very first render -- including the server-rendered
  // no-JS deny path -- has the store populated before any descendant reads it,
  // so first paint matches the server.
  fieldErrorStore.setAll(fieldErrors);

  const handleSubmit = useCallback(async (e: Event) => {
    e.preventDefault();
    if (submittingRef.current) return;
    submittingRef.current = true;
    // Validating mode begins at first submit.
    hasSubmittedRef.current = true;
    cancelRevalidation();

    const formEl = e.currentTarget as HTMLFormElement;
    const body = new FormData(formEl);
    const payload = collectFormData(body) as TPayload;
    const submittedTo = identityRef.current;
    const fields = resetRef.current;

    let started = false;
    let result: MutateResult<TResult, TDenyData>;
    try {
      result = await internalsRef.current.submit(payload, {
        body,
        onStart: () => {
          started = true;
          setPending(true);
          // The user may have typed while the schema was validating.
          cancelRevalidation();
          setClientErrors(NO_ERRORS);
        },
      });
    } finally {
      submittingRef.current = false;
      setPending(false);
    }

    // Before the check below: `onSuccess` often switches the action itself, and
    // the next one must not start with this one's values.
    if (result.kind === 'success' && fields) resetFormFields(formEl, fields);
    // The form moved on to another action, whose errors these are not.
    if (identityRef.current !== submittedTo) return;
    if (result.kind === 'aborted') return;
    const issues =
      result.kind === 'deny' && result.deny.issues
        ? mapIssuesToFields(result.deny.issues)
        : NO_ERRORS;
    if (started) {
      setSubmitErrors(issues);
      setClearedServerFields(new Set());
    } else {
      setClientErrors(issues);
    }
  }, []);

  const handleInput = useCallback((e: Event) => {
    // Quiet before first submit; validating mode is not yet active.
    if (!hasSubmittedRef.current) return;
    // Schema-less forms get no live client revalidation; their server errors
    // clear on the next submit.
    const schema = internalsRef.current.schema;
    if (!schema) return;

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
