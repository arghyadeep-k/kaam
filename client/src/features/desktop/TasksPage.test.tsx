import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createTask } from '../../data';
import { TasksPage } from './TasksPage';
import { renderDesktop } from './testUtils';

vi.mock('../../data/account', async () =>
  (await import('../../test-stubs/fakeAccount')).fakeAccountModule(),
);

async function setup(n: number) {
  const made = await renderDesktop(<TasksPage />, '/tasks', false);
  await act(async () => {
    for (let i = 0; i < n; i++) await createTask({ title: `Row ${i}`, dueDate: '2026-12-20' });
  });
  await screen.findAllByRole('listitem');
  return made;
}
/** Task ids in the order the list shows them. */
const order = () =>
  screen.getAllByRole('listitem').map((e) => e.getAttribute('data-task-id') as string);
const sel = (router: { state: { location: { search: string } } }) =>
  new URLSearchParams(router.state.location.search).get('sel');

// A wide window: the details panel is inline, not a drawer (which would take focus and the keys).
beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

describe('TasksPage keyboard', () => {
  it('ten fast j presses move the selection ten rows', async () => {
    const user = userEvent.setup({ delay: null });
    const { router } = await setup(14);
    await user.click(screen.getByRole('main').querySelector('h1') as HTMLElement);
    await user.keyboard('jjjjjjjjjj');
    await waitFor(() => expect(sel(router)).toBe(order()[9]));
    await user.keyboard('kkk');
    await waitFor(() => expect(sel(router)).toBe(order()[6]));
  });

  it('Home and End on a focused row select the first and last task', async () => {
    const user = userEvent.setup({ delay: null });
    const { router } = await setup(6);
    await user.click(screen.getAllByRole('button', { name: /^Row \d$/ })[2] as HTMLElement);
    await user.keyboard('{End}');
    await waitFor(() => expect(sel(router)).toBe(order()[5]));
    await user.keyboard('{Home}');
    await waitFor(() => expect(sel(router)).toBe(order()[0]));
  });
});
