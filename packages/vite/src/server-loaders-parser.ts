import type { Program, CallExpression, Node } from '@babel/types';

export type ParsedLoaderEntry = {
  /** Loader name (the key in serverLoaders, e.g. "summary"). */
  name: string;
  /** The loader CallExpression node -- for AST-mutation consumers. */
  call: CallExpression;
  /** Whether the loader has a route: false when its binder is a zero-argument
   * `serverRoute()`. The client stub carries this so `LoaderHost` can refuse a
   * route-bound loader consumed with no resolvable location. A binder this file
   * does not declare counts as bound. */
  routeBound: boolean;
};

/**
 * Whether a call expression produces a loader inside `serverLoaders`: a
 * non-computed `.loader(...)` member call on a `serverRoute(...)` binder. The
 * `serverLoaders` contract guarantees its values are `LoaderRef`s, and only
 * this form produces them, so matching the member name alone is safe.
 */
export function isLoaderCall(call: CallExpression): boolean {
  const callee = call.callee;
  return (
    callee.type === 'MemberExpression' &&
    !callee.computed &&
    callee.property.type === 'Identifier' &&
    callee.property.name === 'loader'
  );
}

function isRoutelessBinderCall(node: Node | null | undefined): boolean {
  return (
    node?.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === 'serverRoute' &&
    node.arguments.length === 0
  );
}

/** Names of top-level `const x = serverRoute()` binders. */
function routelessBinderNames(program: Program): Set<string> {
  const names = new Set<string>();
  for (const stmt of program.body) {
    if (stmt.type !== 'VariableDeclaration') continue;
    for (const { id, init } of stmt.declarations) {
      if (id.type === 'Identifier' && isRoutelessBinderCall(init)) {
        names.add(id.name);
      }
    }
  }
  return names;
}

/**
 * Walk a parsed program for `export const serverLoaders = { name: route.loader(fn, opts?), ... }`.
 * Returns one entry per object property whose value is a `.loader(...)` call.
 * The property key may be a bare identifier (`summary:`) or a string literal
 * (`'my-loader':`); both yield the loader name threaded into the client stub.
 * Non-matching properties (spread elements, computed/other-typed keys, non-call
 * values) are silently skipped. If `serverLoaders` is absent or has the wrong
 * shape, returns [].
 */
export function parseServerLoaders(program: Program): ParsedLoaderEntry[] {
  const entries: ParsedLoaderEntry[] = [];
  const routeless = routelessBinderNames(program);

  for (const stmt of program.body) {
    if (
      stmt.type !== 'ExportNamedDeclaration' ||
      stmt.declaration?.type !== 'VariableDeclaration'
    )
      continue;

    for (const decl of stmt.declaration.declarations) {
      if (
        decl.id.type !== 'Identifier' ||
        decl.id.name !== 'serverLoaders' ||
        decl.init?.type !== 'ObjectExpression'
      )
        continue;

      const obj = decl.init;
      for (const prop of obj.properties) {
        if (
          prop.type !== 'ObjectProperty' ||
          prop.value.type !== 'CallExpression'
        )
          continue;

        // The loader name is the property key. Accept both bare identifier keys
        // (`summary:`) and string-literal keys (`'my-loader':`); any other key
        // shape (numeric, computed expression) yields no name and is skipped.
        const name =
          prop.key.type === 'Identifier'
            ? prop.key.name
            : prop.key.type === 'StringLiteral'
              ? prop.key.value
              : undefined;
        if (name === undefined) continue;

        const call = prop.value;
        if (!isLoaderCall(call)) continue;

        const binder =
          call.callee.type === 'MemberExpression' ? call.callee.object : null;
        const routeBound = !(
          isRoutelessBinderCall(binder) ||
          (binder?.type === 'Identifier' && routeless.has(binder.name))
        );

        entries.push({
          name,
          call,
          routeBound,
        });
      }
    }
  }

  return entries;
}
