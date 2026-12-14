import { describe, expect, it } from 'vitest';
import { buildFeedUrl } from './FeedUrl';

describe('feed URL', () => {
  const s = { feedPath: '/feeds/tasks.ics', feedToken: 'tok123' };
  it('is origin + path + token', () => {
    expect(buildFeedUrl('https://kaam.lan', s, [], 'any')).toEqual({
      url: 'https://kaam.lan/feeds/tasks.ics?token=tok123',
      ready: true,
    });
  });
  it('adds the active tag filter', () => {
    expect(buildFeedUrl('https://kaam.lan', s, ['home', 'work'], 'all').url).toBe(
      'https://kaam.lan/feeds/tasks.ics?token=tok123&tags=home,work&mode=all',
    );
  });
  it('is not ready without a token or settings', () => {
    expect(
      buildFeedUrl('http://x', { feedPath: '/feeds/tasks.ics', feedToken: '' }, [], 'any'),
    ).toEqual({
      url: 'http://x/feeds/tasks.ics',
      ready: false,
    });
    expect(buildFeedUrl('http://x', null, ['a'], 'any').ready).toBe(false);
  });
});
