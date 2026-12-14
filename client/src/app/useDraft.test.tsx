import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useDraft } from './useDraft';

describe('useDraft', () => {
  it('shows the stored value while the field is not focused', () => {
    const { result, rerender } = renderHook(({ remote }) => useDraft(remote, () => undefined), {
      initialProps: { remote: 'a' },
    });
    expect(result.current.value).toBe('a');
    rerender({ remote: 'b' });
    expect(result.current.value).toBe('b');
  });

  it('while focused, a remote change never replaces the local value, even before any edit', () => {
    const { result, rerender } = renderHook(({ remote }) => useDraft(remote, () => undefined), {
      initialProps: { remote: 'a' },
    });
    act(() => result.current.onFocus());
    rerender({ remote: 'b' });
    expect(result.current.value).toBe('a');
    act(() => result.current.onChange('mine'));
    rerender({ remote: 'c' });
    expect(result.current.value).toBe('mine');
  });

  it('saves on blur and then shows the stored value again', async () => {
    const saved: string[] = [];
    const { result, rerender } = renderHook(
      ({ remote }) => useDraft(remote, (v) => void saved.push(v)),
      { initialProps: { remote: 'a' } },
    );
    act(() => result.current.onFocus());
    act(() => result.current.onChange('mine'));
    expect(saved).toEqual([]);
    await act(async () => result.current.onBlur());
    expect(saved).toEqual(['mine']);
    rerender({ remote: 'mine' });
    rerender({ remote: 'd' });
    expect(result.current.value).toBe('d');
  });

  it('does not save when nothing changed', async () => {
    const save = vi.fn();
    const { result } = renderHook(() => useDraft('a', save));
    act(() => result.current.onFocus());
    await act(async () => result.current.onBlur());
    expect(save).not.toHaveBeenCalled();
  });

  it('commitOnChange saves each change', () => {
    const save = vi.fn();
    const { result } = renderHook(() => useDraft('a', save, { commitOnChange: true }));
    act(() => result.current.onFocus());
    act(() => result.current.onChange('b'));
    act(() => result.current.onChange('bc'));
    expect(save.mock.calls).toEqual([['b'], ['bc']]);
  });

  it('debounceMs saves after the quiet period, and flush saves at once', () => {
    vi.useFakeTimers();
    try {
      const save = vi.fn();
      const { result } = renderHook(() => useDraft('a', save, { debounceMs: 600 }));
      act(() => result.current.onFocus());
      act(() => result.current.onChange('x'));
      act(() => void vi.advanceTimersByTime(500));
      expect(save).not.toHaveBeenCalled();
      act(() => result.current.onChange('xy'));
      act(() => void vi.advanceTimersByTime(500));
      expect(save).not.toHaveBeenCalled();
      act(() => void vi.advanceTimersByTime(150));
      expect(save.mock.calls).toEqual([['xy']]);
      act(() => result.current.onChange('xyz'));
      act(() => void result.current.flush());
      expect(save.mock.calls).toEqual([['xy'], ['xyz']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('saves a pending edit when the field goes away', () => {
    const save = vi.fn();
    const { result, unmount } = renderHook(() => useDraft('a', save));
    act(() => result.current.onFocus());
    act(() => result.current.onChange('late'));
    unmount();
    expect(save).toHaveBeenCalledWith('late');
  });

  it('a change made without focus (a Clear button) is saved and not stuck', async () => {
    const save = vi.fn();
    const { result, rerender } = renderHook(({ remote }) => useDraft(remote, save), {
      initialProps: { remote: 'a' },
    });
    act(() => result.current.onChange(''));
    await act(async () => void (await result.current.flush()));
    expect(save).toHaveBeenCalledWith('');
    rerender({ remote: 'z' });
    expect(result.current.value).toBe('z');
  });
});
