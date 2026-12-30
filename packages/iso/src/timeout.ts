import type { Scope, ServerMiddleware } from './define-middleware.js';
import type { TimeoutMiddleware } from './internal/deadline.js';

/** The longest delay a timer holds; a larger one fires immediately. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/**
 * Limit how long a loader or action may take to produce its result, from any
 * `use` array: the app's, a route's, or the unit's own. The entry closest to
 * the unit wins, whether it is longer or shorter; `timeout(false)` removes the
 * limit.
 *
 * At the deadline the caller gets a timeout (a `TimeoutError` in the browser)
 * and `ctx.signal` aborts. Work that ignores `signal` keeps running with its
 * result discarded. The limit covers the wait for the result, so a stream's
 * lifetime is not limited once the handler has returned it.
 */
export function timeout(ms: number | false): ServerMiddleware<Scope, never> {
  if (ms !== false && !(ms >= 1 && ms <= MAX_TIMEOUT_MS)) {
    throw new RangeError(
      `timeout() takes a number of milliseconds from 1 to ${MAX_TIMEOUT_MS}, got ${String(ms)}. Use timeout(false) for no limit.`
    );
  }
  // The chain's own code reads `timeoutMs` and enforces it (`armTimeout`). `fn`
  // is what runs at page scope, where there is no single unit to limit.
  const middleware: TimeoutMiddleware = {
    __kind: 'middleware',
    runs: 'server',
    fn: (_ctx, next) => next(),
    timeoutMs: ms,
  };
  return middleware;
}
