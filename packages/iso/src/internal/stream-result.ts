/**
 * What a server render gets from a loader that streams. The loader's `use` ran,
 * but its generator body did not: the browser opens the stream, so nothing
 * would read values produced here.
 */
export const STREAM = Symbol('hono-preact/stream');
