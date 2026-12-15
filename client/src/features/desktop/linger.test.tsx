import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTask, setDone } from '../../data';
import { TasksPage } from './TasksPage';
import { renderDesktop } from './testUtils';

// A wide window: the details panel is inline, not a drawer.
beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

async function setup(url = '/tasks') {
  const made = await renderDesktop(<TasksPage />, url);
  const ids: string[] = [];
  await act(async () => {
    ids.push(await createTask({ title: 'Keep me', dueDate: '2026-12-20' }));
    ids.push(await createTask({ title: 'Finish me', dueDate: '2026-12-21' }));
  });
  return { ...made, ids };
}
const row = (title: string) => screen.queryByRole('button', { name: title });
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

describe('completing a task with "Show completed" off', () => {
  it('lingers struck through with a toast, then goes after about two seconds', async () => {
    const user = userEvent.setup();
    await setup();
    await screen.findByRole('button', { name: 'Finish me' });
    await user.click(screen.getByRole('checkbox', { name: 'Mark done: Finish me' }));
    const title = await screen.findByRole('button', { name: 'Finish me' });
    expect(screen.getByRole('checkbox', { name: 'Mark not done: Finish me' })).toBeChecked();
    expect(title.className).toMatch(/done/);
    expect((await screen.findAllByText('Task completed')).length).toBeGreaterThan(0);
    expect((await screen.findAllByRole('button', { name: 'Undo' }))[0]).toBeInTheDocument();
    await wait(1000);
    expect(row('Finish me')).toBeInTheDocument();
    await waitFor(() => expect(row('Finish me')).not.toBeInTheDocument(), { timeout: 3000 });
    expect(row('Keep me')).toBeInTheDocument();
  });

  it('Undo during the linger re-opens the task and it stays', async () => {
    const user = userEvent.setup();
    const { store, ids } = await setup();
    await screen.findByRole('button', { name: 'Finish me' });
    await user.click(screen.getByRole('checkbox', { name: 'Mark done: Finish me' }));
    await user.click((await screen.findAllByRole('button', { name: 'Undo' }))[0] as HTMLElement);
    await waitFor(
      () => expect(store.getDataset().tasks.find((t) => t.id === ids[1])?.done).toBe(false),
      { timeout: 3000 },
    );
    await wait(2600);
    expect(screen.getByRole('checkbox', { name: 'Mark done: Finish me' })).not.toBeChecked();
  });

  it('un-checking a lingering task cancels the linger', async () => {
    const user = userEvent.setup();
    await setup();
    await screen.findByRole('button', { name: 'Finish me' });
    await user.click(screen.getByRole('checkbox', { name: 'Mark done: Finish me' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Mark not done: Finish me' }));
    await wait(2600);
    expect(screen.getByRole('checkbox', { name: 'Mark done: Finish me' })).toBeInTheDocument();
  });

  it('a completion that arrives from elsewhere hides immediately', async () => {
    const { ids } = await setup();
    await screen.findByRole('button', { name: 'Finish me' });
    await act(async () => {
      await setDone(ids[1] as string, true);
    });
    await waitFor(() => expect(row('Finish me')).not.toBeInTheDocument(), { timeout: 500 });
  });

  it('shows completed tasks, struck through, when the switch is on', async () => {
    const { ids } = await setup('/tasks?done=1');
    await screen.findByRole('button', { name: 'Finish me' });
    await act(async () => {
      await setDone(ids[1] as string, true);
    });
    expect(
      await screen.findByRole('checkbox', { name: 'Mark not done: Finish me' }),
    ).toBeInTheDocument();
    expect(row('Finish me')?.className).toMatch(/done/);
  });

  it('the selected task stays listed while it is selected, and hides once it is not', async () => {
    const { ids, router } = await setup();
    await screen.findByRole('button', { name: 'Finish me' });
    await act(async () => {
      await router.navigate(`/tasks?sel=${ids[1]}`);
    });
    await act(async () => {
      await setDone(ids[1] as string, true);
    });
    await wait(300);
    expect(row('Finish me')).toBeInTheDocument();
    await act(async () => {
      await router.navigate('/tasks');
    });
    await waitFor(() => expect(row('Finish me')).not.toBeInTheDocument());
  });
});
