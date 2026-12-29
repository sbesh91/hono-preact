// @vitest-environment happy-dom
import { useEffect } from 'preact/hooks';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/preact';
import { defineRoutes, Routes } from 'hono-preact';
import { CommandPalette } from '../CommandPalette.js';
import type { DocPage } from '../../llms/generate-docs-index.js';

afterEach(cleanup);

const pages: DocPage[] = [
  {
    title: 'Server Loaders',
    route: '/docs/loaders',
    headings: [{ text: 'Options', id: 'options', depth: 2 }],
  },
  { title: 'Streaming', route: '/docs/streaming', headings: [] },
];

// Runs after the palette's own effects, so its Cmd+K listener is in place.
const mounted = vi.fn();
const View = () => {
  useEffect(() => mounted(), []);
  return <CommandPalette pages={pages} />;
};
const routes = defineRoutes([
  { path: '*', view: async () => ({ default: View }) },
]);

async function setup() {
  mounted.mockClear();
  history.replaceState(null, '', '/docs');
  const view = render(<Routes routes={routes} />);
  await waitFor(() => expect(mounted).toHaveBeenCalled());
  return view;
}

// The Dialog keeps its <dialog> (and content) mounted when closed and toggles
// visibility via the `data-state` attribute, so open/closed is asserted on
// data-state rather than on the input's presence in the DOM.
const dialogState = () =>
  document.querySelector('dialog')?.getAttribute('data-state');

describe('CommandPalette', () => {
  it('opens on Cmd+K', async () => {
    await setup();
    expect(dialogState()).toBe('closed');
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    await waitFor(() => expect(dialogState()).toBe('open'));
  });

  it('opens from the trigger button and filters by query', async () => {
    const { getByRole, getByLabelText, findByText } = await setup();
    fireEvent.click(getByRole('button', { name: /search/i }));
    const input = getByLabelText('Search documentation') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'stream' } });
    expect(await findByText('Streaming')).toBeTruthy();
  });

  it('closes the whole palette on a single Escape', async () => {
    const { getByLabelText } = await setup();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    await waitFor(() => expect(dialogState()).toBe('open'));
    fireEvent.keyDown(getByLabelText('Search documentation'), {
      key: 'Escape',
    });
    await waitFor(() => expect(dialogState()).toBe('closed'));
  });

  it('navigates and closes when a result row is clicked (mouse path)', async () => {
    const { getByRole, getByText } = await setup();
    fireEvent.click(getByRole('button', { name: /search/i }));
    await waitFor(() => expect(dialogState()).toBe('open'));
    // Empty query lists every page; click one with the mouse.
    fireEvent.click(getByText('Server Loaders'));
    await waitFor(() => expect(dialogState()).toBe('closed'));
  });

  it('does not let list-typeahead capture printable keys from the input', async () => {
    const { getByLabelText } = await setup();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const input = await waitFor(() => getByLabelText('Search documentation'));
    // 's' matches the list rows ("Server Loaders"/"Streaming"); with
    // list-typeahead enabled the nav handler would preventDefault it and steal
    // the keystroke from the input. fireEvent returns false if defaultPrevented.
    const notPrevented = fireEvent.keyDown(input, { key: 's' });
    expect(notPrevented).toBe(true);
  });

  it('moves the highlight with ArrowDown and selects it with Enter', async () => {
    const { getByLabelText, getByText } = await setup();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const input = await waitFor(() => getByLabelText('Search documentation'));
    // Empty query lists [Server Loaders, Streaming]; the first is active.
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    const streamingOption = getByText('Streaming').closest('[role="option"]')!;
    await waitFor(() =>
      expect(streamingOption.getAttribute('aria-selected')).toBe('true')
    );
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(dialogState()).toBe('closed'));
  });

  it('shows the empty state for a query with no matches', async () => {
    const { getByRole, getByLabelText, findByText } = await setup();
    fireEvent.click(getByRole('button', { name: /search/i }));
    const input = getByLabelText('Search documentation') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'zzzzz' } });
    // 'No results' also appears in the polite Listbox.Status live region, so
    // scope the query to the visible empty part.
    expect(
      await findByText('No results', { selector: '[role="presentation"]' })
    ).toBeTruthy();
    expect(dialogState()).toBe('open');
  });
});
