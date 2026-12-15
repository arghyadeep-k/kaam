import { act, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createTask, setDone, useLingerIds } from '../../data';
import { TasksPage } from './TasksPage';
import { renderDesktop } from './testUtils';

vi.mock('../../data/account', async () =>
  (await import('../../test-stubs/fakeAccount')).fakeAccountModule(),
);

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
const rowEl = (id: string) => document.querySelector<HTMLElement>(`[data-task-id="${id}"]`);
/** Watches for `ms`: the row must stay listed and never get the leaving class. */
async function neverLeaves(id: string, ms: number) {
  for (let t = 0; t < ms; t += 100) {
    await wait(100);
    expect(rowEl(id)).not.toBeNull();
    expect(rowEl(id)?.className).not.toMatch(/leaving/);
  }
}

// Lingers take ~2.2s and some tests then watch for 2.6s more, which exceeds vitest's 5s default
// when the whole suite runs in parallel. Waits below return as soon as they pass.
vi.setConfig({ testTimeout: 20_000 });

describe('completing a task with "Show completed" off', () => {
  it('lingers struck through with a toast, then goes after about two seconds', async () => {
    const user = userEvent.setup();
    await setup();
    await screen.findByRole('button', { name: 'Finish me' });
    await user.click(screen.getByRole('checkbox', { name: 'Mark done: Finish me' }));
    const title = await screen.findByRole('button', { name: 'Finish me' });
    expect(await screen.findByRole('checkbox', { name: 'Mark not done: Finish me' })).toBeChecked();
    expect(title.className).toMatch(/done/);
    expect((await screen.findAllByText('Task completed')).length).toBeGreaterThan(0);
    expect((await screen.findAllByRole('button', { name: 'Undo' }))[0]).toBeInTheDocument();
    await wait(1000);
    expect(row('Finish me')).toBeInTheDocument();
    await waitFor(() => expect(row('Finish me')).not.toBeInTheDocument(), { timeout: 8000 });
    expect(row('Keep me')).toBeInTheDocument();
  });

  it('Undo during the linger re-opens the task and it stays', async () => {
    const user = userEvent.setup();
    const { store, ids } = await setup();
    await screen.findByRole('button', { name: 'Finish me' });
    await user.click(screen.getByRole('checkbox', { name: 'Mark done: Finish me' }));
    await waitFor(() =>
      expect(store.getDataset().tasks.find((t) => t.id === ids[1])?.done).toBe(true),
    );
    await user.click((await screen.findAllByRole('button', { name: 'Undo' }))[0] as HTMLElement);
    await waitFor(
      () => expect(store.getDataset().tasks.find((t) => t.id === ids[1])?.done).toBe(false),
      { timeout: 8000 },
    );
    const lingering = renderHook(() => useLingerIds());
    expect(lingering.result.current.has(ids[1] as string)).toBe(false); // Undo cancelled it
    await neverLeaves(ids[1] as string, 2600);
    expect(screen.getByRole('checkbox', { name: 'Mark done: Finish me' })).not.toBeChecked();
  });

  it('un-checking a lingering task cancels the linger', async () => {
    const user = userEvent.setup();
    const { ids } = await setup();
    await screen.findByRole('button', { name: 'Finish me' });
    await user.click(screen.getByRole('checkbox', { name: 'Mark done: Finish me' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Mark not done: Finish me' }));
    const lingering = renderHook(() => useLingerIds());
    await waitFor(() => expect(lingering.result.current.has(ids[1] as string)).toBe(false)); // un-check cancelled it
    await neverLeaves(ids[1] as string, 2600);
    expect(screen.getByRole('checkbox', { name: 'Mark done: Finish me' })).toBeInTheDocument();
  });

  it('a completion that arrives from elsewhere hides immediately', async () => {
    const { ids } = await setup();
    await screen.findByRole('button', { name: 'Finish me' });
    await act(async () => {
      await setDone(ids[1] as string, true);
    });
    await waitFor(() => expect(row('Finish me')).not.toBeInTheDocument(), { timeout: 1500 });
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

  it('the selected row never fades while selected: x completes it and it stays put', async () => {
    const user = userEvent.setup();
    const { ids, router } = await setup();
    await user.click(await screen.findByRole('button', { name: 'Finish me' }));
    await waitFor(() => expect(router.state.location.search).toContain(`sel=${ids[1]}`));
    await user.keyboard('x');
    await screen.findByRole('checkbox', { name: 'Mark not done: Finish me' });
    await neverLeaves(ids[1] as string, 2600);
    await act(async () => {
      await router.navigate('/tasks');
    });
    await waitFor(() => expect(row('Finish me')).not.toBeInTheDocument());
  });

  it('focus moves to the next row when the focused row leaves after its linger', async () => {
    const user = userEvent.setup();
    const { ids } = await setup();
    await user.click(await screen.findByRole('checkbox', { name: 'Mark done: Keep me' }));
    const checked = await screen.findByRole('checkbox', { name: 'Mark not done: Keep me' });
    await waitFor(() => expect(document.activeElement).toBe(checked));
    await waitFor(() => expect(row('Keep me')).not.toBeInTheDocument(), { timeout: 8000 });
    await waitFor(() => expect(document.activeElement?.id).toBe(`task-title-${ids[1]}`), {
      timeout: 3000,
    });
  });

  it('focus stays where the user put it when they click away before the row leaves', async () => {
    const user = userEvent.setup();
    await setup();
    await user.click(await screen.findByRole('checkbox', { name: 'Mark done: Keep me' }));
    await user.click(document.body);
    expect(document.activeElement).toBe(document.body);
    await waitFor(() => expect(row('Keep me')).not.toBeInTheDocument(), { timeout: 8000 });
    await wait(300);
    expect(document.activeElement).toBe(document.body);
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
