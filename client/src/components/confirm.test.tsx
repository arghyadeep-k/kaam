import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ConfirmHost, confirm, prompt } from './confirm';

describe('confirm', () => {
  it('resolves true on the confirm button and false on Cancel or Escape', async () => {
    const user = userEvent.setup();
    render(<ConfirmHost />);
    let p!: Promise<boolean>;
    act(() => {
      p = confirm({
        title: 'Delete it?',
        body: 'Gone forever.',
        confirmLabel: 'Delete',
        danger: true,
      });
    });
    const dialog = await screen.findByRole('dialog', { name: 'Delete it?' });
    expect(dialog).toHaveTextContent('Gone forever.');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await expect(p).resolves.toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();

    act(() => {
      p = confirm({ title: 'Sure?' });
    });
    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await expect(p).resolves.toBe(false);

    act(() => {
      p = confirm({ title: 'Again?' });
    });
    // jsdom has no native Escape handling: the cancel event is what the browser fires.
    (await screen.findByRole('dialog', { name: 'Again?' })).dispatchEvent(
      new Event('cancel', { cancelable: true }),
    );
    await expect(p).resolves.toBe(false);
  });

  it('a danger confirm uses the danger button, a plain one does not', async () => {
    render(<ConfirmHost />);
    const user = userEvent.setup();
    let p!: Promise<boolean>;
    act(() => {
      p = confirm({ title: 'Danger', confirmLabel: 'Do it', danger: true });
    });
    const button = await screen.findByRole('button', { name: 'Do it' });
    expect(button.className).toContain('danger');
    expect(screen.getByRole('button', { name: 'Cancel' }).className).not.toContain('danger');
    await user.click(button);
    await expect(p).resolves.toBe(true);
  });

  it('shows queued questions one after the other', async () => {
    const user = userEvent.setup();
    render(<ConfirmHost />);
    let a!: Promise<boolean>;
    let b!: Promise<boolean>;
    act(() => {
      a = confirm({ title: 'First?' });
      b = confirm({ title: 'Second?' });
    });
    await screen.findByRole('dialog', { name: 'First?' });
    expect(screen.queryByRole('dialog', { name: 'Second?' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await expect(a).resolves.toBe(true);
    await screen.findByRole('dialog', { name: 'Second?' });
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await expect(b).resolves.toBe(false);
  });
});

describe('prompt', () => {
  it('resolves with the trimmed text, or null when cancelled', async () => {
    const user = userEvent.setup();
    render(<ConfirmHost />);
    let p!: Promise<string | null>;
    act(() => {
      p = prompt({ title: 'New list', label: 'Name', confirmLabel: 'Create' });
    });
    expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled();
    await user.type(await screen.findByLabelText('Name'), '  Groceries  ');
    await user.click(screen.getByRole('button', { name: 'Create' }));
    await expect(p).resolves.toBe('Groceries');

    act(() => {
      p = prompt({ title: 'Rename', label: 'Name', initial: 'Old' });
    });
    expect(await screen.findByLabelText('Name')).toHaveValue('Old');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await expect(p).resolves.toBeNull();
  });

  it('keeps the dialog open and shows the message when submit returns an error', async () => {
    const user = userEvent.setup();
    render(<ConfirmHost />);
    let calls = 0;
    let p!: Promise<string | null>;
    act(() => {
      p = prompt({
        title: 'Save',
        label: 'Name',
        confirmLabel: 'Save',
        submit: (v) => {
          calls++;
          if (v === 'dup') return 'That name is taken.';
          if (v === 'boom') throw new Error('Could not save');
        },
      });
    });
    const input = await screen.findByLabelText('Name');
    await user.type(input, 'dup{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('That name is taken.');
    await user.clear(input);
    await user.type(input, 'boom{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save');
    await user.clear(input);
    await user.type(input, 'fine{Enter}');
    await expect(p).resolves.toBe('fine');
    expect(calls).toBe(3);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
