import { afterEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, useTheme } from './ThemeProvider';

function Probe() {
  const { setting, setSetting } = useTheme();
  return (
    <>
      <output>{setting}</output>
      <button type="button" onClick={() => setSetting('dark')}>
        dark
      </button>
      <button type="button" onClick={() => setSetting('system')}>
        system
      </button>
    </>
  );
}

const mount = () =>
  render(
    <ThemeProvider>
      <Probe />
    </ThemeProvider>,
  );

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

describe('ThemeProvider', () => {
  it('sets data-theme on <html> and persists', async () => {
    mount();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'dark' }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(localStorage.getItem('kaam.theme')).toBe('dark');
  });

  it('switching back to system removes the attribute', async () => {
    mount();
    await userEvent.click(screen.getByRole('button', { name: 'dark' }));
    await userEvent.click(screen.getByRole('button', { name: 'system' }));
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
    expect(screen.getByRole('status')).toHaveTextContent('system');
  });

  it('falls back to system on an invalid stored value', () => {
    localStorage.setItem('kaam.theme', 'purple');
    mount();
    expect(screen.getByRole('status')).toHaveTextContent('system');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('reads the stored value on mount', () => {
    localStorage.setItem('kaam.theme', 'light');
    mount();
    expect(screen.getByRole('status')).toHaveTextContent('light');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });
});
