import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useOptionalData } from '../data/context';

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

function mirror(setting: ThemeSetting) {
  try {
    localStorage.setItem(STORAGE_KEY, setting);
  } catch {
    /* storage unavailable */
  }
}

function apply(setting: ThemeSetting) {
  const el = document.documentElement;
  if (setting === 'system') el.removeAttribute('data-theme');
  else el.setAttribute('data-theme', setting);
}

/**
 * The setting lives in IndexedDB (`meta.theme`) and is mirrored to localStorage so the inline script in
 * index.html can set data-theme before first paint. On boot IndexedDB wins over localStorage.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [setting, setState] = useState<ThemeSetting>(readStored);
  const store = useOptionalData()?.store;

  useEffect(() => {
    if (!store) return;
    const sync = () => {
      const t = store.getTheme();
      if (t) {
        setState(t);
        mirror(t);
      }
    };
    if (store.getTheme()) sync();
    else void store.setTheme(readStored());
    return store.subscribe(sync);
  }, [store]);

  useLayoutEffect(() => {
    apply(setting);
  }, [setting]);

  const setSetting = useCallback(
    (s: ThemeSetting) => {
      setState(s);
      mirror(s);
      if (store) void store.setTheme(s);
    },
    [store],
  );

  const value = useMemo(() => ({ setting, setSetting }), [setting, setSetting]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
