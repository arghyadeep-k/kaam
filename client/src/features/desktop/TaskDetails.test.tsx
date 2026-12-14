import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useEffect, useState } from 'react';
import type { ID, ISODate } from '@kaam/shared';
import { addSubtask, createTask, updateTask } from '../../data';
import { useTaskView } from './hooks';
import { NOTES_PLACEHOLDER, TaskDetails, repeatChoice, ruleFor } from './TaskDetails';
import { renderDesktop } from './testUtils';

const TODAY: ISODate = '2026-12-14';

let setHolderId: (id: ID) => void = () => {};

function Panel() {
  const [id, setId] = useState<ID | null>(null);
  useEffect(() => {
    setHolderId = setId;
  }, []);
  const view = useTaskView(id);
  if (!view) return <p>no task</p>;
  return <TaskDetails view={view} today={TODAY} onClose={() => {}} />;
}

/** Mounts the panel for a freshly created task. */
async function show(init: Parameters<typeof createTask>[0]) {
  const made = await renderDesktop(<Panel />);
  let id = '';
  await act(async () => {
    id = await createTask(init);
    setHolderId(id);
  });
  return { store: made.store, id };
}

const row = (store: { getDataset: () => { tasks: { id: string }[] } }, id: string) =>
  store.getDataset().tasks.find((t) => t.id === id) as unknown as Record<string, unknown>;

describe('TaskDetails', () => {
  it('shows the fields with the design copy', async () => {
    const { id } = await show({
      title: 'Renew certs',
      dueDate: TODAY,
      dueTime: '09:00',
      notes: '',
      tagNames: ['homelab'],
    });
    expect(id).toBeTruthy();
    expect(await screen.findByRole('heading', { level: 2, name: /Renew certs/ })).toBeVisible();
    // The heading is just the title; renaming is a separate button.
    expect(screen.getByRole('heading', { level: 2 })).toHaveAccessibleName('Renew certs');
    expect(screen.getByRole('button', { name: 'Due: Mon, Dec 14 at 9:00 AM' })).toHaveTextContent(
      'Mon, Dec 14 at 9:00 AM',
    );
    expect(screen.getByRole('button', { name: 'Repeat: Does not repeat' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reminder: None' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove tag homelab' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Notes/ })).toHaveTextContent(NOTES_PLACEHOLDER);
    expect(screen.getByText(/Created/)).toBeInTheDocument();
  });

  it('renames inline: Enter saves, Escape cancels', async () => {
    const user = userEvent.setup();
    const { store, id } = await show({ title: 'Old name' });
    await user.click(await screen.findByRole('button', { name: /Edit title/ }));
    const input = screen.getByRole('textbox', { name: 'Task title' });
    await user.clear(input);
    await user.type(input, 'New name{Enter}');
    await waitFor(() => expect(row(store, id).title).toBe('New name'));

    await user.click(screen.getByRole('button', { name: /Edit title/ }));
    await user.type(screen.getByRole('textbox', { name: 'Task title' }), ' extra{Escape}');
    await act(async () => {});
    expect(row(store, id).title).toBe('New name');
  });

  it('does not clobber a field being typed in when a remote update arrives', async () => {
    const user = userEvent.setup();
    const { store, id } = await show({ title: 'T', notes: 'start' });
    await user.click(await screen.findByTestId('notes-rendered'));
    const area = screen.getByRole('textbox', { name: 'Notes' });
    await user.type(area, ' mine');
    expect(area).toHaveValue('start mine');
    // another tab or device changes the same field
    await act(async () => {
      await updateTask(id, { notes: 'remote edit' });
    });
    expect(row(store, id).notes).toBe('remote edit');
    expect(area).toHaveValue('start mine');
    // leaving the field saves what the user typed
    await user.tab();
    await waitFor(() => expect(row(store, id).notes).toBe('start mine'));
  });

  it('shows a remote update to a field that is not being edited', async () => {
    const { id } = await show({ title: 'Before' });
    await act(async () => {
      await updateTask(id, { title: 'After' });
    });
    expect(await screen.findByRole('heading', { level: 2, name: /After/ })).toBeVisible();
  });

  it('autosaves notes after 600ms of quiet', async () => {
    const user = userEvent.setup();
    const { store, id } = await show({ title: 'T' });
    await user.click(await screen.findByRole('button', { name: /^Notes/ }));
    const area = screen.getByRole('textbox', { name: 'Notes' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await user.type(area, 'hello');
      expect(row(store, id).notes).toBe('');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(650);
      });
      await waitFor(() => expect(row(store, id).notes).toBe('hello'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('adds and removes tags, with autocomplete from existing tags', async () => {
    const user = userEvent.setup();
    const { store, id } = await show({ title: 'T', tagNames: ['home'] });
    await act(async () => {
      const other = await createTask({ title: 'Other', tagNames: ['errands'] });
      expect(other).toBeTruthy();
    });
    await user.click(await screen.findByRole('button', { name: '+ Add tag' }));
    const input = screen.getByRole('combobox', { name: 'New tag name' });
    expect(document.querySelector('datalist option[value="errands"]')).not.toBeNull();
    await user.type(input, 'errands{Enter}');
    await waitFor(() =>
      expect(store.getDataset().taskTags.filter((x) => x.taskId === id && !x.deleted)).toHaveLength(
        2,
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Remove tag home' }));
    await waitFor(() =>
      expect(store.getDataset().taskTags.filter((x) => x.taskId === id && !x.deleted)).toHaveLength(
        1,
      ),
    );
  });

  it('lists subtasks with "n of m", toggles, renames and deletes', async () => {
    const user = userEvent.setup();
    const { store, id } = await show({ title: 'T' });
    await act(async () => {
      await addSubtask(id, 'One');
      await addSubtask(id, 'Two');
    });
    expect(await screen.findByText('0 of 2')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Mark done: One' }));
    expect(await screen.findByText('1 of 2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Rename subtask: Two' }));
    const input = screen.getByRole('textbox', { name: 'Subtask title' });
    await user.clear(input);
    await user.type(input, 'Second{Enter}');
    await waitFor(() =>
      expect(
        store
          .getDataset()
          .subtasks.map((s) => s.title)
          .sort(),
      ).toEqual(['One', 'Second']),
    );

    await user.click(screen.getByRole('button', { name: 'Delete subtask: One' }));
    await waitFor(() => expect(screen.queryByText('Mark done: One')).toBeNull());

    await user.click(screen.getByRole('button', { name: '+ Add subtask' }));
    await user.type(screen.getByRole('textbox', { name: 'New subtask' }), 'Third{Enter}');
    await waitFor(() => expect(screen.getByText('Third')).toBeInTheDocument());
  });

  it('a repeat with no due date sets the due date to today', async () => {
    const user = userEvent.setup();
    const { store, id } = await show({ title: 'T' });
    await user.click(await screen.findByRole('button', { name: /^Repeat:/ }));
    const dialog = screen.getByRole('dialog', { name: 'Repeat' });
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Repeat' }), 'week');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(store, id).repeat).toEqual({ kind: 'weeks', every: 1 }));
    expect(row(store, id).dueDate).toBe(TODAY);
  });

  it('edits the due date in a popover; Clear due date removes it', async () => {
    const user = userEvent.setup();
    const { store, id } = await show({ title: 'T', dueDate: TODAY, dueTime: '09:00' });
    await user.click(await screen.findByRole('button', { name: /^Due:/ }));
    const dialog = screen.getByRole('dialog', { name: 'Due date' });
    const date = within(dialog).getByLabelText('Date');
    await user.clear(date);
    await user.type(date, '2026-12-20');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(store, id).dueDate).toBe('2026-12-20'));
    expect(row(store, id).dueTime).toBe('09:00');
    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: /^Due:/ }));
    await user.click(screen.getByRole('button', { name: 'Clear due date' }));
    await waitFor(() => expect(row(store, id).dueDate).toBeNull());
    expect(row(store, id).dueTime).toBeNull();
    expect(screen.getByRole('button', { name: 'Due: No date' })).toBeInTheDocument();
  });

  it('edits the reminder in a popover; Clear reminder removes it', async () => {
    const user = userEvent.setup();
    const { store, id } = await show({ title: 'T' });
    await user.click(await screen.findByRole('button', { name: 'Reminder: None' }));
    expect(screen.queryByRole('button', { name: 'Clear reminder' })).toBeNull();
    await user.type(screen.getByLabelText('Remind me at'), '2026-12-15T08:30');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(row(store, id).reminder).toBe('2026-12-15T08:30'));
    await user.click(screen.getByRole('button', { name: /^Reminder:/ }));
    await user.click(screen.getByRole('button', { name: 'Clear reminder' }));
    await waitFor(() => expect(row(store, id).reminder).toBeNull());
  });

  it('does not show an Edit notes link: clicking the notes edits them', async () => {
    const user = userEvent.setup();
    await show({ title: 'T', notes: 'some **notes**' });
    expect(screen.queryByRole('button', { name: 'Edit notes' })).toBeNull();
    await user.click(await screen.findByTestId('notes-rendered'));
    expect(screen.getByRole('textbox', { name: 'Notes' })).toHaveFocus();
  });

  it('delete asks first, then offers Undo', async () => {
    const user = userEvent.setup();
    const { store, id } = await show({ title: 'Doomed' });
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this task?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(store.getDataset().tasks.find((t) => t.id === id)).toBeUndefined());
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(store.getDataset().tasks.find((t) => t.id === id)).toBeDefined());
  });
});

describe('repeat helpers', () => {
  it('maps rules to presets and back', () => {
    expect(repeatChoice(null)).toBe('none');
    expect(repeatChoice({ kind: 'days', every: 1 })).toBe('day');
    expect(repeatChoice({ kind: 'weeks', every: 2 })).toBe('2weeks');
    expect(repeatChoice({ kind: 'monthlyOn', day: 14 })).toBe('monthlyOn');
    expect(repeatChoice({ kind: 'days', every: 60 })).toBe('custom');
    expect(ruleFor('monthlyOn', 14, null)).toEqual({ kind: 'monthlyOn', day: 14 });
    expect(ruleFor('none', 1, { kind: 'days', every: 2 })).toBeNull();
  });
});
