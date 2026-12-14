import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { QuickAdd, QUICK_ADD_PLACEHOLDER, previewTokens } from './QuickAdd';
import { renderDesktop } from './testUtils';

const TODAY = '2026-12-14';

describe('previewTokens', () => {
  it('parses the design sample line', () => {
    const t = previewTokens('Call plumber fri 9am #home ^Personal', TODAY);
    expect(t.map((x) => [x.kind, x.label])).toEqual([
      ['date', 'Fri, Dec 18'],
      ['time', '9:00 AM'],
      ['tag', '#home'],
      ['list', 'Personal'],
    ]);
  });
  it('is empty for plain text', () => {
    expect(previewTokens('Buy milk', TODAY)).toEqual([]);
    expect(previewTokens('   ', TODAY)).toEqual([]);
  });
  it('shows a repeat', () => {
    const t = previewTokens('Water plants every week', TODAY);
    expect(t.some((x) => x.kind === 'repeat')).toBe(true);
  });
});

describe('QuickAdd', () => {
  it('previews the parsed tokens under the input', async () => {
    const user = userEvent.setup();
    await renderDesktop(<QuickAdd today={TODAY} />);
    const input = screen.getByPlaceholderText(QUICK_ADD_PLACEHOLDER);
    await user.type(input, 'Call plumber fri 9am #home ^Personal');
    const preview = screen.getByRole('list', { name: 'Parsed from your text' });
    expect(preview).toHaveTextContent('Fri, Dec 18');
    expect(preview).toHaveTextContent('9:00 AM');
    expect(preview).toHaveTextContent('#home');
    expect(preview).toHaveTextContent('Personal');
  });

  it('adds on Enter, clears the field and reports the new id', async () => {
    const user = userEvent.setup();
    const onAdded = vi.fn();
    const { store } = await renderDesktop(<QuickAdd today={TODAY} onAdded={onAdded} />);
    const input = screen.getByRole('textbox', { name: 'Quick add a task' });
    await user.type(input, 'Call plumber #home{Enter}');
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(1));
    expect(input).toHaveValue('');
    const [task] = store.getDataset().tasks;
    expect(task?.title).toBe('Call plumber');
  });

  it('keeps the text and shows the error when saving fails', async () => {
    const user = userEvent.setup();
    const { store } = await renderDesktop(<QuickAdd today={TODAY} />);
    vi.spyOn(store, 'commit').mockRejectedValueOnce(new Error('quota'));
    const input = screen.getByRole('textbox', { name: 'Quick add a task' });
    await user.type(input, 'Will not save{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save");
    expect(input).toHaveValue('Will not save');
    await act(async () => {});
    // typing again clears the error
    await user.type(input, '!');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('queues entries typed while one is saving: all are created, none merged', async () => {
    const user = userEvent.setup({ delay: null });
    const onAdded = vi.fn();
    const { store } = await renderDesktop(<QuickAdd today={TODAY} onAdded={onAdded} />);
    const input = screen.getByRole('textbox', { name: 'Quick add a task' });
    await user.click(input);
    for (const t of ['kilo', 'lima', 'mike', 'november']) {
      await user.type(input, `${t}{Enter}`);
    }
    await waitFor(() => expect(onAdded).toHaveBeenCalledTimes(4));
    expect(
      store
        .getDataset()
        .tasks.map((t) => t.title)
        .sort(),
    ).toEqual(['kilo', 'lima', 'mike', 'november']);
    expect(input).toHaveValue('');
  });

  it('only clears what was sent: text typed while saving stays in the field', async () => {
    const user = userEvent.setup({ delay: null });
    const { store } = await renderDesktop(<QuickAdd today={TODAY} />);
    // make the save slow so there is time to type
    const real = store.commit.bind(store);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(store, 'commit').mockImplementationOnce(async (...a: Parameters<typeof real>) => {
      await gate;
      return real(...a);
    });
    const input = screen.getByRole('textbox', { name: 'Quick add a task' });
    await user.type(input, 'first{Enter}');
    await user.type(input, 'sec');
    expect(input).toHaveValue('sec');
    release();
    await waitFor(() => expect(store.getDataset().tasks).toHaveLength(1));
    expect(input).toHaveValue('sec');
  });
});
