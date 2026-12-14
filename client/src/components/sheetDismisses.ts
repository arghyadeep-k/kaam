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
