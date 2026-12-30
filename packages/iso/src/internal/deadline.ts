import type { Scope, ServerMiddleware } from '../define-middleware.js';
import { timeoutOutcome } from '../outcomes.js';
import {
  globalRequestSlotKey,
  readRequestSlot,
  writeRequestSlot,
} from './request-scoped-slot.js';
import { settledRoutes } from './pre-resolved.js';
import { timeoutMessage } from './timeout.js';

/** What `timeout()` returns: a pass-through middleware carrying its limit. */
export type TimeoutMiddleware = ServerMiddleware<Scope, never> & {
  timeoutMs: number | false;
};

export function isTimeoutMiddleware(mw: object): mw is TimeoutMiddleware {
  return 'timeoutMs' in mw;
}

const APP_TIMEOUT = globalRequestSlotKey<TimeoutMiddleware | undefined>(
  '@hono-preact/app-timeout'
);

/**
 * Record the app's `timeout()` for the loaders of this document render, which
 * run outside the chain the app's `use` is dispatched in.
 */
export function recordAppTimeout(appUse: ReadonlyArray<object>): void {
  writeRequestSlot(APP_TIMEOUT, appUse.findLast(isTimeoutMiddleware));
}

/**
 * The `timeout()` entries a loader inherits during the document render, outer
 * to inner: the app's, then those of the route the loader is bound to.
 */
export function inheritedTimeouts(
  routeId: string | undefined
): ReadonlyArray<TimeoutMiddleware> {
  const app = readRequestSlot(APP_TIMEOUT);
  const route =
    routeId === undefined
      ? undefined
      : settledRoutes()?.routeUse.findLast((r) => r.path === routeId)?.use;
  return [...(app ? [app] : []), ...(route ?? []).filter(isTimeoutMiddleware)];
}

/**
 * Resolve the `timeout()` entries of a unit's server chain (outer to inner) and
 * start enforcing them. The last entry, the one closest to the unit, sets the
 * limit. The deadline sits where the first entry was, so middleware outside it
 * sees the timeout thrown from `next()` and everything inside counts toward it.
 *
 * The returned `signal` is the one to hand the unit and its middleware. It
 * aborts with `requestSignal`, and at the deadline. The timer starts when the
 * chain reaches the deadline and is cleared once the work inside settles, so a
 * stream the unit returned is never aborted by it.
 */
export function armTimeout<S extends Scope>(
  serverMw: ReadonlyArray<ServerMiddleware<S>>,
  requestSignal: AbortSignal
): { middleware: ReadonlyArray<ServerMiddleware<S>>; signal: AbortSignal } {
  const ms = serverMw.findLast(isTimeoutMiddleware)?.timeoutMs;
  if (!ms) return { middleware: serverMw, signal: requestSignal };

  const controller = new AbortController();
  const deadline: ServerMiddleware<S> = {
    __kind: 'middleware',
    runs: 'server',
    fn: (_ctx, next) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          // Reject first: the abort can make the unit reject with its own error.
          reject(timeoutOutcome(ms));
          controller.abort(
            new DOMException(timeoutMessage(ms), 'TimeoutError')
          );
        }, ms);
        next()
          .then(resolve, reject)
          .finally(() => clearTimeout(timer));
      }),
  };
  const first = serverMw.findIndex(isTimeoutMiddleware);
  return {
    middleware: serverMw.map((mw, i) => (i === first ? deadline : mw)),
    signal: AbortSignal.any([requestSignal, controller.signal]),
  };
}
