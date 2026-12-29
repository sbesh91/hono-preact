// The one place the build decides what a route node's lazy imports look like
// in source. Three consumers read a route table's AST: server-module
// auto-discovery (route-server-autodiscovery.ts), the preload map
// (route-preload.ts) and the import table (route-import-table.ts). They must
// agree on which spellings count, or one of them wires a route the others
// cannot see.

import { isExpression } from '@babel/types';
import type {
  CallExpression,
  Expression,
  ImportExpression,
  Node,
  ObjectExpression,
} from '@babel/types';

export function isObjectExpression(
  n: Node | null | undefined
): n is ObjectExpression {
  return !!n && n.type === 'ObjectExpression';
}

/**
 * The static string name of an object property key, or undefined for
 * computed / spread / method keys.
 */
export function propKeyName(
  prop: ObjectExpression['properties'][number]
): string | undefined {
  if (prop.type !== 'ObjectProperty' || prop.computed) return undefined;
  if (prop.key.type === 'Identifier') return prop.key.name;
  if (prop.key.type === 'StringLiteral') return prop.key.value;
  return undefined;
}

export function getProperty(
  obj: ObjectExpression,
  name: string
): Expression | undefined {
  for (const p of obj.properties) {
    // ObjectProperty.value unions Expression | PatternLike (the latter only
    // in destructuring patterns). In a route object literal it is always an
    // Expression; narrow with the predicate rather than casting.
    if (
      propKeyName(p) === name &&
      p.type === 'ObjectProperty' &&
      isExpression(p.value)
    ) {
      return p.value;
    }
  }
  return undefined;
}

export function stringLiteralValue(
  n: Node | null | undefined
): string | undefined {
  return n && n.type === 'StringLiteral' ? n.value : undefined;
}

/**
 * The `import('spec')` expression of a bare `() => import('spec')` thunk: the
 * shape a route's `view` / `layout` is authored in. A thunk that does anything
 * else with the import (`.then(wrap)`, import options) is not bare.
 */
export function importThunk(
  n: Node | null | undefined
): (ImportExpression & { source: { value: string } }) | undefined {
  if (!n || n.type !== 'ArrowFunctionExpression') return undefined;
  const body = n.body;
  if (body.type !== 'ImportExpression' || body.options) return undefined;
  return isLiteralImport(body) ? body : undefined;
}

function isLiteralImport(
  n: ImportExpression
): n is ImportExpression & { source: { value: string } } {
  return n.source.type === 'StringLiteral';
}

/** The specifier of a bare `() => import('spec')` thunk. */
export function importThunkSpecifier(
  n: Node | null | undefined
): string | undefined {
  return importThunk(n)?.source.value;
}

/** Match `import.meta.glob('lit', ...)` and return the literal pattern. */
export function importMetaGlobPattern(n: Node): string | undefined {
  if (n.type !== 'CallExpression') return undefined;
  const callee = n.callee;
  if (
    callee.type !== 'MemberExpression' ||
    callee.property.type !== 'Identifier' ||
    callee.property.name !== 'glob' ||
    callee.object.type !== 'MetaProperty'
  ) {
    return undefined;
  }
  return stringLiteralValue(n.arguments[0]);
}

export interface ContentRoutesCall {
  globPattern: string;
  /** The `import.meta.glob(...)` call itself, the first argument. */
  glob: CallExpression;
  base?: string;
  hasCustomSlug: boolean;
}

/** Match `contentRoutes(import.meta.glob('lit'), { base?: 'lit' })`. */
export function contentRoutesCall(n: Node): ContentRoutesCall | undefined {
  if (n.type !== 'CallExpression') return undefined;
  if (n.callee.type !== 'Identifier' || n.callee.name !== 'contentRoutes') {
    return undefined;
  }
  const first = n.arguments[0];
  if (!first || first.type !== 'CallExpression') return undefined;
  const globPattern = importMetaGlobPattern(first);
  if (globPattern == null) return undefined;
  let base: string | undefined;
  let hasCustomSlug = false;
  const opts = n.arguments[1];
  if (opts && opts.type === 'ObjectExpression') {
    base = stringLiteralValue(getProperty(opts, 'base'));
    hasCustomSlug = getProperty(opts, 'slug') !== undefined;
  }
  return { globPattern, glob: first, base, hasCustomSlug };
}
