import { describe, expect, it } from 'vitest';
import { backoffDelay } from './backoff';

describe('backoffDelay', () => {
  it('doubles from 1s and caps at 60s', () => {
    const d = (a: number) => backoffDelay(a, () => 0);
    expect([0, 1, 2, 3, 4, 5, 6, 7, 20].map(d)).toEqual([
      1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000,
    ]);
  });
  it('adds up to 25% jitter, never exceeding the cap', () => {
    expect(backoffDelay(0, () => 1)).toBe(1250);
    expect(backoffDelay(10, () => 1)).toBe(60000);
  });
});
