import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { Checkbox, NavItem, Segmented, Switch, SyncDot, TabBar, TagChip } from '.';

describe('components', () => {
  it('Checkbox toggles via onCheckedChange', async () => {
    const onChange = vi.fn();
    render(<Checkbox aria-label="Mark done" checked={false} onCheckedChange={onChange} />);
    const box = screen.getByRole('checkbox', { name: 'Mark done' });
    expect(box).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(box);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('TagChip exposes aria-pressed', () => {
    render(<TagChip pressed>#home</TagChip>);
    expect(screen.getByRole('button', { name: '#home' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('Segmented renders buttons and links', async () => {
    const onChange = vi.fn();
    render(
      <MemoryRouter>
        <Segmented
          aria-label="Match"
          items={[
            { value: 'any', label: 'Any' },
            { value: 'all', label: 'All' },
          ]}
          value="any"
          onChange={onChange}
        />
        <Segmented
          aria-label="Layout"
          items={[
            { value: 'list', label: 'List', href: '/tasks' },
            { value: 'cal', label: 'Calendar', href: '/calendar' },
          ]}
          value="list"
        />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(onChange).toHaveBeenCalledWith('all');
    expect(screen.getByRole('link', { name: 'List' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Calendar' })).toHaveAttribute('href', '/calendar');
  });

  it('Switch has role switch', async () => {
    const onChange = vi.fn();
    render(<Switch aria-label="Show completed" checked onCheckedChange={onChange} />);
    const sw = screen.getByRole('switch', { name: 'Show completed' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('NavItem renders a link with aria-current when active', () => {
    render(
      <MemoryRouter>
        <NavItem to="/calendar" active count={3}>
          Calendar
        </NavItem>
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /Calendar/ })).toHaveAttribute('aria-current', 'page');
  });

  it('TabBar marks the active tab', () => {
    render(
      <MemoryRouter initialEntries={['/today']}>
        <TabBar />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: 'Today' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Tags' })).not.toHaveAttribute('aria-current');
  });

  it('SyncDot is hidden unless labelled', () => {
    const { container } = render(<SyncDot status="synced" />);
    expect(container.firstChild).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('TabBar filter links', () => {
  it('Today, Lists and Calendar keep the tag/list/due filter; Tags does not', () => {
    render(
      <MemoryRouter initialEntries={['/today?tags=home&mode=all&month=2026-12']}>
        <TabBar />
      </MemoryRouter>,
    );
    const href = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
    expect(href('Today')).toBe('/today?tags=home&mode=all');
    expect(href('Lists')).toBe('/lists?tags=home&mode=all');
    expect(href('Calendar')).toBe('/calendar?tags=home&mode=all');
    expect(href('Tags')).toBe('/tags');
  });
});
