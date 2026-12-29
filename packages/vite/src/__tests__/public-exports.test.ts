import { expect, it } from 'vitest';
import * as api from '../index.js';

it('exports honoPreact and nothing else at runtime', () => {
  expect(Object.keys(api)).toEqual(['honoPreact']);
});
