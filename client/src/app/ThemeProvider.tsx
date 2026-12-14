import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type ThemeSetting = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'kaam.theme';

interface ThemeContextValue {
  setting: ThemeSetting;
  setSetting: (s: ThemeSetting) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readStored(): ThemeSetting {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch {
    /* storage unavailable */
  }
  return 'system';
}

function apply(setting: ThemeSetting) {
  const el = document.documentElement;
  if (setting === 'system') el.removeAttribute('data-theme');
  else el.setAttribute('data-theme', setting);
}

/** Phase 1 persists to localStorage; Phase 3 moves this to IndexedDB. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [setting, setState] = useState<ThemeSetting>(readStored);

  useLayoutEffect(() => {
    apply(setting);
  }, [setting]);

  const setSetting = useCallback((s: ThemeSetting) => {
    setState(s);
    try {
      localStorage.setItem(STORAGE_KEY, s);
    } catch {
      /* storage unavailable */
    }
  }, []);

  const value = useMemo(() => ({ setting, setSetting }), [setting, setSetting]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
