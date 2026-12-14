/** Pure gesture rules for the phone screens; the components only feed them pointer deltas. */

/** Pointer travel before a gesture is classified as horizontal or vertical. */
export const SLOP = 8;
/** Row swipe distance that commits an action. */
export const SWIPE_THRESHOLD = 72;
/** Width of the revealed Delete action. */
export const REVEAL_WIDTH = 88;

export type Axis = 'none' | 'horizontal' | 'vertical';

/** Which way a drag is going once it has moved past the slop. Vertical wins ties so scrolling stays easy. */
export function classifyMove(dx: number, dy: number, slop = SLOP): Axis {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < slop && ay < slop) return 'none';
  return ax > ay * 1.2 ? 'horizontal' : 'vertical';
}

export type RowSwipe = 'none' | 'reveal-delete' | 'close' | 'toggle-done';

/**
 * What releasing a row swipe does. `dx` is the travel since the gesture began. A closed row reveals
 * Delete past a left swipe of the threshold and toggles done past a right swipe of it; a revealed row
 * closes once pulled back more than half the threshold.
 */
export function rowSwipeOutcome(
  dx: number,
  revealed: boolean,
  threshold = SWIPE_THRESHOLD,
): RowSwipe {
  if (revealed) return dx >= threshold / 2 ? 'close' : 'none';
  if (dx <= -threshold) return 'reveal-delete';
  if (dx >= threshold) return 'toggle-done';
  return 'none';
}

/** The row's x offset while dragging: follows the finger, never far past the actions' width. */
export function rowOffset(dx: number, revealed: boolean): number {
  const base = revealed ? -REVEAL_WIDTH : 0;
  return Math.max(-REVEAL_WIDTH * 1.2, Math.min(REVEAL_WIDTH * 1.2, base + dx));
}

/** -1 previous, +1 next, 0 nothing: a mostly horizontal swipe of at least `threshold` px. */
export function monthSwipe(dx: number, dy: number, threshold = 56): -1 | 0 | 1 {
  if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}

/** Whether releasing a downward sheet drag dismisses it: far enough, or a quick flick. */
export function sheetDismisses(
  dy: number,
  elapsedMs: number,
  distance = 110,
  velocity = 0.6,
): boolean {
  if (dy <= 0) return false;
  if (dy >= distance) return true;
  return elapsedMs > 0 && dy / elapsedMs >= velocity && dy > 30;
}
