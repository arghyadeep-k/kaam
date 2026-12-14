import { describe, expect, it } from 'vitest';
import { CARRIED_VIEW, layoutRedirect, type Layout } from './layoutRedirect';

describe('layoutRedirect', () => {
  it('maps tasks views to phone screens', () => {
    expect(layoutRedirect('phone', '/tasks', '?view=today&tags=a,b&mode=all&sel=x')).toBe(
      '/today?tags=a%2Cb&mode=all&sel=x&dview=today',
    );
    expect(layoutRedirect('phone', '/tasks', '?view=list:abc&tags=a')).toBe(
      '/lists?view=list%3Aabc&tags=a',
    );
    expect(layoutRedirect('phone', '/tasks', '?view=smart:abc')).toBe('/lists?view=smart%3Aabc');
    expect(layoutRedirect('phone', '/tasks', '?view=upcoming&mode=any')).toBe(
      '/today?mode=any&dview=upcoming',
    );
    expect(layoutRedirect('phone', '/tasks', '')).toBe('/today?dview=all');
  });

  it('maps phone screens to desktop tasks', () => {
    expect(layoutRedirect('desktop', '/today', '?tags=a&mode=all&sel=x')).toBe(
      '/tasks?view=today&tags=a&mode=all&sel=x',
    );
    expect(layoutRedirect('desktop', '/today', '')).toBe('/tasks?view=today');
    for (const p of ['/lists', '/tags', '/filter']) {
      expect(layoutRedirect('desktop', p, '?tags=a')).toBe('/tasks?tags=a');
    }
    expect(layoutRedirect('desktop', '/lists', '?view=list:abc&sel=x')).toBe(
      '/tasks?view=list%3Aabc&sel=x',
    );
  });

  it('keeps the view and the selection on a desktop to phone to desktop round trip', () => {
    const trip = (start: string) => {
      const [p = '', q = ''] = start.split('?');
      const onPhone = layoutRedirect('phone', p, q ? `?${q}` : '') as string;
      const [pp = '', pq = ''] = onPhone.split('?');
      // The phone screens do not redirect themselves.
      expect(layoutRedirect('phone', pp, pq ? `?${pq}` : '')).toBeNull();
      return layoutRedirect('desktop', pp, pq ? `?${pq}` : '') as string;
    };
    const parse = (u: string) => new URLSearchParams(u.split('?')[1] ?? '');
    for (const url of [
      '/tasks?view=all&sel=X1',
      '/tasks?view=upcoming&sel=X1&tags=a',
      '/tasks?view=today&sel=X1',
      '/tasks?view=list:abc&sel=X1',
      '/tasks?view=smart:abc&tags=a&mode=all',
      '/tasks?sel=X1',
    ]) {
      const back = parse(trip(url));
      const orig = parse(url);
      expect(back.get('view') ?? 'all').toBe(orig.get('view') ?? 'all');
      expect(back.get('sel')).toBe(orig.get('sel'));
      expect(back.get('tags')).toBe(orig.get('tags'));
      expect(back.get('mode')).toBe(orig.get('mode'));
      expect(back.has(CARRIED_VIEW)).toBe(false);
    }
  });

  it('handles root and shared routes', () => {
    expect(layoutRedirect('desktop', '/', '')).toBe('/tasks');
    expect(layoutRedirect('phone', '/', '')).toBe('/today');
    expect(layoutRedirect('desktop', '/calendar', '?month=2026-12')).toBeNull();
    expect(layoutRedirect('phone', '/calendar', '')).toBeNull();
  });

  it('never loops across repeated resizes', () => {
    const paths = ['/', '/tasks', '/today', '/lists', '/tags', '/filter', '/calendar'];
    for (const start of paths) {
      let url = `${start}?view=list:1&tags=a&mode=all`;
      for (const layout of ['phone', 'desktop', 'phone', 'desktop'] as Layout[]) {
        for (let i = 0; i < 3; i++) {
          const [p = '', q = ''] = url.split('?');
          const next = layoutRedirect(layout, p, q ? `?${q}` : '');
          if (next === null) break;
          url = next;
        }
        const [p = '', q = ''] = url.split('?');
        expect(layoutRedirect(layout, p, q ? `?${q}` : '')).toBeNull();
      }
    }
  });
});
