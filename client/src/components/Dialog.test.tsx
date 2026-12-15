import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Drawer, Modal, Sheet } from './Dialog';

function Opener({ kind }: { kind: 'modal' | 'sheet' | 'drawer' }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <div>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && kind === 'modal' && (
        <Modal title="A modal" onClose={close}>
          <button>Inside</button>
        </Modal>
      )}
      {open && kind === 'sheet' && (
        <Sheet title="A sheet" onClose={close}>
          <button>Inside</button>
        </Sheet>
      )}
      {open && kind === 'drawer' && (
        <Drawer title="A drawer" onClose={close}>
          <button>Inside</button>
        </Drawer>
      )}
    </div>
  );
}

describe('Dialog family', () => {
  it.each([
    ['modal', 'A modal'],
    ['sheet', 'A sheet'],
    ['drawer', 'A drawer'],
  ] as const)(
    '%s is a named dialog that Escape closes and returns focus to the opener',
    async (kind, name) => {
      const user = userEvent.setup();
      render(<Opener kind={kind} />);
      const opener = screen.getByRole('button', { name: 'Open' });
      await user.click(opener);
      expect(screen.getByRole('dialog', { name })).toBeInTheDocument();
      // jsdom has no showModal: the native Escape is simulated by the cancel event.
      screen.getByRole('dialog', { name }).dispatchEvent(new Event('cancel', { cancelable: true }));
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(opener).toHaveFocus();
    },
  );

  it('opens with showModal when the browser has it', async () => {
    const show = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    const original = HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal = show;
    try {
      const user = userEvent.setup();
      render(<Opener kind="drawer" />);
      await user.click(screen.getByRole('button', { name: 'Open' }));
      expect(show).toHaveBeenCalledTimes(1);
      // the drawer itself takes focus so keys land inside it
      expect(screen.getByRole('dialog', { name: 'A drawer' })).toHaveFocus();
    } finally {
      HTMLDialogElement.prototype.showModal = original;
    }
  });

  it('a click on the backdrop (the dialog element itself) closes a Modal and a Drawer', async () => {
    const user = userEvent.setup();
    for (const kind of ['modal', 'drawer'] as const) {
      const { unmount } = render(<Opener kind={kind} />);
      await user.click(screen.getByRole('button', { name: 'Open' }));
      await user.click(screen.getByRole('dialog'));
      expect(screen.queryByRole('dialog')).toBeNull();
      unmount();
    }
  });

  it('focuses the [data-autofocus] control of a Modal', async () => {
    const user = userEvent.setup();
    function M() {
      const [o, setO] = useState(false);
      return (
        <>
          <button onClick={() => setO(true)}>Open</button>
          {o && (
            <Modal title="Form" onClose={() => setO(false)}>
              <input aria-label="One" />
              <input aria-label="Two" data-autofocus />
            </Modal>
          )}
        </>
      );
    }
    render(<M />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(screen.getByLabelText('Two')).toHaveFocus();
  });
});

describe('nested dialogs', () => {
  it('Escape in a popover closes only the popover, not the drawer around it', async () => {
    const user = userEvent.setup();
    const onDrawer = vi.fn();
    function Both() {
      const [pop, setPop] = useState(false);
      return (
        <Drawer title="Outer" onClose={onDrawer}>
          <button onClick={() => setPop(true)}>Edit due</button>
          {pop && (
            <Modal title="Inner" onClose={() => setPop(false)}>
              <input aria-label="Date" />
            </Modal>
          )}
        </Drawer>
      );
    }
    render(<Both />);
    await user.click(screen.getByRole('button', { name: 'Edit due' }));
    screen
      .getByRole('dialog', { name: 'Inner' })
      .dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull());
    expect(onDrawer).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'Outer' })).toBeInTheDocument();
  });
});
