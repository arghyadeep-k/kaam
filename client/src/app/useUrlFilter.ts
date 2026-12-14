import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router';
import {
  DEFAULT_FILTER,
  filterFromSearchParams,
  type ID,
  type TaskFilter,
  type ViewKey,
} from '@kaam/shared';
import { paramsWithFilter, pickFilterSearch, toggleId } from '../data/urlFilter';
import { useTags } from '../data';

/** True when the filter narrows the tasks beyond the view: tags, match mode, lists, due range, done. */
export function isFilterActive(f: TaskFilter): boolean {
  return (
    f.tagIds.length > 0 || f.mode !== 'any' || f.listIds.length > 0 || f.due !== 'any' || f.showDone
  );
}

export interface UrlFilter {
  /** The filter in the URL. The same object while its content is unchanged. */
  filter: TaskFilter;
  /** The selected task id (`sel`), or null. */
  sel: ID | null;
  /** True when any of tags/mode/lists/due/done is set (the view and the search do not count). */
  active: boolean;
  /** "?tags=..." for just the carried filter keys of the current URL, or "". */
  filterSearch: string;
  /** Replaces part of the filter. Chip toggles replace; `{ push: true }` adds a history entry and clears `sel`. */
  update: (patch: Partial<TaskFilter>, opts?: { push?: boolean }) => void;
  setView: (view: ViewKey) => void;
  toggleTag: (tagId: ID) => void;
  setMode: (mode: 'any' | 'all') => void;
  clearTags: () => void;
  setSearch: (q: string) => void;
  setSel: (id: ID | null) => void;
  /** Puts tags, mode, lists, due and done back to their defaults. */
  reset: () => void;
  /**
   * The filter (with `patch` applied) as URL params for a link to another page. Built from this
   * render's filter and tags, so a link never lags a click.
   */
  paramsFor: (patch?: Partial<TaskFilter>) => URLSearchParams;
}

/** The task filter and selection live in the URL; this reads and writes them. */
export function useUrlFilter(): UrlFilter {
  const [params, setParams] = useSearchParams();
  const tags = useTags();

  const parsed = useMemo(
    () => filterFromSearchParams(params, (name) => tags.find((t) => t.name === name)?.id),
    [params, tags],
  );
  // Keep the same object while its content is unchanged.
  const key = JSON.stringify(parsed);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const filter = useMemo(() => parsed, [key]);
  const sel = params.get('sel') || null;
  const filterSearch = pickFilterSearch(`?${params.toString()}`);

  // Event handlers read the newest values from here; nothing rendered does.
  const latest = useRef({ params, filter, tags });
  useLayoutEffect(() => {
    latest.current = { params, filter, tags };
  });

  const write = useCallback(
    (patch: Partial<TaskFilter>, push: boolean, dropSel: boolean) => {
      const { params: p, filter: f, tags: t } = latest.current;
      const next = paramsWithFilter(p, { ...f, ...patch }, t);
      if (dropSel) next.delete('sel');
      setParams(next, { replace: !push });
    },
    [setParams],
  );

  const update = useCallback(
    (patch: Partial<TaskFilter>, opts?: { push?: boolean }) =>
      write(patch, !!opts?.push, !!opts?.push),
    [write],
  );
  const setView = useCallback((view: ViewKey) => write({ view }, true, true), [write]);
  const toggleTag = useCallback(
    (tagId: ID) => write({ tagIds: toggleId(latest.current.filter.tagIds, tagId) }, false, false),
    [write],
  );
  const setMode = useCallback((mode: 'any' | 'all') => write({ mode }, false, false), [write]);
  const clearTags = useCallback(() => write({ tagIds: [] }, false, false), [write]);
  const setSearch = useCallback((search: string) => write({ search }, false, false), [write]);
  const reset = useCallback(
    () =>
      write(
        {
          tagIds: DEFAULT_FILTER.tagIds,
          mode: DEFAULT_FILTER.mode,
          listIds: DEFAULT_FILTER.listIds,
          due: DEFAULT_FILTER.due,
          showDone: DEFAULT_FILTER.showDone,
        },
        false,
        false,
      ),
    [write],
  );
  const setSel = useCallback(
    (id: ID | null) => {
      const next = new URLSearchParams(latest.current.params);
      if (id) next.set('sel', id);
      else next.delete('sel');
      setParams(next, { replace: true });
    },
    [setParams],
  );
  const paramsFor = useCallback(
    (patch?: Partial<TaskFilter>) =>
      paramsWithFilter(new URLSearchParams(), { ...filter, ...patch }, tags),
    [filter, tags],
  );

  return {
    filter,
    sel,
    active: isFilterActive(filter),
    filterSearch,
    update,
    setView,
    toggleTag,
    setMode,
    clearTags,
    setSearch,
    setSel,
    reset,
    paramsFor,
  };
}
