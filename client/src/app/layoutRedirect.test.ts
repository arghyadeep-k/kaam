import { describe, expect, it } from 'vitest';
import { layoutRedirect, type Layout } from './layoutRedirect';

describe('layoutRedirect', () => {
  it('maps tasks views to phone screens', () => {
    expect(layoutRedirect('phone', '/tasks', '?view=today&tags=a,b&mode=all&sel=x')).toBe(
      '/today?tags=a%2Cb&mode=all',
    );
    expect(layoutRedirect('phone', '/tasks', '?view=list:abc&tags=a')).toBe('/lists?tags=a');
    expect(layoutRedirect('phone', '/tasks', '?view=smart:abc')).toBe('/lists');
    expect(layoutRedirect('phone', '/tasks', '?view=upcoming&mode=any')).toBe('/today?mode=any');
    expect(layoutRedirect('phone', '/tasks', '')).toBe('/today');
  });

  it('maps phone screens to desktop tasks', () => {
    expect(layoutRedirect('desktop', '/today', '?tags=a&mode=all&sel=x')).toBe(
      '/tasks?view=today&tags=a&mode=all&sel=x',
    );
    expect(layoutRedirect('desktop', '/today', '')).toBe('/tasks?view=today');
    for (const p of ['/lists', '/tags', '/filter']) {
      expect(layoutRedirect('desktop', p, '?tags=a')).toBe('/tasks?tags=a');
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
