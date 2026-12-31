// @vitest-environment happy-dom
import { serverRoute } from '../server-route.js';
import { describe, it, expect } from 'vitest';

async function* gen() {
  yield 1;
}

describe('serverRoute().loader({ live })', () => {
  it('requires the accumulating View form for a streaming (generator) loader', () => {
    // The runtime guard is keyed on the fn being an AsyncGeneratorFunction, not on
    // the `live` SSR flag. So both serverRoute().loader(gen) and serverRoute().loader(gen, { live: true })
    // enforce the accumulating form.
    const ref = serverRoute().loader<number>(gen, { live: true });
    // The single-value View form throws; a streaming loader has no single value.
    expect(() =>
      // @ts-expect-error deliberately the wrong consumption form: a streaming
      // LoaderRef's `.View` is the accumulating form only. This asserts the
      // RUNTIME guard rejects it as well as the type.
      ref.View(() => null)
    ).toThrow(/initial, reduce/);
    // The accumulating form hosts it.
    expect(() =>
      ref.View(() => null, { initial: [] as number[], reduce: (acc) => acc })
    ).not.toThrow();
    // useData has no single value for a streaming loader either.
    // @ts-expect-error deliberately calling `useData` on a streaming ref (typed
    // `never`); this asserts the runtime guard throws too.
    expect(() => ref.useData()).toThrow(/useData/);
  });

  it('exposes .Boundary as a collect-mode host on a streaming loader (no longer throws)', () => {
    const ref = serverRoute().loader<number>(gen, { live: true });
    // A streaming .Boundary WITHOUT accumulate now runs collect-mode: it is the
    // public host for `useData(initial, reduce)` consumers, so it returns the
    // host vnode rather than throwing. The end-to-end collect behaviour (folding
    // through the public .Boundary) is covered in use-data-live.test.tsx.
    // @ts-expect-error `.Boundary` is typed `never` on a streaming ref; this
    // asserts the RUNTIME behaviour, which is a collect-mode host.
    expect(() => ref.Boundary({ children: null })).not.toThrow();
  });

  // Note: single-value + accumulate is prevented at the TYPE level (a
  // single-value LoaderRef's `.View` is the single-value form only, so the
  // accumulating form is a compile error). See define-loader-live.test-d.ts.
  // There is no runtime guard for it: the streaming discriminant is now driven
  // by the fn prototype (AsyncGeneratorFunction vs async function), which is
  // reliably detected at definition time.
});
