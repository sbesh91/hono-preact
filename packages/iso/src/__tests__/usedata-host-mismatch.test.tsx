// @vitest-environment happy-dom
//
// A `.View(render, { initial, reduce })` host folds into ONE accumulator and
// keeps no chunk log, so a child cannot fold the stream its own way there.
// `.Boundary` is the host that supports it, and the error has to say so.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup } from '@testing-library/preact';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import { makeLoaderRef } from '../define-loader.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Swallow Preact's console error for the expected render throw. */
function silenceRenderError() {
  vi.spyOn(console, 'error').mockImplementation(() => {});
}

describe('live useData(initial, reduce) under a mismatched host', () => {
  it('the error names `.Boundary`, not the `.View` host the caller is already inside', async () => {
    async function* gen(): AsyncGenerator<number, void, unknown> {
      yield 1;
    }
    const loader = makeLoaderRef<number>(gen, { __moduleKey: 'r3' });
    function Child() {
      // The live arm throws from the `useData` CALL (it needs the host context
      // to build the fold), so no read is required here.
      loader.useData(0, (acc: number, n) => acc + n);
      return null;
    }
    const View = loader.View(() => <Child />, {
      initial: [] as number[],
      reduce: (acc) => acc,
    });
    silenceRenderError();

    let message = '';
    try {
      render(
        <LocationProvider>
          <View />
        </LocationProvider>
      );
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/Boundary/);
    // The old message named `.View` as a supported host while throwing from
    // inside one, which left the user no way to discover the actual fix.
    expect(message).not.toMatch(/`\.View` host/);
  });
});
