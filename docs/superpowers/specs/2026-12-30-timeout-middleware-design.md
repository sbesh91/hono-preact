# `timeout()` middleware (#451, item 4.3)

## Intent

One mechanism sets how long a loader or action may take, for the whole app, a
route, or one unit, and it holds wherever that unit runs.

```ts
export default defineApp({ use: [timeout(30_000)] }); // whole app
{ path: '/reports', use: [timeout(60_000)], ... }     // one route
defineLoader(fn, { use: [timeout(120_000)] });        // one loader
defineAction(fn, { use: [timeout(false)] });          // no limit
```

## Public surface

- Added: `timeout(ms: number | false): ServerMiddleware<Scope, never>`, from
  `hono-preact`. `ms` is a positive number up to 2147483647 (the longest delay
  a timer holds); anything else throws a `RangeError`.
- Removed: the `timeoutMs` option of `defineLoader`, `defineAction` and
  `serverRoute(r)`. No limit applies unless the app sets one.

`TimeoutError`, `timeoutOutcome` and `isTimeout` stay.

An app cannot compose this from `defineServerMiddleware`: middleware cannot
abort `ctx.signal`, cannot be loosened by an inner entry, and at page scope
wraps the whole render instead of one loader.

## Behaviour

**The closest entry wins.** The limit is the last `timeout()` in the unit's
composed chain (app, route outermost first, unit), whether longer or shorter.

**The deadline runs from the first `timeout()` in the chain.** Middleware
listed before it is outside the deadline and sees the timeout outcome thrown
from `next()`, like any other outcome. Middleware after it counts toward it.

**It always takes effect.** At the deadline the unit settles with
`timeoutOutcome(ms)` and `ctx.signal` aborts with a `TimeoutError`
`DOMException`, whether or not the handler reads `signal`. A handler that
ignores `signal` keeps running with its result discarded.

**It covers the wait for a result.** Once the handler returns, the deadline is
cleared and `ctx.signal` no longer aborts because of it. A generator or
`ReadableStream` is a result, so a stream's lifetime is not limited. A handler
caps its own stream with `AbortSignal.timeout()`.

## Where a unit runs

| Path | Entries that count | On timeout |
|---|---|---|
| Loader RPC | app, bound route, unit | 504 envelope; `TimeoutError` in the browser |
| Action POST | app, bound route, unit | 504 envelope; plain-text 504 without JavaScript |
| Loader during the document render | app, bound route, unit | the loader's `errorFallback` with a `TimeoutError`, document status 504 |
| `ctx.call` / `createCaller` | the callee's own `use` | `{ ok: false, outcome }` |
| Socket upgrade guards | app, route, unit | the connection is denied |

During the document render each loader has its own deadline. Guards and the
render have none: `timeout()` passes through at page scope. A streaming loader's
deadline covers its first value there, because the document waits for it.
Without an `errorFallback` the response is a plain-text 504, as a deny is
plain text at its status.

`ctx.call` passes the calling unit's signal to the callee, so a caller's
deadline also aborts the work it started.

## Structure

- `packages/iso/src/timeout.ts`: the public factory. Its result is a
  pass-through server middleware that carries `timeoutMs`.
- `packages/iso/src/internal/deadline.ts`: `armTimeout(middleware, signal)`
  returns the chain with its first `timeout()` entry enforcing the resolved
  limit, and the signal to hand the unit. `composeServerChain`,
  `runLoaderServer` and both legs of `createCaller` call it.
- The document render has no composed chain per loader, so `renderPage` records
  the app's limit for the request, and the loader's route limit comes from the
  settled manifest's `routeUse` for the pattern the loader is bound to: the same
  lookup the RPC path makes.
- The `data-loader-deny` marker carries `timeoutMs`, so hydration rebuilds the
  same `TimeoutError` the server rendered.
- The guard-strip plugin replaces `timeout()` in the browser build.
- The `create-hono-preact` template has a `src/app-config.ts` with
  `timeout(30_000)`.
- The mid-stream `event: timeout` frame and the handlers' `defaultTimeoutMs`
  are deleted.
