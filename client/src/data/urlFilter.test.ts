import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTER } from '@kaam/shared';
import { FILTER_KEYS, paramsWithFilter, pickFilterSearch, toggleId } from './urlFilter';

const tags = [{ id: 'T1', name: 'home' }];

describe('paramsWithFilter', () => {
  it('replaces the filter keys, keeps the others and omits the default view', () => {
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

  it('writes a non-default view and clears old filter keys', () => {
    const p = paramsWithFilter(
      new URLSearchParams('tags=a&due=today'),
      {
        ...DEFAULT_FILTER,
        view: 'today',
      },
      tags,
    );
    expect(p.get('view')).toBe('today');
    expect(p.has('tags')).toBe(false);
    expect(p.has('due')).toBe(false);
  });

  it('lists every filter key', () => {
    expect([...FILTER_KEYS]).toEqual(['view', 'tags', 'mode', 'lists', 'due', 'done', 'q']);
  });
});

describe('pickFilterSearch', () => {
  it('keeps only the carried filter keys', () => {
    expect(pickFilterSearch('?tags=a&mode=all&month=2026-12&day=2026-12-03&view=list:x&q=z')).toBe(
      '?tags=a&mode=all',
    );
    expect(pickFilterSearch('?lists=Work&due=week&done=1')).toBe('?lists=Work&due=week&done=1');
    expect(pickFilterSearch('')).toBe('');
    expect(pickFilterSearch('?month=2026-12')).toBe('');
  });
});

describe('toggleId', () => {
  it('adds and removes', () => {
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b']);
  });
});
