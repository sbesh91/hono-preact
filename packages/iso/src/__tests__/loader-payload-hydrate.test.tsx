// @vitest-environment happy-dom
import { serverRoute } from '../server-route.js';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { hydrate } from 'preact';
import { act } from '@testing-library/preact';
import { LocationProvider } from '@hono-preact/iso/internal/router';
import { renderToStringAsync } from 'preact-render-to-string';

import { env } from '../is-browser.js';

const originalEnv = env.current;
afterEach(() => {
  env.current = originalEnv;
  document.body.innerHTML = '';
});

// The whole handoff, through the real server render and the real hydrate:
// the payload leaves the server in a JSON <script>, the client adopts it
// without calling the loader again, and the script is gone afterwards.
describe('loader payload: server render to hydration', () => {
  it('adopts a payload containing quotes and a closing script tag', async () => {
    const hostile = 'say "hi" </script><script>window.__pwned = true</script>';
    const fn = vi.fn(async () => ({ msg: hostile }));
    const ref = serverRoute().loader<{ msg: string }>(fn);
    const View = ref.View(({ data }) => <p class="msg">{data?.msg}</p>);
    const App = () => (
      <LocationProvider>
        <View />
      </LocationProvider>
    );

    env.current = 'server';
    const html = await renderToStringAsync(<App />);
    expect(fn).toHaveBeenCalledTimes(1);
    // Quotes are not entity-escaped, and the value cannot close the script.
    expect(html).toContain(
      'data-loader-payload>{"msg":"say \\"hi\\" \\u003c/script>'
    );
    expect(html.match(/<\/script>/g)).toHaveLength(1);

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    expect(container.querySelectorAll('script')).toHaveLength(1);

    env.current = 'browser';
    await act(async () => {
      hydrate(<App />, container);
    });

    expect(fn).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.msg')?.textContent).toBe(hostile);
    expect(container.querySelector('script')).toBeNull();
    expect('__pwned' in window).toBe(false);
  });

  it('adopts undefined as undefined, without calling the loader again', async () => {
    const fn = vi.fn(async (): Promise<string | undefined> => undefined);
    const ref = serverRoute().loader(fn);
    const View = ref.View(({ data, status }) => (
      <p class="msg">{`${status}:${String(data)}`}</p>
    ));
    const App = () => (
      <LocationProvider>
        <View />
      </LocationProvider>
    );

    env.current = 'server';
    const html = await renderToStringAsync(<App />);
    expect(html).toContain('success:undefined');

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);
    env.current = 'browser';
    await act(async () => {
      hydrate(<App />, container);
    });

    expect(fn).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.msg')?.textContent).toBe(
      'success:undefined'
    );
  });
});
