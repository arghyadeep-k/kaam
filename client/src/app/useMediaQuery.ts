import { useSyncExternalStore } from 'react';

export const PHONE_QUERY = '(max-width: 720px)';

function getMql(query: string): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(query)
    : null;
}

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (notify) => {
      const mql = getMql(query);
      mql?.addEventListener('change', notify);
      return () => mql?.removeEventListener('change', notify);
    },
    () => getMql(query)?.matches ?? false,
    () => false,
  );
}

/** True when the phone layout should render (viewport at most 720px wide). */
export function useIsPhone(): boolean {
  return useMediaQuery(PHONE_QUERY);
}
