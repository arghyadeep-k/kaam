import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LEAVE_MS,
  LINGER_MS,
  cancelLinger,
  clearLingers,
  startLinger,
  useLingerIds,
  useLingerPhase,
} from './linger';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  clearLingers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const advance = (ms: number) =>
  act(() => {
    vi.advanceTimersByTime(ms);
  });

describe('linger store', () => {
  it('keeps a completed task, then marks it leaving, then drops it', () => {
    const ids = renderHook(() => useLingerIds());
    const phase = renderHook(() => useLingerPhase('a'));
    expect(ids.result.current.size).toBe(0);
    act(() => startLinger('a'));
    expect(ids.result.current.has('a')).toBe(true);
    expect(phase.result.current).toBe('lingering');
    advance(LINGER_MS - 1);
    expect(phase.result.current).toBe('lingering');
    advance(1);
    expect(phase.result.current).toBe('leaving');
    expect(ids.result.current.has('a')).toBe(true);
    advance(LEAVE_MS);
    expect(phase.result.current).toBeUndefined();
    expect(ids.result.current.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancel (the task was re-opened) removes it and its timer at once', () => {
    const ids = renderHook(() => useLingerIds());
    act(() => startLinger('a'));
    act(() => cancelLinger('a'));
    expect(ids.result.current.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    advance(LINGER_MS * 2);
    expect(ids.result.current.size).toBe(0);
  });

  it('starting again restarts the clock; each id has its own', () => {
    const ids = renderHook(() => useLingerIds());
    act(() => startLinger('a'));
    advance(1500);
    act(() => startLinger('a')); // restarted: would have expired at 2000, now at 3500
    advance(400);
    act(() => startLinger('b')); // expires at 3900
    advance(1600);
    expect([...ids.result.current].sort()).toEqual(['a', 'b']);
    advance(LEAVE_MS);
    expect([...ids.result.current]).toEqual(['b']);
    advance(LINGER_MS);
    expect(ids.result.current.size).toBe(0);
  });

  it('with reduced motion it just disappears, with no leaving phase', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }));
    const phase = renderHook(() => useLingerPhase('a'));
    act(() => startLinger('a'));
    advance(LINGER_MS);
    expect(phase.result.current).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the id set keeps its identity until something changes', () => {
    const ids = renderHook(() => useLingerIds());
    const first = ids.result.current;
    ids.rerender();
    expect(ids.result.current).toBe(first);
    act(() => cancelLinger('nope'));
    expect(ids.result.current).toBe(first);
  });

  it('clearLingers stops every timer', () => {
    act(() => {
      startLinger('a');
      startLinger('b');
    });
    expect(vi.getTimerCount()).toBe(2);
    act(() => clearLingers());
    expect(vi.getTimerCount()).toBe(0);
  });
});
