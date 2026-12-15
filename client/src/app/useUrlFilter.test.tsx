import { useEffect } from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_FILTER } from '@kaam/shared';
import { createTag, createTask } from '../data';
import { TasksPage } from '../features/desktop/TasksPage';
import { renderDesktop } from '../features/desktop/testUtils';
import { isFilterActive, useUrlFilter } from './useUrlFilter';

vi.mock('../data/account', async () =>
  (await import('../test-stubs/fakeAccount')).fakeAccountModule(),
);

const holder: { current: ReturnType<typeof useUrlFilter> | null } = { current: null };
const api = () => holder.current as ReturnType<typeof useUrlFilter>;
function Probe() {
  const u = useUrlFilter();
  useEffect(() => {
    holder.current = u;
  });
  return (
    <div>
      <output data-testid="tags">{u.filter.tagIds.join(',')}</output>
      <output data-testid="sel">{u.sel ?? ''}</output>
    </div>
  );
}

describe('useUrlFilter', () => {
  it('reads the filter from the URL, replaces for chip toggles and pushes for views', async () => {
    const { router } = await renderDesktop(<Probe />, '/tasks?tags=home', false);
    let id = '';
    await act(async () => {
      id = await createTag('home');
    });
    await waitFor(() => expect(screen.getByTestId('tags')).toHaveTextContent(id));
    expect(api().active).toBe(true);

    act(() => api().setMode('all'));
    expect(router.state.location.search).toContain('mode=all');
    expect(router.state.location.search).toContain('tags=home');
    expect(router.state.historyAction).toBe('REPLACE');

    act(() => api().setSel('abc'));
    expect(screen.getByTestId('sel')).toHaveTextContent('abc');
    expect(router.state.historyAction).toBe('REPLACE');

    act(() => api().setView('today'));
    expect(router.state.historyAction).toBe('PUSH');
    expect(router.state.location.search).toContain('view=today');
    // changing the view closes the details panel
    expect(router.state.location.search).not.toContain('sel=');

    act(() => api().clearTags());
    expect(router.state.location.search).not.toContain('tags=');
    act(() => api().setSearch('milk'));
    expect(router.state.location.search).toContain('q=milk');
  });

  it('toggleTag adds and removes, and reset clears tags, mode, lists, due and done only', async () => {
    const { router } = await renderDesktop(
      <Probe />,
      '/tasks?view=today&mode=all&due=week&done=1&q=x&sel=Z',
      false,
    );
    let a = '';
    await act(async () => {
      a = await createTag('a');
    });
    await waitFor(() => expect(api().filter.mode).toBe('all'));
    act(() => api().toggleTag(a));
    await waitFor(() => expect(router.state.location.search).toContain('tags=a'));
    act(() => api().toggleTag(a));
    await waitFor(() => expect(router.state.location.search).not.toContain('tags='));
    act(() => api().reset());
    await waitFor(() => expect(router.state.location.search).not.toContain('mode='));
    const q = new URLSearchParams(router.state.location.search);
    expect(q.get('view')).toBe('today');
    expect(q.get('q')).toBe('x');
    expect(q.get('sel')).toBe('Z');
    expect(q.has('due')).toBe(false);
    expect(q.has('done')).toBe(false);
  });

  it('update with a patch merges, and push adds a history entry and clears sel', async () => {
    const { router } = await renderDesktop(<Probe />, '/tasks?sel=Z', false);
    act(() => api().update({ showDone: true }));
    expect(router.state.location.search).toContain('done=1');
    expect(router.state.location.search).toContain('sel=Z');
    expect(router.state.historyAction).toBe('REPLACE');
    act(() => api().update({ due: 'week' }, { push: true }));
    expect(router.state.historyAction).toBe('PUSH');
    expect(router.state.location.search).not.toContain('sel=');
  });

  it('paramsFor is built from this render: the parts the URL no longer has are gone at once', async () => {
    const { router } = await renderDesktop(<Probe />, '/tasks', false);
    let a = '';
    let b = '';
    await act(async () => {
      a = await createTag('alpha');
      b = await createTag('beta');
    });
    act(() => api().toggleTag(a));
    await waitFor(() => expect(api().paramsFor().get('tags')).toBe('alpha'));
    act(() => api().toggleTag(b));
    await waitFor(() => expect(api().paramsFor().get('tags')).toBe('alpha,beta'));
    act(() => api().clearTags());
    await waitFor(() => expect(router.state.location.search).not.toContain('tags'));
    // no stale value lingers after the render that follows the change
    expect(api().paramsFor({ view: 'today' }).has('tags')).toBe(false);
    expect(api().paramsFor({ view: 'today' }).get('view')).toBe('today');
    expect(api().paramsFor().has('sel')).toBe(false);
  });

  it('filterSearch carries only the phone-relevant keys', async () => {
    await renderDesktop(<Probe />, '/lists?tags=x&month=2026-12&mode=all&view=list:1', false);
    expect(api().filterSearch).toBe('?tags=x&mode=all');
  });

  it('isFilterActive ignores view and search', () => {
    expect(isFilterActive({ ...DEFAULT_FILTER, view: 'today', search: 'x' })).toBe(false);
    expect(isFilterActive({ ...DEFAULT_FILTER, showDone: true })).toBe(true);
    expect(isFilterActive({ ...DEFAULT_FILTER, mode: 'all' })).toBe(true);
  });
});

describe('sidebar links follow the filter (M1)', () => {
  it('after selecting two tags and pressing Clear, the sidebar Today link has no tags', async () => {
    const user = userEvent.setup();
    await renderDesktop(<TasksPage />, '/tasks', false);
    await act(async () => {
      await createTask({ title: 'One', tagNames: ['homelab', 'urgent'] });
    });
    const views = await screen.findByRole('navigation', { name: 'Views' });
    const today = within(views).getByRole('link', { name: /^Today/ });
    const main = screen.getByRole('main');
    expect(today.getAttribute('href')).not.toContain('tags');

    await user.click(within(main).getByRole('button', { name: /^#homelab$/ }));
    await user.click(within(main).getByRole('button', { name: /^#urgent$/ }));
    await waitFor(() => expect(today.getAttribute('href')).toContain('tags=homelab%2Curgent'));

    await user.click(within(main).getByRole('button', { name: 'Clear' }));
    // the very next render has no tags in any sidebar link
    await waitFor(() => expect(today.getAttribute('href')).not.toContain('tags'));
    for (const l of within(views).getAllByRole('link')) {
      expect(l.getAttribute('href') ?? '').not.toContain('tags');
    }
  });
});

describe('tag order on the tasks page', () => {
  it("chips and sidebar entries follow the tags' set order, not the alphabet", async () => {
    await renderDesktop(<TasksPage />, '/tasks', false);
    await act(async () => {
      await createTag('zulu');
      await createTag('alpha');
      await createTag('mike');
    });
    const main = screen.getByRole('main');
    const chips = within(main)
      .getAllByRole('button', { name: /^#/ })
      .map((b) => b.textContent);
    expect(chips).toEqual(['#zulu', '#alpha', '#mike']);
    const nav = screen.getByRole('complementary', { name: 'Navigation' });
    const entries = within(nav)
      .getAllByRole('button', { name: /^#/ })
      .map((b) => (b.textContent ?? '').replace(/\d+$/, ''));
    expect(entries).toEqual(['#zulu', '#alpha', '#mike']);
  });
});
