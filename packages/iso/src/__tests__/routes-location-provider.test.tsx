// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { defineRoutes, Routes } from '../define-routes.js';
import { LocationProvider } from '../internal/router.js';

const routes = defineRoutes([
  { path: '/', view: async () => ({ default: () => <a href="/about">go</a> }) },
  { path: '/about', view: async () => ({ default: () => <p>About</p> }) },
]);

beforeEach(() => history.replaceState(null, '', '/'));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('<Routes> and the location provider', () => {
  it.each([
    ['on its own', <Routes routes={routes} />],
    [
      'inside a provider',
      <LocationProvider>
        <Routes routes={routes} />
      </LocationProvider>,
    ],
  ])('%s, one link click makes one history entry', async (_name, tree) => {
    const push = vi.spyOn(history, 'pushState');
    render(tree);
    fireEvent.click(await screen.findByText('go'));
    await screen.findByText('About');
    expect(push).toHaveBeenCalledTimes(1);
  });
});
