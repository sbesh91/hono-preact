import { describe, it, expect } from 'vitest';
import { timeoutMessage } from '../timeout.js';

describe('timeoutMessage', () => {
  it('formats the canonical timed-out wording', () => {
    expect(timeoutMessage(5000)).toBe('Request timed out after 5000ms');
  });
});
