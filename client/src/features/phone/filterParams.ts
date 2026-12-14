/** The URL keys that make up the phone filter. Everything else in the query string is screen-local. */
export const FILTER_KEYS = ['tags', 'mode', 'lists', 'due', 'done'] as const;

/** "?tags=a&mode=all" from the filter keys of `search`, or "" when none are set. Used to carry the filter across tabs. */
export function pickFilterSearch(search: string): string {
  const from = new URLSearchParams(search);
  const out = new URLSearchParams();
  for (const k of FILTER_KEYS) {
    const v = from.get(k);
    if (v) out.set(k, v);
  }
  const s = out.toString();
  return s ? `?${s}` : '';
}
