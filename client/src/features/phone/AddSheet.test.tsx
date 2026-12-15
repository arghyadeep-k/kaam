import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDays, todayISO } from '@kaam/shared';
import * as data from '../../data';
import { AddSheet, thisWeekend } from './AddSheet';
import { renderPhone } from './testUtils';

afterEach(() => vi.restoreAllMocks());
const today = todayISO();

describe('thisWeekend', () => {
  it('is the coming Saturday, or today on a weekend', () => {
    expect(thisWeekend('2026-12-14')).toBe('2026-12-19'); // Mon
    expect(thisWeekend('2026-12-18')).toBe('2026-12-19'); // Fri
    expect(thisWeekend('2026-12-19')).toBe('2026-12-19'); // Sat
    expect(thisWeekend('2026-12-20')).toBe('2026-12-20'); // Sun
  });
});

describe('AddSheet', () => {
  it('previews what the text parses to', async () => {
    await renderPhone(<AddSheet preset={{}} onClose={() => {}} />);
    const input = screen.getByLabelText('New task');
    expect(input).toHaveAttribute('placeholder', 'Call plumber fri 9am #home ^Personal');
    await userEvent.type(input, 'Call plumber fri 9am #home ^Personal');
    const preview = screen.getByLabelText('Parsed from your text');
    expect(preview).toHaveTextContent('fri');
    expect(preview).toHaveTextContent('9am');
    expect(preview).toHaveTextContent('#home');
    expect(preview).toHaveTextContent('^Personal');
  });

  it('starts with the preset date and creates the task on it, staying open for the next one', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const day = addDays(today, 9);
    const { store } = await renderPhone(<AddSheet preset={{ date: day }} onClose={onClose} />);
    await user.type(screen.getByLabelText('New task'), 'Buy stamps #errands');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(store.getDataset().tasks).toHaveLength(1));
    const t = store.getDataset().tasks[0];
    expect(t).toMatchObject({ title: 'Buy stamps', dueDate: day });
    expect(store.getDataset().tags.map((x) => x.name)).toEqual(['errands']);
    // The input clear and the toast render after the store write resolves.
    await waitFor(() => expect(screen.getByLabelText('New task')).toHaveValue(''));
    expect(await screen.findByText('Added “Buy stamps”')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    // The preset date sticks for rapid entry.
    await user.type(screen.getByLabelText('New task'), 'Second');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(store.getDataset().tasks).toHaveLength(2));
    expect(store.getDataset().tasks.every((x) => x.dueDate === day)).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('a date typed in the text wins over the buttons; Tomorrow sets the date otherwise', async () => {
    const user = userEvent.setup();
    const { store } = await renderPhone(<AddSheet preset={{}} onClose={() => {}} />);
    await user.click(screen.getByRole('button', { name: 'Tomorrow' }));
    await user.type(screen.getByLabelText('New task'), 'Water plants');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(store.getDataset().tasks).toHaveLength(1));
    expect(store.getDataset().tasks[0]?.dueDate).toBe(addDays(today, 1));
  });

  it('keeps the text and shows the error when saving fails', async () => {
    const user = userEvent.setup();
    await renderPhone(<AddSheet preset={{}} onClose={() => {}} />);
    vi.spyOn(data.DataStore.prototype, 'commit').mockRejectedValueOnce(new Error('quota'));
    await user.type(screen.getByLabelText('New task'), 'Will fail');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save");
    expect(screen.getByLabelText('New task')).toHaveValue('Will fail');
  });

  it('shows the parsed parts as list items', async () => {
    await renderPhone(<AddSheet preset={{}} onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('New task'), 'Call plumber fri #home');
    const list = screen.getByRole('list', { name: 'Parsed from your text' });
    expect(within(list).getAllByRole('listitem').length).toBeGreaterThanOrEqual(2);
  });

  it('a preset tap keeps focus in the text field', async () => {
    const user = userEvent.setup();
    await renderPhone(<AddSheet preset={{}} onClose={() => {}} />);
    const input = screen.getByLabelText('New task');
    await user.type(input, 'Water plants');
    await user.click(screen.getByRole('button', { name: 'Tomorrow' }));
    expect(input).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'This weekend' }));
    expect(input).toHaveFocus();
  });

  it('fast entries are queued: none lost or merged, and the field only clears what was sent', async () => {
    const user = userEvent.setup({ delay: null });
    const { store } = await renderPhone(<AddSheet preset={{}} onClose={() => {}} />);
    const input = screen.getByLabelText('New task');
    for (const t of ['one', 'two', 'three']) await user.type(input, `${t}{Enter}`);
    await waitFor(() => expect(store.getDataset().tasks).toHaveLength(3));
    expect(
      store
        .getDataset()
        .tasks.map((t) => t.title)
        .sort(),
    ).toEqual(['one', 'three', 'two']);
    expect(input).toHaveValue('');
  });
});
