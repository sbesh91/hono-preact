import { defineApp, timeout } from 'hono-preact';

// `use` runs on every page render, loader, and action. The framework has no
// time limit of its own; this one ends a loader or action after 30 seconds. A
// route, loader, or action can set its own `timeout()`, and the closest wins.
// See https://framework.sbesh.com/docs/middleware#timeouts
export default defineApp({ use: [timeout(30_000)] });
