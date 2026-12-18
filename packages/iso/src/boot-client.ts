import { installHistoryShim } from './internal/history-shim.js';
import { installNavTransitionScheduler } from './internal/route-change.js';

/**
 * Installs the framework's client runtime services, in order: the history
 * shim (back/forward navigation-direction tracking) and the nav-transition
 * scheduler (wraps route re-renders in document.startViewTransition).
 *
 * Two services are deliberately absent because they install themselves on
 * first use, which keeps them out of the always-loaded graph: the
 * session-channel store (from `defineSessionChannel`, #400) and the stream
 * registry (from the first loader that subscribes, #423).
 *
 * The generated client entry (virtual:hono-preact/client) calls this before
 * hydrating. A custom `clientEntry` module must do the same, before its own
 * hydrate() call; skipping it silently disables view transitions and
 * direction tracking. Safe to call more than once: each
 * installer guards against double-install.
 */
export function bootClient(): void {
  installHistoryShim();
  installNavTransitionScheduler();
}
