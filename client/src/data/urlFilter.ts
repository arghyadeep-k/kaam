import { filterToSearchParams, type ID, type Tag, type TaskFilter } from '@kaam/shared';

/** The URL keys that make up a filter; everything else (`sel`, `month`, `day`, ...) is left alone. */
export const FILTER_KEYS = ['view', 'tags', 'mode', 'lists', 'due', 'done', 'q'] as const;

/** The filter keys that follow you between phone tabs. `view` and `q` belong to one screen. */
const CARRIED_KEYS = ['tags', 'mode', 'lists', 'due', 'done'] as const;

/** Returns `params` with the filter keys replaced by `filter`'s (the default view is left out). */
export function paramsWithFilter(
  params: URLSearchParams,
  filter: TaskFilter,
  tags: Pick<Tag, 'id' | 'name'>[],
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

/** "?tags=a&mode=all" from the carried filter keys of `search`, or "" when none are set. */
export function pickFilterSearch(search: string): string {
  const from = new URLSearchParams(search);
  const out = new URLSearchParams();
  for (const k of CARRIED_KEYS) {
    const v = from.get(k);
    if (v) out.set(k, v);
  }
  const s = out.toString();
  return s ? `?${s}` : '';
}

export function toggleId(ids: ID[], id: ID): ID[] {
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}
