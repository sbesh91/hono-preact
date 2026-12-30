import type {
  AppConfig,
  Middleware,
  ServerMiddleware,
  StreamObserver,
  Scope,
} from '@hono-preact/iso';
import { armTimeout, partitionUse } from '@hono-preact/iso/internal';

export interface ComposeServerChainArgs {
  /** The incoming request's abort signal (`c.req.raw.signal`). */
  requestSignal: AbortSignal;
  /** App-level `use` from defineApp(); its `use` is the outermost layer. */
  appConfig: AppConfig | undefined;
  /** Page-layer `use` resolver, keyed by the matched route's path. */
  resolvePageUse: (
    path: string
  ) => ReadonlyArray<unknown> | Promise<ReadonlyArray<unknown>>;
  /** Matched route path passed to `resolvePageUse`. */
  path: string;
  /** The unit's own `use` (a loader's or action's), the innermost layer. */
  unitUse: ReadonlyArray<unknown>;
}

export interface ComposedServerChain<S extends Scope> {
  /** Server middleware in outer->inner order, ready for `dispatchServer`. */
  serverMw: ReadonlyArray<ServerMiddleware<S>>;
  /** Stream observers partitioned out of the chain, for the SSE responders. */
  observers: ReadonlyArray<StreamObserver<unknown, never>>;
  /** The unit's signal: aborts with the request, and at its `timeout()`. */
  signal: AbortSignal;
}

/**
 * Build the server-side execution context shared by the loader and action
 * handlers: the partitioned `use` chain in outer->inner order
 * (`[appConfig.use, resolvePageUse(path), unitUse]`), with its `timeout()`
 * enforced, and the signal the unit runs under.
 *
 * Both handlers composed this identically; centralizing it keeps the chain
 * ordering in one place. Page-level `use` and a unit's `use` are structural
 * reads off user-defined modules, so they enter as `ReadonlyArray<unknown>`;
 * `partitionUse` validates every entry and its predicates are what return the
 * chain to typed land.
 *
 * The app tier is the reason `AppConfig['use']` admits only all-scope
 * middleware: this function folds that one array into the loader chain AND the
 * action chain, and the handlers dispatch it with a `ServerLoaderCtx` /
 * `ServerActionCtx`. An app-level entry typed `ServerMiddleware<'page'>` would
 * be promised a `location` that the bare-action ctx does not carry.
 *
 * NOTE: framework-private; intended consumers are loadersHandler and
 * pageActionsHandler.
 */
export async function composeServerChain<S extends Scope = Scope>(
  args: ComposeServerChainArgs
): Promise<ComposedServerChain<S>> {
  const { requestSignal, appConfig, resolvePageUse, path, unitUse } = args;

  // Chain order is outer -> inner: app-level wraps every request, page-level
  // wraps the route's units, and the unit's own `use` wraps just this call.
  // Each layer is partitioned on its own so a rejected entry reports which
  // `use` array it came from and its index WITHIN that array; concatenating
  // the three results is identical to partitioning the merged chain, since
  // partitioning preserves relative order within each bucket.
  const root = partitionUse(appConfig?.use ?? [], 'the app-level `use`');
  const page = partitionUse(
    await resolvePageUse(path),
    `the page \`use\` for ${path}`
  );
  const unit = partitionUse(unitUse, "the unit's own `use`");

  const allMiddleware = [
    ...root.middleware,
    ...page.middleware,
    ...unit.middleware,
  ];
  const observers = [...root.observers, ...page.observers, ...unit.observers];
  // `runs === 'server'` is the only half of this the runtime can decide; the
  // scope half is the authoring seam's guarantee, and all three tiers now make
  // it. `AppConfig['use']` and `PageUse` both admit only all-scope middleware,
  // because this function dispatches BOTH of those tiers in all three scopes
  // (a route node's `use` wraps that route's bound loaders and actions, not
  // just its page render). A unit's own `use` is typed for that unit's own
  // scope, which is the one tier where exactly one ctx shape can arrive.
  //
  // The intersection keeps the runtime check instead of replacing it with a
  // cast: a classified entry, read at the scope this chain is composed for.
  const serverMw = allMiddleware.filter(
    (m): m is Middleware & ServerMiddleware<S> => m.runs === 'server'
  );

  const armed = armTimeout(serverMw, requestSignal);
  return { serverMw: armed.middleware, observers, signal: armed.signal };
}

/**
 * Compose the chain with the fail-closed discipline shared by the loader and
 * action handlers. Composition can fail two ways: a route-bound unit's page-use
 * resolver throws for the unit's OWN declared pattern, or any of the three
 * layers (`appConfig.use`, the page tier, the unit's `use`) holds an entry
 * `partitionUse` cannot classify. Either way the composed chain is missing
 * middleware, so the unit MUST NOT run: running it would run it without the
 * guard that failed to compose, which is exactly the auth-gate bypass this
 * discipline exists to prevent. Every failure therefore surfaces to the caller
 * as `{ ok: false }` for it to translate into a fail-closed response.
 *
 * This applies to route-independent (bare) units too. A bare unit gets no page
 * tier (`EMPTY_PAGE_USE`), but the app-level and unit-level layers still apply
 * to it, and a malformed entry in either is just as capable of dropping a gate.
 *
 * This single-sources the security INVARIANT (composition failed => do not run);
 * each handler still owns its own response shape and observability on the
 * `{ ok: false }` branch.
 *
 * NOTE: framework-private; consumers are loadersHandler and pageActionsHandler.
 */
export async function composeServerChainOrFailClosed<S extends Scope = Scope>(
  args: ComposeServerChainArgs
): Promise<
  { ok: true; chain: ComposedServerChain<S> } | { ok: false; error: unknown }
> {
  try {
    return { ok: true, chain: await composeServerChain<S>(args) };
  } catch (error) {
    return { ok: false, error };
  }
}
