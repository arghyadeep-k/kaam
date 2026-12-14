import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { addDays, todayISO } from '@kaam/shared';
import { createList, createTag, createTask, setDone } from '../../data';
import { FilterScreen, resultsTarget, showLabel } from './FilterScreen';
import { renderPhone } from './testUtils';

const today = todayISO();

async function seed() {
  await createTag('home');
  const lab = await createTag('homelab');
  void lab;
  await createTask({ title: 'Patch host', tagNames: ['homelab'], dueDate: today });
  await createTask({ title: 'Rotate drive', tagNames: ['homelab'], dueDate: addDays(today, 3) });
  await createTask({ title: 'Furnace', tagNames: ['home'], dueDate: today });
  await createTask({ title: 'Someday lab', tagNames: ['homelab'] });
  const old = await createTask({ title: 'Old lab', tagNames: ['homelab'], dueDate: today });
  await setDone(old, true);
}

describe('FilterScreen', () => {
  it('shows a live count that follows the filter, with the singular label', async () => {
    await renderPhone(<FilterScreen />, '/filter', seed);
    // Done today stays visible by our rule: 3 homelab + 1 home + 1 done-today homelab = 5 total.
    await screen.findByRole('button', { name: 'Show 5 tasks' });
    await userEvent.click(screen.getByRole('button', { name: /^#home \d+$/ }));
    await screen.findByRole('button', { name: 'Show 1 task' });
    expect(screen.getByRole('button', { name: /^#home \d+$/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('counts open tasks per tag in the checklist', async () => {
    await renderPhone(<FilterScreen />, '/filter', seed);
    const row = await screen.findByRole('button', { name: /#homelab/ });
    // Three open homelab tasks; the done one is not counted.
    await waitFor(() => expect(row).toHaveTextContent('3'));
  });

  it('Reset clears tags, lists, due and completed', async () => {
    let listId = '';
    await renderPhone(
      <FilterScreen />,
      '/filter?tags=homelab&mode=all&due=week&done=1',
      async () => {
        await seed();
        listId = await createList('Work');
      },
    );
    await screen.findByRole('button', { name: /^Show \d+ tasks?$/ });
    expect(screen.getByRole('button', { name: 'Match all tags' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/filter$/));
    expect(screen.getByRole('button', { name: 'Match any tag' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('button', { name: 'Any time' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    void listId;
  });

  it('"Show N tasks" opens Today when everything fits there, else the filtered Lists results', async () => {
    const user = userEvent.setup();
    const { unmount } = await renderPhone(<FilterScreen />, '/filter?tags=home', seed);
    await user.click(await screen.findByRole('button', { name: 'Show 1 task' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/today?tags=home');
    unmount();

    await renderPhone(<FilterScreen />, '/filter?tags=homelab', seed);
    // "Someday lab" has no date, so Today cannot show every match.
    await user.click(await screen.findByRole('button', { name: /^Show \d+ tasks?$/ }));
    expect(screen.getByTestId('location')).toHaveTextContent('/lists?tags=homelab');
  });

  it('Save as list asks for a name and stores a smart list with the filter', async () => {
    const user = userEvent.setup();
    const { store } = await renderPhone(<FilterScreen />, '/filter?tags=homelab&mode=all', seed);
    await user.click(await screen.findByRole('button', { name: 'Save as list' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save as list' });
    expect(dialog).toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), 'Lab stuff');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(store.getDataset().smartLists).toHaveLength(1));
    const sl = store.getDataset().smartLists[0];
    expect(sl?.name).toBe('Lab stuff');
    expect(sl?.filter.mode).toBe('all');
    expect(sl?.filter.tagIds).toHaveLength(1);
    expect(sl?.filter.view).toBe('all');
  });
});

describe('resultsTarget / showLabel', () => {
  const v = (dueDate: string | null) => ({ task: { dueDate } }) as never;
  it('goes to Today only when nothing falls outside it', () => {
    const f = { listIds: [], due: 'any' as const };
    expect(resultsTarget([v(today), v(addDays(today, 6))], f, today)).toBe('/today');
    expect(resultsTarget([v(today), v(addDays(today, 7))], f, today)).toBe('/lists');
    expect(resultsTarget([v(today), v(null)], f, today)).toBe('/lists');
    expect(resultsTarget([], f, today)).toBe('/today');
  });
  it('goes to Lists for list or due-range filters', () => {
    expect(resultsTarget([v(today)], { listIds: ['x'], due: 'any' }, today)).toBe('/lists');
    expect(resultsTarget([v(today)], { listIds: [], due: 'week' }, today)).toBe('/lists');
    expect(resultsTarget([v(today)], { listIds: [], due: 'today' }, today)).toBe('/today');
  });
  it('pluralises', () => {
    expect(showLabel(1)).toBe('Show 1 task');
    expect(showLabel(0)).toBe('Show 0 tasks');
  });
});
