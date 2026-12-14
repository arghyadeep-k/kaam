import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router';
import {
  filterFromSearchParams,
  filterToSearchParams,
  type ID,
  type Tag,
  type TaskFilter,
  type ViewKey,
} from '@kaam/shared';
import { useTags } from '../../data';

/** The URL keys that make up a filter; everything else (`sel`, `month`, …) is left alone. */
export const FILTER_KEYS = ['view', 'tags', 'mode', 'lists', 'due', 'done', 'q'] as const;

/** Returns `params` with the filter keys replaced by `filter`'s (the default view is left out). */
export function paramsWithFilter(
  params: URLSearchParams,
  filter: TaskFilter,
  tags: Tag[],
): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const k of FILTER_KEYS) next.delete(k);
  const fp = new URLSearchParams(
    filterToSearchParams(filter, (id) => tags.find((t) => t.id === id)?.name).toString(),
  );
  fp.forEach((v, k) => {
    if (k === 'view' && v === 'all') return;
    next.set(k, v);
  });
  return next;
}

export function toggleId(ids: ID[], id: ID): ID[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

export interface UrlFilter {
  filter: TaskFilter;
  /** The selected task id (`sel`), or null. */
  sel: ID | null;
  params: URLSearchParams;
  /** Replaces part of the filter. Chip toggles use replace; view changes pass `{ push: true }`. */
  update: (patch: Partial<TaskFilter>, opts?: { push?: boolean }) => void;
  setView: (view: ViewKey) => void;
  toggleTag: (tagId: ID) => void;
  setMode: (mode: 'any' | 'all') => void;
  clearTags: () => void;
  setSearch: (q: string) => void;
  setSel: (id: ID | null) => void;
  /** URL search string for the same filter on another page. */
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
  const setSel = useCallback(
    (id: ID | null) => {
      const next = new URLSearchParams(latest.current.params);
      if (id) next.set('sel', id);
      else next.delete('sel');
      setParams(next, { replace: true });
    },
    [setParams],
  );
  const paramsFor = useCallback((patch?: Partial<TaskFilter>) => {
    const { filter: f, tags: t } = latest.current;
    return paramsWithFilter(new URLSearchParams(), { ...f, ...patch }, t);
  }, []);

  return {
    filter,
    sel,
    params,
    update,
    setView,
    toggleTag,
    setMode,
    clearTags,
    setSearch,
    setSel,
    paramsFor,
  };
}
