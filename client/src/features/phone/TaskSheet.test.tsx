import { act, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { addSubtask, createTask, updateTask } from '../../data';
import type { DataStore } from '../../data/store';
import { renderPhone } from './testUtils';
import { TaskSheet, repeatChoice } from './TaskSheet';
import { useDraft } from './useDraft';

describe('TaskSheet', () => {
  it('a remote edit does not clobber a field being edited, but updates untouched fields', async () => {
    const user = userEvent.setup();
    const { id } = await open(async () => ({
      id: await createTask({ title: 'Original', notes: 'first notes' }),
    }));
    const title = await screen.findByRole('textbox', { name: 'Title' });
    expect(title).toHaveValue('Original');
    // The user starts typing a new title...
    await user.click(title);
    await user.type(title, ' + mine');
    expect(title).toHaveValue('Original + mine');
    // ...while another device changes the title and the notes.
    await act(async () => {
      await updateTask(id, { title: 'Remote title', notes: 'remote notes' });
    });
    // The notes were untouched, so they follow the remote value (shown rendered).
    await waitFor(() =>
      expect(screen.getByTestId('notes-preview')).toHaveTextContent('remote notes'),
    );
    // The title being edited keeps the user's text.
    expect(title).toHaveValue('Original + mine');
  });

  it('saves a renamed title and a new subtask', async () => {
    const user = userEvent.setup();
    const { id, store } = await open(async () => {
      const id = await createTask({ title: 'Plan trip' });
      await addSubtask(id, 'Book flights');
      return { id };
    });
    const title = await screen.findByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'Plan the trip');
    await user.tab(); // blur saves immediately
    await waitFor(() =>
      expect(store.getDataset().tasks.find((t) => t.id === id)?.title).toBe('Plan the trip'),
    );
    await user.type(screen.getByRole('textbox', { name: 'Add subtask' }), 'Pack bags{Enter}');
    await waitFor(() =>
      expect(store.getDataset().subtasks.map((s) => s.title)).toContain('Pack bags'),
    );
    const subs = screen.getByRole('region', { name: 'Subtasks' });
    expect(within(subs).getByRole('textbox', { name: 'Subtask: Pack bags' })).toBeInTheDocument();
  });

  it('adds a tag with autocomplete and removes one', async () => {
    const user = userEvent.setup();
    const { id, store } = await open(async () => {
      const id = await createTask({ title: 'Tagged', tagNames: ['home'] });
      await createTask({ title: 'Other', tagNames: ['homelab'] });
      return { id };
    });
    await screen.findByRole('button', { name: 'Remove tag #home' });
    await user.type(screen.getByRole('textbox', { name: 'Add tag' }), 'homel');
    await user.click(screen.getByRole('button', { name: '#homelab' }));
    await screen.findByRole('button', { name: 'Remove tag #homelab' });
    await user.click(screen.getByRole('button', { name: 'Remove tag #home' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Remove tag #home' })).not.toBeInTheDocument(),
    );
    expect(store.getDataset().taskTags.filter((t) => t.taskId === id)).toHaveLength(1);
  });
});

async function open(seed: (store: DataStore) => Promise<{ id: string }>) {
  const r = await renderPhone<{ id: string }>(
    ({ id }) => <TaskSheet id={id} onClose={() => {}} />,
    '/today',
    seed,
  );
  return { store: r.store, id: r.seeded.id };
}

describe('useDraft', () => {
  it('adopts remote changes only while the field has no unsaved edit', () => {
    const saved: string[] = [];
    const { result, rerender } = renderHook(
      ({ remote }) => useDraft(remote, (v) => void saved.push(v), 10_000),
      { initialProps: { remote: 'a' } },
    );
    rerender({ remote: 'b' });
    expect(result.current.value).toBe('b');
    act(() => result.current.onChange('mine'));
    rerender({ remote: 'c' });
    expect(result.current.value).toBe('mine');
    act(() => result.current.flush());
    expect(saved).toEqual(['mine']);
    rerender({ remote: 'mine' });
    rerender({ remote: 'd' });
    expect(result.current.value).toBe('d');
  });
});

describe('repeatChoice', () => {
  it('maps rules to the preset options, else Custom', () => {
    expect(repeatChoice(null)).toBe('none');
    expect(repeatChoice({ kind: 'days', every: 1 })).toBe('d1');
    expect(repeatChoice({ kind: 'weeks', every: 2 })).toBe('w2');
    expect(repeatChoice({ kind: 'monthlyOn', day: 5 })).toBe('on');
    expect(repeatChoice({ kind: 'days', every: 60 })).toBe('custom');
  });
});
