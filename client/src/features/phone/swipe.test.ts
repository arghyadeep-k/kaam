import { describe, expect, it } from 'vitest';
import {
  REVEAL_WIDTH,
  SWIPE_THRESHOLD,
  classifyMove,
  monthSwipe,
  rowOffset,
  rowSwipeOutcome,
  sheetDismisses,
} from './swipe';

describe('classifyMove', () => {
  it('waits inside the slop, then picks an axis; vertical wins near diagonals', () => {
    expect(classifyMove(3, 4)).toBe('none');
    expect(classifyMove(20, 2)).toBe('horizontal');
    expect(classifyMove(-20, 5)).toBe('horizontal');
    expect(classifyMove(4, 30)).toBe('vertical');
    expect(classifyMove(20, 20)).toBe('vertical');
  });
});

describe('rowSwipeOutcome', () => {
  it('toggles done on a right swipe past the threshold', () => {
    expect(rowSwipeOutcome(SWIPE_THRESHOLD, false)).toBe('toggle-done');
    expect(rowSwipeOutcome(SWIPE_THRESHOLD - 1, false)).toBe('none');
  });
  it('reveals Delete on a left swipe past the threshold', () => {
    expect(rowSwipeOutcome(-SWIPE_THRESHOLD, false)).toBe('reveal-delete');
    expect(rowSwipeOutcome(-SWIPE_THRESHOLD + 1, false)).toBe('none');
  });
  it('closes a revealed row when pulled back, and otherwise leaves it open', () => {
    expect(rowSwipeOutcome(SWIPE_THRESHOLD / 2, true)).toBe('close');
    expect(rowSwipeOutcome(10, true)).toBe('none');
    expect(rowSwipeOutcome(-100, true)).toBe('none');
  });
});

describe('rowOffset', () => {
  it('follows the finger from the open or closed position, within limits', () => {
    expect(rowOffset(-30, false)).toBe(-30);
    expect(rowOffset(30, true)).toBe(-REVEAL_WIDTH + 30);
    expect(rowOffset(-500, false)).toBeLessThan(-REVEAL_WIDTH);
    expect(rowOffset(-500, false)).toBeGreaterThan(-REVEAL_WIDTH * 1.5);
  });
});

describe('monthSwipe', () => {
  it('left is next month, right is previous, short or diagonal drags do nothing', () => {
    expect(monthSwipe(-80, 5)).toBe(1);
    expect(monthSwipe(80, -5)).toBe(-1);
    expect(monthSwipe(-30, 0)).toBe(0);
    expect(monthSwipe(-80, 70)).toBe(0);
  });
});

describe('sheetDismisses', () => {
  it('dismisses on a long drag or a quick flick down, never upward', () => {
    expect(sheetDismisses(120, 500)).toBe(true);
    expect(sheetDismisses(60, 500)).toBe(false);
    expect(sheetDismisses(60, 60)).toBe(true);
    expect(sheetDismisses(-200, 50)).toBe(false);
  });
});
