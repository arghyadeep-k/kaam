import { useEffect } from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTER } from '@kaam/shared';
import { createTag } from '../../data';
import { pickFilterSearch } from './filterParams';
import { buildFilterParams, isFilterActive, useUrlFilter } from './useUrlFilter';
import { renderPhone } from './testUtils';

const holder: { current: ReturnType<typeof useUrlFilter> | null } = { current: null };
const api = () => holder.current as ReturnType<typeof useUrlFilter>;
function Probe() {
  const u = useUrlFilter();
  useEffect(() => {
    holder.current = u;
  });
  return <output data-testid="filter">{JSON.stringify(u.filter)}</output>;
}

const search = () => new URLSearchParams(screen.getByTestId('location').textContent?.split('?')[1]);

describe('useUrlFilter', () => {
  it('reads tags (by name), mode, lists, due and done from the URL', async () => {
    let work = '';
    await renderPhone(
      <Probe />,
      '/today?tags=work,nope&mode=all&lists=L1&due=week&done=1',
      async () => {
        work = await createTag('work');
      },
    );
    await waitFor(() => expect(api().filter.tagIds).toEqual([work]));
    expect(api().filter).toMatchObject({
      mode: 'all',
      listIds: ['L1'],
      due: 'week',
      showDone: true,
    });
    expect(api().active).toBe(true);
    expect(api().filterSearch).toBe('?tags=work%2Cnope&mode=all&lists=L1&due=week&done=1');
  });

  it('is the default filter on a bare URL', async () => {
    await renderPhone(<Probe />, '/today');
    expect(api().filter).toEqual(DEFAULT_FILTER);
    expect(api().active).toBe(false);
    expect(api().filterSearch).toBe('');
  });

  it('writes changes back to the URL, keeping unrelated params, and resets', async () => {
    let work = '';
    await renderPhone(<Probe />, '/calendar?month=2026-12&day=2026-12-14', async () => {
      work = await createTag('work');
    });
    await waitFor(() => expect(api().tags).toHaveLength(1));
    act(() => api().setFilter({ tagIds: [work], mode: 'all', due: 'today' }));
    await waitFor(() => expect(search().get('tags')).toBe('work'));
    expect(search().get('mode')).toBe('all');
    expect(search().get('due')).toBe('today');
    expect(search().get('month')).toBe('2026-12');
    expect(search().get('day')).toBe('2026-12-14');
    expect(screen.getByTestId('location').textContent).toMatch(/^\/calendar\?/);

    act(() => api().reset());
    await waitFor(() => expect(search().get('tags')).toBeNull());
    expect(search().get('mode')).toBeNull();
    expect(search().get('due')).toBeNull();
    expect(search().get('month')).toBe('2026-12');
  });
});

describe('filter param helpers', () => {
  it('pickFilterSearch keeps only the filter keys', () => {
    expect(pickFilterSearch('?month=2026-12&tags=a&done=1&view=list:x')).toBe('?tags=a&done=1');
    expect(pickFilterSearch('')).toBe('');
  });
  it('buildFilterParams replaces the filter keys and leaves the rest', () => {
    const out = buildFilterParams(
      new URLSearchParams('tags=old&view=smart:1&month=2026-12'),
      { ...DEFAULT_FILTER, tagIds: ['t1'], mode: 'all' },
      (id) => (id === 't1' ? 'new' : undefined),
    );
    expect(out.get('tags')).toBe('new');
    expect(out.get('mode')).toBe('all');
    expect(out.get('view')).toBe('smart:1');
    expect(out.get('month')).toBe('2026-12');
  });
  it('isFilterActive ignores view and search', () => {
    expect(isFilterActive({ ...DEFAULT_FILTER, view: 'today', search: 'x' })).toBe(false);
    expect(isFilterActive({ ...DEFAULT_FILTER, showDone: true })).toBe(true);
  });
});
