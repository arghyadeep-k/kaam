import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';

export type ShortcutName =
  'search' | 'new' | 'next' | 'prev' | 'toggle' | 'edit' | 'help' | 'undo' | 'escape';

export type ShortcutHandlers = Partial<Record<ShortcutName, (e: KeyboardEvent) => void>>;

const NAMES: ShortcutName[] = [
  'search',
  'new',
  'next',
  'prev',
  'toggle',
  'edit',
  'help',
  'undo',
  'escape',
];

/** True for text fields, selects and contenteditable regions: shortcuts never fire there. */
export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el.isContentEditable === true || el.getAttribute('contenteditable') === 'true';
}

/** Which shortcut a key event is, or null. */
export function shortcutFor(e: KeyboardEvent): ShortcutName | null {
  if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
    return 'undo';
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  switch (e.key) {
    case '/':
      return 'search';
    case 'n':
      return 'new';
    case 'j':
      return 'next';
    case 'k':
      return 'prev';
    case 'x':
      return 'toggle';
    case 'e':
      return 'edit';
    case '?':
      return 'help';
    case 'Escape':
      return 'escape';
    default:
      return null;
  }
}

/**
 * The one global key listener. A shortcut that has a handler and is not typed into a field (or
 * while a dialog is open) calls the handler and cancels the key's default action.
 */
export function useShortcuts(handlers: () => ShortcutHandlers): void {
  const ref = useRef(handlers);
  useEffect(() => {
    ref.current = handlers;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      const name = shortcutFor(e);
      if (!name) return;
      if (isTypingTarget(e.target)) return;
      if (document.querySelector('dialog[open]')) return;
      const fn = ref.current()[name];
      if (!fn) return;
      e.preventDefault();
      fn(e);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}

interface Registry {
  register: (name: ShortcutName, fn: (e: KeyboardEvent) => void) => () => void;
}
const RegistryContext = createContext<Registry | null>(null);

/** Hosts the single listener; screens add their actions with `useShortcut`. */
export function ShortcutsProvider({ children }: { children: ReactNode }) {
  const table = useRef(new Map<ShortcutName, (e: KeyboardEvent) => void>());
  // Only registered keys have a handler, so unclaimed keys keep their default action.
  useShortcuts(() => {
    const out: ShortcutHandlers = {};
    for (const n of NAMES) {
      const fn = table.current.get(n);
      if (fn) out[n] = fn;
    }
    return out;
  });
  const registry = useMemo<Registry>(
    () => ({
      register: (name, fn) => {
        table.current.set(name, fn);
        return () => {
          if (table.current.get(name) === fn) table.current.delete(name);
        };
      },
    }),
    [],
  );
  return <RegistryContext.Provider value={registry}>{children}</RegistryContext.Provider>;
}

/** Claims a shortcut for as long as the component is mounted. */
export function useShortcut(name: ShortcutName, fn: (e: KeyboardEvent) => void): void {
  const reg = useContext(RegistryContext);
  const ref = useRef(fn);
  useEffect(() => {
    ref.current = fn;
  });
  useEffect(() => reg?.register(name, (e) => ref.current(e)), [reg, name]);
}

export interface ShortcutHelpGroup {
  /** Heading above the group; null for the general keys. */
  heading: string | null;
  keys: { keys: string; what: string }[];
}

export const SHORTCUT_HELP: ShortcutHelpGroup[] = [
  {
    heading: null,
    keys: [
      { keys: '/', what: 'Search' },
      { keys: 'n', what: 'New task' },
      { keys: 'j / k', what: 'Next / previous task' },
      { keys: 'x', what: 'Mark the selected task done' },
      { keys: 'e', what: 'Edit the title' },
      { keys: '⌘Z / Ctrl+Z', what: 'Undo' },
      { keys: '?', what: 'Show this list' },
    ],
  },
  {
    heading: 'When a task is focused',
    keys: [
      { keys: '↓ / ↑', what: 'Next / previous task' },
      { keys: 'Home / End', what: 'First / last task' },
      { keys: 'Space', what: 'Mark done' },
      { keys: 'Delete', what: 'Delete the task' },
      { keys: 'Esc', what: 'Close the details panel' },
    ],
  },
];
