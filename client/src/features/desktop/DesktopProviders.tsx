import { useState, type ReactNode } from 'react';
import { Button, Modal } from '../../components';
import { SEARCH_FOCUS_ID } from '../../app/ids';
import { SHORTCUT_HELP, ShortcutsProvider, useShortcut } from './shortcuts';
import { useTaskActions } from '../../app/useTaskActions';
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
      {SHORTCUT_HELP.map((g) => (
        <section key={g.heading ?? 'general'} className={styles.group}>
          {g.heading && <h3 className={styles.h3}>{g.heading}</h3>}
          <dl className={styles.keys}>
            {g.keys.map((s) => (
              <div key={s.keys} className={styles.keyRow}>
                <dt>
                  <kbd className={styles.kbd}>{s.keys}</kbd>
                </dt>
                <dd>{s.what}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <div className={styles.close}>
        <Button variant="outlineSoft" size="sm" onClick={() => setHelp(false)}>
          Close
        </Button>
      </div>
    </Modal>
  );
}

/** The one global key listener, for every desktop screen. */
export function DesktopProviders({ children }: { children: ReactNode }) {
  return (
    <ShortcutsProvider>
      {children}
      <GlobalShortcuts />
    </ShortcutsProvider>
  );
}
