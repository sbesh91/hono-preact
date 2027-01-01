// How a loader's value, or a stream's chunk, travels as text. JSON has no
// `undefined`, and `JSON.stringify(undefined)` is not a string at all, so it
// travels as empty text. Hono's `c.json(undefined)` already sends an empty body.

export function encodeWireValue(value: unknown): string {
  return JSON.stringify(value) ?? '';
}

export function decodeWireValue(text: string): unknown {
  return text === '' ? undefined : JSON.parse(text);
}
