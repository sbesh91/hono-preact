// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { h } from 'preact';
import prerender from 'preact-iso/prerender';
import { useOptimistic } from '../optimistic.js';
import { manualAction } from './submission-harness.js';

describe('useOptimistic on the server', () => {
  it('renders the base value', async () => {
    const { action } = manualAction<number>();
    expect(typeof document).toBe('undefined');
    function Component() {
      const value = useOptimistic(action, [1, 2, 3], (current, p) => [
        ...current,
        p,
      ]);
      return h('span', null, String(value.value.length));
    }
    const result = await prerender(h(Component, {}));
    expect(result.html).toContain('<span>3</span>');
  });
});
