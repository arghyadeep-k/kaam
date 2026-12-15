import { describe, expect, it } from 'vitest';
import { retryCopy } from './errors';
import { authHref, safeNext } from './nav';

describe('safeNext', () => {
  it.each(['/tasks', '/tasks?view=today', '/calendar#x', '/settings'])('accepts %s', (p) => {
    expect(safeNext(p)).toBe(p);
  });

  it.each([
    null,
    '',
    'tasks',
    '//evil.example',
    '/\\evil.example',
    '/%09/evil.example',
    '/%0A/evil.example',
    '/%0D/evil.example',
    '/%2f/evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    '/%5Cevil.example',
    '/%',
    'https://evil.example',
    'javascript:alert(1)',
    '/login',
    '/signup?x=1',
  ])('refuses %j', (p) => {
    expect(safeNext(p)).toBeNull();
  });
});

describe('authHref', () => {
  it('keeps server and next', () => {
    expect(authHref('/login', { server: 'https://a.b', next: '/tasks' })).toBe(
      '/login?server=https%3A%2F%2Fa.b&next=%2Ftasks',
    );
    expect(authHref('/', {})).toBe('/');
  });
});

describe('retryCopy', () => {
  it.each([
    [1, 'Too many attempts. Try again in 1 second.'],
    [30, 'Too many attempts. Try again in 30 seconds.'],
    [90, 'Too many attempts. Try again in 90 seconds.'],
    [91, 'Too many attempts. Try again in 2 minutes.'],
    [900, 'Too many attempts. Try again in 15 minutes.'],
    [null, 'Too many attempts. Try again in a minute.'],
  ])('%s', (n, text) => {
    expect(retryCopy(n)).toBe(text);
  });
});
