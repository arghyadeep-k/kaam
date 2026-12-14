import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createTag } from '../../data';
import { paramsWithFilter, toggleId, useUrlFilter } from './useUrlFilter';
import { renderDesktop } from './testUtils';
import { DEFAULT_FILTER } from '@kaam/shared';

function Probe() {
  const f = useUrlFilter();
  return (
    <div>
      <output data-testid="tags">{f.filter.tagIds.join(',')}</output>
      <output data-testid="mode">{f.filter.mode}</output>
      <output data-testid="sel">{f.sel ?? ''}</output>
      <button onClick={() => f.setMode('all')}>all</button>
      <button onClick={() => f.setView('today')}>today</button>
      <button onClick={() => f.setSel('abc')}>select</button>
      <button onClick={f.clearTags}>clear</button>
      <button onClick={() => f.setSearch('milk')}>search</button>
    </div>
  );
}

describe('paramsWithFilter', () => {
  it('replaces the filter keys, keeps the others and omits the default view', () => {
    const tags = [{ id: 'T1', name: 'home', color: '#fff', updatedAt: '', deleted: false }];
    const p = paramsWithFilter(
      new URLSearchParams('view=today&tags=old&sel=XYZ&month=2026-12'),
      { ...DEFAULT_FILTER, tagIds: ['T1'], mode: 'all', showDone: true, search: 'a b' },
      tags,
    );
    expect(p.get('view')).toBeNull();
    expect(p.get('tags')).toBe('home');
    expect(p.get('mode')).toBe('all');
    expect(p.get('done')).toBe('1');
    expect(p.get('q')).toBe('a b');
    expect(p.get('sel')).toBe('XYZ');
    expect(p.get('month')).toBe('2026-12');
  });

  it('toggleId adds and removes', () => {
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b']);
  });
});

describe('useUrlFilter', () => {
  it('reads the filter from the URL, replaces for chip toggles and pushes for views', async () => {
    const user = userEvent.setup();
    const { router, store } = await renderDesktop(<Probe />, '/tasks?tags=home');
    let id = '';
    await act(async () => {
      id = await createTag('home');
    });
    expect(store.getDataset().tags).toHaveLength(1);
    expect(screen.getByTestId('tags')).toHaveTextContent(id);

    await user.click(screen.getByText('all'));
    expect(router.state.location.search).toContain('mode=all');
    expect(router.state.historyAction).toBe('REPLACE');
    expect(router.state.location.search).toContain('tags=home');

    await user.click(screen.getByText('select'));
    expect(screen.getByTestId('sel')).toHaveTextContent('abc');
    expect(router.state.historyAction).toBe('REPLACE');

    await user.click(screen.getByText('today'));
    expect(router.state.historyAction).toBe('PUSH');
    expect(router.state.location.search).toContain('view=today');
    // changing the view closes the details panel
    expect(router.state.location.search).not.toContain('sel=');

    await user.click(screen.getByText('clear'));
    expect(router.state.location.search).not.toContain('tags=');
    await user.click(screen.getByText('search'));
    expect(router.state.location.search).toContain('q=milk');
  });
});
