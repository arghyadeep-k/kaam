import { describe, expect, it, vi } from 'vitest';
import { deterministicId, newDeviceId, taskTagId, ulid } from './id';

describe('ulid', () => {
  it('has the standard format', () => {
    expect(ulid()).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
  });
  it('encodes the timestamp in the first 10 chars (known vectors)', async () => {
    // ulid() keeps module state for monotonicity, so use a fresh module instance.
    vi.resetModules();
    const fresh = await import('./id');
    expect(fresh.ulid(1469918176385).slice(0, 10)).toBe('01ARYZ6S41');
    vi.resetModules();
    expect((await import('./id')).ulid(0).slice(0, 10)).toBe('0000000000');
  });
  it('is strictly monotonic within one ms and sortable across ms', () => {
    const same = Array.from({ length: 2000 }, () => ulid(2_000_000_000_000));
    for (let i = 1; i < same.length; i++) expect(same[i]! > same[i - 1]!).toBe(true);
    const later = ulid(2_000_000_000_001);
    expect(later > same[same.length - 1]!).toBe(true);
    // clock stepping back never goes backwards
    expect(ulid(1_000) > later).toBe(true);
  });
  it('is unique', () => {
    expect(new Set(Array.from({ length: 10000 }, () => ulid())).size).toBe(10000);
  });
});

describe('deterministicId', () => {
  it('is stable (fixture)', () => {
    expect(deterministicId('a', 'b')).toBe('DSREW5NF7XEHRFG36WV1EK447J');
    expect(deterministicId()).toBe(deterministicId());
  });
  it('is 26 Crockford chars starting with D (never a valid ULID)', () => {
    const id = deterministicId('repeat', 'task1', '2026-01-01');
    expect(id).toMatch(/^D[0-9A-HJKMNP-TV-Z]{25}$/);
    expect(id).not.toMatch(/^[0-7]/);
  });
  it('distinguishes part boundaries', () => {
    expect(deterministicId('ab', 'c')).not.toBe(deterministicId('a', 'bc'));
    expect(deterministicId('a|b')).not.toBe(deterministicId('a', 'b'));
    expect(deterministicId('a')).not.toBe(deterministicId('a', ''));
  });
  it('has no collisions across 100k random inputs', () => {
    let s = 12345;
    const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s);
    const seen = new Set<string>();
    for (let i = 0; i < 100_000; i++)
      seen.add(deterministicId('x', String(rnd()), String(rnd()), String(i)));
    expect(seen.size).toBe(100_000);
  });
});

describe('misc ids', () => {
  it('taskTagId', () => expect(taskTagId('T', 'G')).toBe('T:G'));
  it('newDeviceId', () => {
    const d = newDeviceId();
    expect(d).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
    expect(d).not.toContain(':');
    expect(newDeviceId()).not.toBe(d);
  });
});
