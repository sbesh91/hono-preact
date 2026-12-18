import { describe, it, expect } from 'vitest';
import { initialChunkOutput } from '../initial-chunk.js';

const grouped = {
  codeSplitting: { groups: [{ name: 'app', tags: ['$initial'] }] },
};

describe('initialChunkOutput', () => {
  it.each(['8.0.9', '8.1.0', '8.4.4', '9.0.0-beta.1'])(
    'groups the initial modules on vite %s',
    (version) => {
      expect(initialChunkOutput({}, version)).toEqual(grouped);
    }
  );

  it.each(['6.4.1', '7.3.0', '8.0.0', '8.0.8'])(
    'does nothing on vite %s, which would put the whole app in one chunk',
    (version) => {
      expect(initialChunkOutput({}, version)).toEqual({});
    }
  );

  it('yields to chunking the app configured itself', () => {
    const output = { manualChunks: () => 'mine' };
    expect(
      initialChunkOutput({ build: { rollupOptions: { output } } }, '8.4.4')
    ).toEqual({});
    expect(
      initialChunkOutput(
        {
          environments: {
            client: { build: { rolldownOptions: { output: [output] } } },
          },
        },
        '8.4.4'
      )
    ).toEqual({});
  });

  it('still applies when the app sets unrelated output options', () => {
    expect(
      initialChunkOutput(
        { build: { rolldownOptions: { output: { banner: '/* hi */' } } } },
        '8.4.4'
      )
    ).toEqual(grouped);
  });
});
