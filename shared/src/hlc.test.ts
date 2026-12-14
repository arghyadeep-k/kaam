import { describe, expect, it, vi } from 'vitest';
import { compareHLC, createClock, encodeHLC, maxHLC, parseHLC, ZERO_HLC } from './hlc';

declare const console: { warn(...a: unknown[]): void };

describe('hlc encoding', () => {
  it('encodes fixed-width and round-trips', () => {
    const h = encodeHLC(1_700_000_000_000, 7, 'dev1');
    expect(h).toBe('001700000000000:00007:dev1');
    expect(parseHLC(h)).toEqual({ ms: 1_700_000_000_000, counter: 7, deviceId: 'dev1' });
    expect(ZERO_HLC).toBe('000000000000000:00000:');
  });
  it('rejects ":" in deviceId and bad numbers', () => {
    expect(() => encodeHLC(1, 0, 'a:b')).toThrow();
    expect(() => createClock('a:b')).toThrow();
    expect(() => encodeHLC(-1, 0, 'a')).toThrow();
    expect(() => encodeHLC(1, 100000, 'a')).toThrow();
    expect(() => parseHLC('nope')).toThrow();
  });
  it('string order is causal order, ties by deviceId', () => {
    const a = encodeHLC(9, 0, 'b');
    const b = encodeHLC(10, 0, 'a');
    const c = encodeHLC(10, 1, 'a');
    const d = encodeHLC(10, 1, 'b');
    expect([d, a, c, b].sort()).toEqual([a, b, c, d]);
    expect(compareHLC(a, b)).toBe(-1);
    expect(compareHLC(d, c)).toBe(1);
    expect(compareHLC(c, c)).toBe(0);
    expect(encodeHLC(99999, 0, 'x') < encodeHLC(100000, 0, 'x')).toBe(true);
  });
  it('maxHLC ignores undefined', () => {
    expect(maxHLC()).toBeUndefined();
    expect(maxHLC(undefined, 'a', 'c', 'b')).toBe('c');
  });
});

describe('createClock', () => {
  it('is strictly monotonic with a frozen wall clock', () => {
    const c = createClock('d', { wallNow: () => 1000 });
    const xs = Array.from({ length: 50 }, () => c.now());
    for (let i = 1; i < xs.length; i++) expect(xs[i]! > xs[i - 1]!).toBe(true);
    expect(parseHLC(xs[0]!).counter).toBe(0);
  });
  it('stays monotonic when the wall clock goes backwards', () => {
    let t = 5000;
    const c = createClock('d', { wallNow: () => t });
    const a = c.now();
    t = 1000;
    const b = c.now();
    t = 7000;
    const d = c.now();
    expect(a < b && b < d).toBe(true);
    expect(parseHLC(b).ms).toBe(5000);
    expect(parseHLC(d)).toMatchObject({ ms: 7000, counter: 0 });
  });
  it('receive from the future advances past the remote, and warns beyond drift without throwing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const c = createClock('me', { wallNow: () => 1000, maxDriftMs: 100 });
    const remote = encodeHLC(5000, 3, 'other');
    expect(() => c.receive(remote)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    const n = c.now();
    expect(n > remote).toBe(true);
    warn.mockRestore();
  });
  it('receive within drift does not warn; old remotes do not rewind; garbage is ignored', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const c = createClock('me', { wallNow: () => 1000 });
    c.receive(encodeHLC(1500, 0, 'o'));
    expect(warn).not.toHaveBeenCalled();
    const a = c.now();
    c.receive(encodeHLC(10, 0, 'o'));
    expect(c.now() > a).toBe(true);
    expect(parseHLC(c.now()).ms).toBe(1500);
    c.receive('garbage');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
  it('restores from initial and ties with same ms use counter', () => {
    const init = encodeHLC(9000, 4, 'me');
    const c = createClock('me', { wallNow: () => 100, initial: init });
    expect(c.now()).toBe(encodeHLC(9000, 5, 'me'));
  });
  it('rolls ms forward on counter overflow', () => {
    const c = createClock('me', { wallNow: () => 10, initial: encodeHLC(10, 99999, 'me') });
    const n = c.now();
    expect(n).toBe(encodeHLC(11, 0, 'me'));
  });
  it('two clocks never produce equal values', () => {
    const a = createClock('a', { wallNow: () => 1 });
    const b = createClock('b', { wallNow: () => 1 });
    expect(a.now()).not.toBe(b.now());
  });
});
