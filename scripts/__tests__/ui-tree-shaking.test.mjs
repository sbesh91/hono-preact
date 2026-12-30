// @vitest-environment node
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { expect, test } from 'vitest';

const UI_ENTRY = fileURLToPath(
  new URL('../../packages/ui/src/index.ts', import.meta.url)
);

/** Bundles `code` in memory, with peers left out, and returns the output. */
async function bundle(code) {
  const id = '\0entry.js';
  const { output } = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'entry',
        resolveId: (source) => (source === 'entry' ? id : undefined),
        load: (loaded) => (loaded === id ? code : undefined),
      },
    ],
    build: {
      write: false,
      minify: false,
      rollupOptions: {
        input: 'entry',
        external: [/^preact/, /^@preact\//, /^@floating-ui\//],
      },
    },
  });
  return output[0].code;
}

test('an app ships only the parts it reads from a component', async () => {
  const root = await bundle(
    `import { Menu } from ${JSON.stringify(UI_ENTRY)}; console.log(Menu.Root);`
  );
  expect(root).toContain('console.log');
  expect(root).not.toContain('menuitemcheckbox');
  expect(root).not.toContain('menuitemradio');

  // The strings above are the ones those parts really ship.
  const item = await bundle(
    `import { Menu } from ${JSON.stringify(UI_ENTRY)}; console.log(Menu.CheckboxItem);`
  );
  expect(item).toContain('menuitemcheckbox');
}, 30_000);
