// Writes each published package's public API to a committed `api.md`, so a
// surface change is a reviewed diff. Reads the built `.d.ts` files.
//
//   node scripts/api-report.mjs           write the reports
//   node scripts/api-report.mjs --check   exit 1 if a committed report is stale
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PACKAGES = ['packages/hono-preact', 'packages/ui'];
const BUILD =
  "pnpm --filter '@hono-preact/*' --filter hono-preact --filter hono-preact-ui build";

const COMPILER_OPTIONS = {
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  target: ts.ScriptTarget.ESNext,
  jsx: ts.JsxEmit.ReactJSX,
  jsxImportSource: 'preact',
  strict: true,
  types: [],
};

// Not `localeCompare`, whose order depends on the machine's locale.
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const fence = (code) => ['```ts', code, '```', ''].join('\n');

export function generateReport(packageDir) {
  const dir = realpathSync(packageDir);
  const dist = join(dir, 'dist') + sep;
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const entries = Object.entries(pkg.exports)
    .filter(([key]) => !key.includes('/internal'))
    .map(([key, target]) => ({
      importPath: pkg.name + key.slice(1),
      file: resolve(dir, target.types),
    }));

  for (const { file } of entries) {
    if (!existsSync(file)) {
      throw new Error(`${file} does not exist. Build first: ${BUILD}`);
    }
  }

  const program = ts.createProgram(
    entries.map(({ file }) => file),
    COMPILER_OPTIONS
  );
  const checker = program.getTypeChecker();

  // An unresolved module drops its exports from the program without a word, so
  // a partly built `dist/` would otherwise report an almost empty surface.
  for (const file of program.getSourceFiles()) {
    if (!file.fileName.startsWith(dist)) continue;
    const [error] = program.getSemanticDiagnostics(file);
    if (error) {
      const message = ts.flattenDiagnosticMessageText(error.messageText, '\n');
      throw new Error(`${file.fileName}: ${message}\nBuild first: ${BUILD}`);
    }
    for (const node of file.statements) {
      if (!ts.isExportDeclaration(node) || node.exportClause) continue;
      // Neither form leaves a mark on the symbols it exports.
      if (node.isTypeOnly || !node.moduleSpecifier.text.startsWith('.')) {
        throw new Error(
          `${file.fileName}: \`${node.getText()}\` is not supported. Name the exports.`
        );
      }
    }
  }

  const printer = ts.createPrinter({
    removeComments: true,
    newLine: ts.NewLineKind.LineFeed,
  });

  const isAlias = (symbol) => (symbol.flags & ts.SymbolFlags.Alias) !== 0;
  const resolveAlias = (symbol) =>
    isAlias(symbol) ? checker.getAliasedSymbol(symbol) : symbol;
  const ownDeclarations = (symbol) =>
    (symbol.declarations ?? []).filter((d) =>
      d.getSourceFile().fileName.startsWith(dist)
    );

  // A variable's keyword lives on its statement, two levels up.
  const statementOf = (d) =>
    ts.isVariableDeclaration(d) ? d.parent.parent : d;
  const print = (symbol) =>
    ownDeclarations(symbol)
      .map(statementOf)
      .map((d) =>
        printer.printNode(ts.EmitHint.Unspecified, d, d.getSourceFile())
      )
      .join('\n');

  // Each step from an export to its declaration, within our own files.
  function ownAliases(symbol) {
    const steps = [];
    for (let s = symbol; s && isAlias(s); ) {
      steps.push(...ownDeclarations(s));
      s = checker.getImmediateAliasedSymbol(s);
    }
    return steps;
  }

  const isTypeOnly = (exported, symbol) =>
    (symbol.flags & ts.SymbolFlags.Value) !== 0 &&
    ownAliases(exported).some(ts.isTypeOnlyImportOrExportDeclaration);

  // The specifier our own code names, which can differ from the package that
  // declares the symbol (`@preact/signals` re-exports `signals-core`).
  function describeReExport(exported) {
    const alias = ownAliases(exported).at(-1);
    const { moduleSpecifier } = ts.findAncestor(
      alias,
      (node) => node.moduleSpecifier
    );
    const original = (alias.propertyName ?? alias.name).text;
    const of = original === exported.name ? '' : ` of ${original}`;
    return `${exported.name} (re-export${of} from '${moduleSpecifier.text}')\n`;
  }

  const publicSymbols = new Set();

  // `export * as Dialog from './dialog/index.js'`: its members are the surface.
  const isOwnNamespace = (symbol) =>
    (symbol.flags & ts.SymbolFlags.ValueModule) !== 0 &&
    ownDeclarations(symbol).some(ts.isSourceFile);

  const describeExports = (module, prefix) =>
    checker
      .getExportsOfModule(module)
      .toSorted((a, b) => compare(a.name, b.name))
      .flatMap((exported) => {
        const symbol = resolveAlias(exported);
        const name = prefix + exported.name;
        if (isOwnNamespace(symbol)) return describeExports(symbol, `${name}.`);
        publicSymbols.add(symbol);
        const code = print(symbol);
        const marker = isTypeOnly(exported, symbol) ? ' (type only)' : '';
        return (
          `### ${name}${marker}\n\n` +
          (code ? fence(code) : describeReExport(exported))
        );
      });

  const sections = entries.map(({ importPath, file }) => {
    const module = checker.getSymbolAtLocation(program.getSourceFile(file));
    return `## ${importPath}\n\n${describeExports(module, '').join('\n')}`;
  });

  const isTopLevel = (d) => ts.isSourceFile(statementOf(d).parent);
  const seen = new Set(publicSymbols);
  const queue = [...publicSymbols];
  const visit = (node) => {
    if (ts.isIdentifier(node)) {
      const found = checker.getSymbolAtLocation(node);
      const symbol = found && resolveAlias(found);
      if (
        symbol &&
        !seen.has(symbol) &&
        ownDeclarations(symbol).some(isTopLevel)
      ) {
        seen.add(symbol);
        queue.push(symbol);
      }
    }
    ts.forEachChild(node, visit);
  };
  // `queue` grows while it is walked, which is what follows later hops.
  for (const symbol of queue) ownDeclarations(symbol).forEach(visit);

  const reachable = queue
    .slice(publicSymbols.size)
    .map((symbol) => ({ name: symbol.name, code: print(symbol) }))
    .toSorted((a, b) => compare(a.name, b.name) || compare(a.code, b.code))
    .map(({ name, code }) => `### ${name}\n\n${fence(code)}`);

  return [
    `# ${pkg.name} public API`,
    '',
    'Generated by `pnpm api:report`. Do not edit.',
    '',
    ...sections,
    '## Reachable, not exported',
    '',
    'Types an exported signature refers to that have no export of their own.',
    '',
    ...reachable,
  ].join('\n');
}

export function firstDifference(committed, fresh) {
  if (committed === fresh) return null;
  const a = committed.split('\n');
  const b = fresh.split('\n');
  let i = 0;
  while (a[i] === b[i]) i++;
  return { line: i + 1, committed: a[i] ?? '', fresh: b[i] ?? '' };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  for (const packagePath of PACKAGES) {
    const reportPath = join(packagePath, 'api.md');
    const file = join(ROOT, reportPath);
    const fresh = generateReport(join(ROOT, packagePath));
    if (!check) {
      writeFileSync(file, fresh);
      console.log(`Wrote ${reportPath}`);
      continue;
    }
    const committed = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const diff = firstDifference(committed, fresh);
    if (!diff) continue;
    console.error(
      `${reportPath}:${diff.line} does not match the built types.\n` +
        `  committed: ${diff.committed}\n` +
        `  built:     ${diff.fresh}\n` +
        `If the change is intended, run \`pnpm api:report\` and commit it.`
    );
    process.exitCode = 1;
  }
}
