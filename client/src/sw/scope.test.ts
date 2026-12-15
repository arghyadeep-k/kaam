import { describe, expect, it } from 'vitest';
import { isShellRequest } from './scope';

const own = 'https://kaam.example';
const shell = (mode: RequestMode, url: string) => isShellRequest(mode, new URL(url), own);

describe('service worker scope', () => {
  it('serves the cached shell for same-origin navigations only', () => {
    expect(shell('navigate', `${own}/tasks`)).toBe(true);
    expect(shell('navigate', `${own}/`)).toBe(true);
  });

  it('never intercepts cross-origin requests (other Kaam servers)', () => {
    expect(shell('navigate', 'https://other.example/tasks')).toBe(false);
    expect(shell('cors', 'https://other.example/api/sync?cursor=0')).toBe(false);
    expect(shell('navigate', 'https://other.example/api/auth/server-info')).toBe(false);
  });

  it('never serves /api or /feeds from the shell, and ignores non-navigations', () => {
    expect(shell('navigate', `${own}/api/sync`)).toBe(false);
    expect(shell('navigate', `${own}/api`)).toBe(false);
    expect(shell('navigate', `${own}/feeds/tasks.ics?token=x`)).toBe(false);
    expect(shell('cors', `${own}/api/sync`)).toBe(false);
    expect(shell('same-origin', `${own}/tasks`)).toBe(false);
    expect(shell('navigate', `${own}/apiary`)).toBe(true);
  });
});
