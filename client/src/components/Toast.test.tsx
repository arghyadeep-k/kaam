import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToastRegion, dismissToast, showToast } from './Toast';

afterEach(() => {
  act(() => dismissToast());
  vi.useRealTimers();
});

describe('Toast', () => {
  it('is one always-mounted status region', () => {
    render(<ToastRegion placement="desktop" />);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('shows a toast from anywhere, one at a time, and an action runs then dismisses', async () => {
    const user = userEvent.setup();
    render(<ToastRegion placement="phone" />);
    act(() => void showToast({ message: 'First' }));
    act(() => void showToast({ message: 'Second' }));
    expect(screen.queryByText('First')).toBeNull();
    const onClick = vi.fn();
    act(() => void showToast({ message: 'Deleted', action: { label: 'Undo', onClick } }));
    expect(screen.getByRole('status')).toHaveTextContent('Deleted');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Deleted')).toBeNull();
  });

  it('goes away after its timeout; an action toast lasts longer; 0 means until dismissed', () => {
    vi.useFakeTimers();
    render(<ToastRegion placement="desktop" />);
    act(() => void showToast({ message: 'Plain' }));
    act(() => void vi.advanceTimersByTime(3900));
    expect(screen.getByText('Plain')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.queryByText('Plain')).toBeNull();

    act(
      () =>
        void showToast({ message: 'With action', action: { label: 'Undo', onClick: () => {} } }),
    );
    act(() => void vi.advanceTimersByTime(6900));
    expect(screen.getByText('With action')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(200));
    expect(screen.queryByText('With action')).toBeNull();

    act(() => void showToast({ message: 'Sticky', timeoutMs: 0 }));
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByText('Sticky')).toBeInTheDocument();
  });

  it('the close button dismisses it', async () => {
    const user = userEvent.setup();
    render(<ToastRegion placement="desktop" />);
    act(() => void showToast({ message: 'Bye', tone: 'error' }));
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('Bye')).toBeNull();
  });

  it('keeps showing a toast when the region remounts (a route change)', () => {
    const a = render(<ToastRegion placement="phone" />);
    act(() => void showToast({ message: 'Still here', timeoutMs: 0 }));
    a.unmount();
    render(<ToastRegion placement="phone" lift={false} />);
    expect(screen.getByText('Still here')).toBeInTheDocument();
  });
});
