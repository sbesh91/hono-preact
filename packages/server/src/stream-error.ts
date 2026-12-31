/**
 * Mask a thrown error's detail unless `dev` is true, for the SSE `event: error`
 * frame, which puts an error's `message`/`name` on the wire. Production masks to
 * `{ message: 'Stream failed', name: 'Error' }` (mirroring the JSON paths'
 * 'Loader failed' / 'Action failed' masking); dev passes the real message and
 * name through. Callers that also run stream observers (fanError) still
 * receive the real error for the observability side channel regardless of
 * `dev`.
 */
export function maskStreamError(
  err: unknown,
  dev: boolean
): { message: string; name: string } {
  if (!dev) {
    return { message: 'Stream failed', name: 'Error' };
  }
  return {
    message: err instanceof Error ? err.message : String(err),
    name: err instanceof Error ? err.name : 'Error',
  };
}
