import { Component } from 'preact';
import type { ComponentChildren } from 'preact';
import { isOutcome } from '../outcomes.js';
import { toError } from './to-error.js';

export type ErrorFallback =
  | ComponentChildren
  | ((error: Error, reset: () => void) => ComponentChildren);

type ErrorCatcherProps = {
  fallback?: ErrorFallback;
  /** A caught error is dropped, and the children tried again, when this changes. */
  resetKey?: string;
  onError?: (error: unknown) => void;
  children: ComponentChildren;
};

type ErrorCatcherState = { error: Error | null; resetKey?: string };

/** What the public `ErrorBoundary` and a loader's `errorFallback` share. */
export class ErrorCatcher extends Component<
  ErrorCatcherProps,
  ErrorCatcherState
> {
  state: ErrorCatcherState = {
    error: null,
    resetKey: this.props.resetKey,
  };

  static getDerivedStateFromProps(
    { resetKey }: ErrorCatcherProps,
    state: ErrorCatcherState
  ) {
    return resetKey === state.resetKey ? null : { error: null, resetKey };
  }

  // Outcomes (redirect/deny/render) are NOT errors; they are control-flow
  // signals that the dispatcher / renderPage outer catch is responsible for
  // translating. If this boundary swallowed them here, every page-scope
  // throw from `PageMiddlewareHost` (HostConsumer rethrowing a deny on SSR,
  // for example) would be coerced into `new Error(String(outcome))` and
  // surfaced as the fallback UI, with no 302 / 403 / etc. reaching the
  // network. Re-throw outcomes so the outer handler sees them. The same
  // guard lives in `componentDidCatch` because Preact invokes both hooks
  // when the boundary catches; whichever fires first must not swallow.
  static getDerivedStateFromError(error: unknown) {
    if (isOutcome(error)) throw error;
    return { error: toError(error) };
  }

  componentDidCatch(error: unknown) {
    if (isOutcome(error)) throw error;
    this.props.onError?.(error);
  }

  reset = () => {
    this.setState({ error: null });
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const f = this.props.fallback;
    if (typeof f === 'function') return f(error, this.reset);
    if (f) return f;
    return null;
  }
}
