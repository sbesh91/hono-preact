# Add an action and form

**Use this when:** the page submits a form or performs a mutation (create, update, delete).

## Mental model (read first)

- Mutations are `serverRoute('/path').action(fn)`s in the colocated `*.server.ts`, where `/path`
  is the page's route in `src/routes.ts`. They are not ad-hoc POST handlers.
- A `<Form>` submits to the action and works without JavaScript (progressive enhancement);
  client JS enhances it but is not required for it to function.
- The action returns a value on success and throws `redirect(...)` or `deny(...)` to end
  the request otherwise. The result reaches the component through a uniform envelope you
  read with `useActionResult()`; pending state comes from `useFormStatus()`.

## Steps

1. Add the action to `src/pages/<name>.server.ts` alongside any loaders:

   ```ts file=src/pages/signup.server.ts
   import { redirect, serverRoute } from 'hono-preact';

   export const serverActions = {
     default: serverRoute('/signup').action<{ email: string }, { ok: true }>(async (ctx, input) => {
       const email = (input.email ?? '').trim().toLowerCase();
       if (!email.includes('@')) throw new Error('a valid email is required');
       // ...persist using ctx.c...
       return { ok: true };
       // or end the request instead: throw redirect('/thanks');
     }),
   };
   ```

   The action receives `(ctx, payload)`: `ctx` is `{ c, signal }` and `payload` is the
   parsed form body. To refuse, throw `deny(403, 'message')` (import `deny` from
   `hono-preact`).

2. Make sure the page has a route in `src/routes.ts`. `serverRoute('/signup')` is a type
   error until it does:

   ```ts file=src/routes.ts
   import { defineRoutes } from 'hono-preact';

   const routeTree = [
     { path: '/', view: () => import('./pages/home.js') },
     { path: '/signup', view: () => import('./pages/signup.js') },
   ] as const;

   export default defineRoutes(routeTree);

   declare module 'hono-preact' {
     interface RegisteredRoutes {
       tree: typeof routeTree;
     }
   }
   ```

   The colocated `<name>.server.ts` is discovered automatically from the view file's name
   (see `add-a-loader.md`, step 2).

3. Render a `<Form>` wired to the action, reading its status and result, in
   `src/pages/<name>.tsx`:

   ```tsx file=src/pages/signup.tsx
   import { Form, useActionResult, useFormStatus } from 'hono-preact';
   import { serverActions } from './signup.server.js';

   const action = serverActions.default;

   export default function SignupForm() {
     const status = useFormStatus(action);
     const result = useActionResult(action);
     const error =
       result.value?.kind === 'deny' || result.value?.kind === 'error'
         ? result.value.message
         : null;

     return (
       <Form action={action}>
         <input name="email" type="email" required />
         {error && <p role="alert">{error}</p>}
         <button type="submit" disabled={status.value.pending}>
           {status.value.pending ? 'Submitting...' : 'Submit'}
         </button>
       </Form>
     );
   }
   ```

   To refetch a loader after a successful mutation, call `useAction` and give the form
   its value. `onSuccess`, `onError` and a client-side `schema` go in the same options:

   ```tsx no-compile=excerpt of the form above
   const signup = useAction(serverActions.default, {
     invalidate: { clear: [serverLoaders.default] },
   });
   // <Form action={signup} reset>
   ```

   To show the change before the server answers, follow the action with
   `useOptimistic(signup, base, (current, payload) => next)`.

## Verify

- Run `pnpm typecheck`.
- Run `pnpm dev`, submit the form, and confirm both the success path and an invalid
  submission (the `error` branch) behave.
- Disable JavaScript and submit again: the form still works. This proves progressive
  enhancement.

## Common mistakes

- Hand-rolling a POST route instead of `serverRoute('/path').action(fn)`. You lose the
  typed payload, the envelope, and progressive enhancement.
- Reading a raw `Response`. Read the outcome via `useActionResult()`, which returns a
  signal: `result.value?.kind` is `'success' | 'deny' | 'error'`.
- Relying on client JS for the form to work at all. It must function without JS; only the
  enhancements (pending state, no full reload) need JS.
- Ignoring the deny/error branch. Handle `result.value?.kind === 'deny'` / `'error'` and
  show `result.value.message`.
- Forgetting `.value`. `useActionResult()` and `useFormStatus()` return signals, so
  `result.kind` is `undefined` and `if (result)` is always true (a signal is an object).
  Read `result.value` and `status.value.pending`.

## Reference

- Actions in depth: see "Server Actions" and "Optimistic UI" in `../llms-full.txt`.
- Framework conventions: `../guide.md`.
