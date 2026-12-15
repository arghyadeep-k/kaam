import { useLayoutEffect, type RefObject } from 'react';

/** Matches LEAVE_MS in data/linger.ts. */
const DURATION_MS = 200;

/**
 * Fades and collapses `ref`'s element from its real height while `leaving` is true. Measuring the
 * height at that moment keeps multi-line rows smooth. Where the browser has no Web Animations API
 * (jsdom), the element simply stays until the row is removed.
 */
export function useLeaveAnimation(ref: RefObject<HTMLElement | null>, leaving: boolean): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!leaving || !el || typeof el.animate !== 'function') return;
    const h = el.getBoundingClientRect().height;
    const a = el.animate(
      [
        { opacity: 1, maxHeight: `${h}px` },
        {
          opacity: 0,
          maxHeight: '0px',
          minHeight: '0px',
          marginTop: '0px',
          marginBottom: '0px',
          paddingTop: '0px',
          paddingBottom: '0px',
          borderTopWidth: '0px',
          borderBottomWidth: '0px',
        },
      ],
      { duration: DURATION_MS, easing: 'ease-in', fill: 'forwards' },
    );
    return () => a.cancel();
  }, [ref, leaving]);
}
