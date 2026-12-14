import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  DEFAULT_FILTER,
  filterFromSearchParams,
  filterToSearchParams,
  type ID,
  type Tag,
  type TaskFilter,
} from '@kaam/shared';
import { useTags } from '../../data';
import { FILTER_KEYS, pickFilterSearch } from './filterParams';

/**
 * Writes `next` into a copy of `current`: the filter keys are replaced, every other key (month, day,
 * view, ...) is kept. `view` is left to the caller.
 */
export function buildFilterParams(
  current: URLSearchParams,
  next: TaskFilter,
  tagName: (id: ID) => string | undefined,
): URLSearchParams {
  const out = new URLSearchParams(current);
  for (const k of FILTER_KEYS) out.delete(k);
  const gen = filterToSearchParams(next, tagName);
  for (const k of FILTER_KEYS) {
    const v = gen.get(k);
    if (v) out.set(k, v);
  }
  return out;
}

export function isFilterActive(f: TaskFilter): boolean {
  return (
    f.tagIds.length > 0 || f.mode !== 'any' || f.listIds.length > 0 || f.due !== 'any' || f.showDone
  );
}

export interface UrlFilter {
  /** The filter in the URL. `view` is parsed too (Lists uses it); screens that ignore it override it. */
  filter: TaskFilter;
  /** True when any of tags/mode/lists/due/done is set. */
  active: boolean;
  /** "?tags=..." for just the filter keys, or "". */
  filterSearch: string;
  /** Merges `patch` into the filter and rewrites the URL (replace, so toggling chips adds no history). */
  setFilter: (patch: Partial<TaskFilter>) => void;
  reset: () => void;
  tags: Tag[];
}

/** Phone filter state, held in the URL (`tags`, `mode`, `lists`, `due`, `done`). */
export function useUrlFilter(): UrlFilter {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const tags = useTags();
  const filter = useMemo(
    () =>
      filterFromSearchParams(
        new URLSearchParams(search),
        (name) => tags.find((t) => t.name === name)?.id,
      ),
    [search, tags],
  );
  const latest = useRef({ filter, search, pathname, tags });
  useEffect(() => {
    latest.current = { filter, search, pathname, tags };
  });

  const write = useCallback(
    (next: TaskFilter) => {
      const { search: s, pathname: p, tags: ts } = latest.current;
      const params = buildFilterParams(
        new URLSearchParams(s),
        next,
        (id) => ts.find((t) => t.id === id)?.name,
      );
      const qs = params.toString();
      void navigate({ pathname: p, search: qs ? `?${qs}` : '' }, { replace: true });
    },
    [navigate],
  );
  const setFilter = useCallback(
    (patch: Partial<TaskFilter>) => write({ ...latest.current.filter, ...patch }),
    [write],
  );
  const reset = useCallback(
    () =>
      write({
        ...latest.current.filter,
        tagIds: DEFAULT_FILTER.tagIds,
        mode: DEFAULT_FILTER.mode,
        listIds: DEFAULT_FILTER.listIds,
        due: DEFAULT_FILTER.due,
        showDone: DEFAULT_FILTER.showDone,
      }),
    [write],
  );
  return {
    filter,
    active: isFilterActive(filter),
    filterSearch: pickFilterSearch(search),
    setFilter,
    reset,
    tags,
  };
}
