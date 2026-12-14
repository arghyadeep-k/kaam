import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DesktopShell } from './DesktopShell';

function mockWidth(px: number) {
  window.matchMedia = ((q: string) => {
    const max = /max-width:\s*(\d+)px/.exec(q);
    return {
      matches: max ? px <= Number(max[1]) : false,
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  }) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  // @ts-expect-error jsdom has no matchMedia
  delete window.matchMedia;
});

const shell = (onClose = () => {}) => (
  <DesktopShell
    sidebar={<p>nav</p>}
    aside={<p>details body</p>}
    asideLabel="Task details"
    asideDrawerBelow={1128}
    onAsideClose={onClose}
  >
    <p>main</p>
  </DesktopShell>
);

describe('DesktopShell details panel', () => {
  it('is an inline complementary column from 1128px up', () => {
    mockWidth(1200);
    render(shell());
    expect(screen.getByRole('complementary', { name: 'Task details' })).toHaveTextContent(
      'details body',
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is a dialog drawer below 1128px', () => {
    mockWidth(1024);
    render(shell());
    expect(screen.getByRole('dialog', { name: 'Task details' })).toHaveTextContent('details body');
    expect(screen.queryByRole('complementary', { name: 'Task details' })).toBeNull();
  });

  it('1127px is a drawer, 1128px is not', () => {
    mockWidth(1127);
    const a = render(shell());
    expect(screen.queryByRole('dialog')).not.toBeNull();
    a.unmount();
    mockWidth(1128);
    render(shell());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the drawer closes on Escape (the cancel event)', () => {
    mockWidth(900);
    const onClose = vi.fn();
    render(shell(onClose));
    screen
      .getByRole('dialog', { name: 'Task details' })
      .dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays inline when the panel has no drawer setting (calendar)', () => {
    mockWidth(800);
    render(
      <DesktopShell sidebar={<p>nav</p>} aside={<p>unscheduled</p>} asideLabel="Unscheduled tasks">
        <p>main</p>
      </DesktopShell>,
    );
    expect(screen.getByRole('complementary', { name: 'Unscheduled tasks' })).toBeInTheDocument();
  });
});
