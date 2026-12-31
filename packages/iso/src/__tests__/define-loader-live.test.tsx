// @vitest-environment happy-dom
import { serverRoute } from '../server-route.js';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/preact';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import { ErrorBoundary } from '../error-boundary.js';

async function* gen() {
  yield 1;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// The types already reject both; these cover JS callers.
describe('a streaming loader read as a single value', () => {
  it('.View(render) without a reducer names the form to use', async () => {
    const ref = serverRoute().loader<number>(gen);
    // @ts-expect-error a streaming loader's `.View` requires `initial`/`reduce`
    const View = ref.View(() => <p>rendered</p>);
    let caught = '';
    function Fallback({ error }: { error: Error }) {
      caught = error.message;
      return null;
    }
    render(
      <LocationProvider>
        <ErrorBoundary errorFallback={(error) => <Fallback error={error} />}>
          <View />
        </ErrorBoundary>
      </LocationProvider>
    );
    await waitFor(() => expect(caught).toMatch(/initial, reduce/));
  });

  it('useData() without a reducer names the form to use', async () => {
    const ref = serverRoute().loader<number>(gen);
    let caught = '';
    function Child() {
      // @ts-expect-error a streaming loader's `useData` requires a reducer
      return <p>{String(ref.useData().value.status)}</p>;
    }
    function Fallback({ error }: { error: Error }) {
      caught = error.message;
      return null;
    }
    render(
      <LocationProvider>
        <ErrorBoundary errorFallback={(error) => <Fallback error={error} />}>
          <ref.Boundary>
            <Child />
          </ref.Boundary>
        </ErrorBoundary>
      </LocationProvider>
    );
    await waitFor(() => expect(caught).toMatch(/useData\(initial, reduce\)/));
  });
});
