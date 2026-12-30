import type { Mock } from 'vitest';
import type { OpenChangeReason, SetOpen } from '../open-change.js';

// Each onOpenChange call as [open, reason], so a test can assert the exact
// list of requests an action produced.
export function requests(fn: Mock<SetOpen>): [boolean, OpenChangeReason][] {
  return fn.mock.calls.map(([open, details]) => [open, details.reason]);
}
