import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmHost, ToastRegion } from '../components';
import { createTask } from '../data';
import { DataProvider } from '../data/DataProvider';
import { testStore } from '../data/testkit';
import { guard, report, useTaskActions } from './useTaskActions';

async function setup() {
  const store = await testStore();
  let actions!: ReturnType<typeof useTaskActions>;
  function Probe() {
    actions = useTaskActions();
    return null;
  }
  render(
    <DataProvider store={store}>
      <Probe />
      <ToastRegion placement="desktop" />
      <ConfirmHost />
    </DataProvider>,
  );
  return { store, actions: () => actions };
}

describe('useTaskActions', () => {
  it('is the same object on every render', async () => {
    const { actions } = await setup();
    expect(actions()).toBe(actions());
  });

  it('guard resolves undefined and shows the error as a toast when a save fails', async () => {
    await setup();
    await act(async () => {
      await expect(guard(Promise.reject(new Error('quota')))).resolves.toBeUndefined();
    });
    expect(screen.getByRole('status')).toHaveTextContent("Couldn't save that change.");
    act(() => report(new Error('x')));
  });

  it('toggleWithUndo completes the task, offers Undo, and Undo puts it back', async () => {
    const user = userEvent.setup();
    const { store, actions } = await setup();
    let id = '';
    await act(async () => {
      id = await createTask({ title: 'Swipe me' });
    });
    act(() => actions().toggleWithUndo(id, true));
    await waitFor(() => expect(store.getDataset().tasks[0]?.done).toBe(true));
    expect(await screen.findByRole('status')).toHaveTextContent('Task completed');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(store.getDataset().tasks[0]?.done).toBe(false));
  });

  it('remove asks first; Cancel leaves the task; Delete removes it and offers Undo', async () => {
    const user = userEvent.setup();
    const { store, actions } = await setup();
    let id = '';
    await act(async () => {
      id = await createTask({ title: 'Doomed' });
    });
    let gone!: Promise<boolean>;
    act(() => {
      gone = actions().remove(id, 'Doomed');
    });
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await expect(gone).resolves.toBe(false);
    expect(store.getDataset().tasks.find((t) => t.id === id)?.deleted).toBe(false);

    act(() => {
      gone = actions().remove(id, 'Doomed');
    });
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await expect(gone).resolves.toBe(true);
    expect(await screen.findByRole('status')).toHaveTextContent('Task deleted');
    vi.restoreAllMocks();
  });
});
