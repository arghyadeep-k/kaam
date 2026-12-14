import { useState, type ReactNode } from 'react';
import { Button } from '../../components';
import { Modal } from './Modal';
import { SEARCH_FOCUS_ID } from './ids';
import { SHORTCUT_HELP, ShortcutsProvider, useShortcut } from './shortcuts';
import { useTaskActions } from './hooks';
import { UiProvider } from './ui';
import styles from './DesktopProviders.module.css';

function GlobalShortcuts() {
  const [help, setHelp] = useState(false);
  const { undo } = useTaskActions();
  useShortcut('search', () => document.getElementById(SEARCH_FOCUS_ID)?.focus());
  useShortcut('undo', () => void undo());
  useShortcut('help', () => setHelp(true));
  if (!help) return null;
  return (
    <Modal title="Keyboard shortcuts" wide onClose={() => setHelp(false)}>
      <dl className={styles.keys}>
        {SHORTCUT_HELP.map((s) => (
          <div key={s.keys} className={styles.keyRow}>
            <dt>
              <kbd className={styles.kbd}>{s.keys}</kbd>
            </dt>
            <dd>{s.what}</dd>
          </div>
        ))}
      </dl>
      <div className={styles.close}>
        <Button variant="outlineSoft" size="sm" onClick={() => setHelp(false)}>
          Close
        </Button>
      </div>
    </Modal>
  );
}

/** Toasts, confirm dialogs and the one global key listener, for every desktop screen. */
export function DesktopProviders({ children }: { children: ReactNode }) {
  return (
    <UiProvider>
      <ShortcutsProvider>
        {children}
        <GlobalShortcuts />
      </ShortcutsProvider>
    </UiProvider>
  );
}
