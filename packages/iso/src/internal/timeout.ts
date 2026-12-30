/**
 * The canonical message for a timed-out unit, shared so `TimeoutError` and the
 * decoded-outcome handlers cannot drift.
 */
export function timeoutMessage(timeoutMs: number): string {
  return `Request timed out after ${timeoutMs}ms`;
}
