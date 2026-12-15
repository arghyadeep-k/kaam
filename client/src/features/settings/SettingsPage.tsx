import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { todayISO } from '@kaam/shared';
import {
  Button,
  Card,
  ConfirmHost,
  FeedUrlField,
  Icon,
  Segmented,
  ToastRegion,
  buildFeedUrl,
  confirm,
  showToast,
  useFeedNote,
} from '../../components';
import { SyncStatus, useServerName } from '../../app/SyncStatus';
import { useTheme, type ThemeSetting } from '../../app/ThemeProvider';
import {
  createApi,
  logout,
  rotateFeedToken,
  useDataset,
  useSettings,
  useSyncActions,
  useSyncStatus,
} from '../../data';
import styles from './SettingsPage.module.css';

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className={styles.section} aria-labelledby={id}>
      <h2 id={id} className={styles.h2}>
        {title}
      </h2>
      <Card className={styles.card}>{children}</Card>
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.row}>
      <div className={styles.label}>{label}</div>
      <div className={styles.value}>{children}</div>
    </div>
  );
}

const THEMES: { value: ThemeSetting; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** The backup file: every live row, as JSON. */
export function backupJson(ds: ReturnType<typeof useDataset>, now: Date = new Date()): string {
  const live = <T extends { deleted: boolean }>(rows: T[]) => rows.filter((r) => !r.deleted);
  return JSON.stringify(
    {
      app: 'kaam',
      exportedAt: now.toISOString(),
      lists: live(ds.lists),
      tags: live(ds.tags),
      tasks: live(ds.tasks),
      taskTags: live(ds.taskTags),
      subtasks: live(ds.subtasks),
      smartLists: live(ds.smartLists),
    },
    null,
    2,
  );
}

function SettingsInner() {
  const { setting, setSetting } = useTheme();
  const serverName = useServerName();
  const settings = useSettings();
  const status = useSyncStatus();
  const ds = useDataset();
  const { syncNow } = useSyncActions();
  const [authRequired, setAuthRequired] = useState(false);
  const [version, setVersion] = useState<string | null>(null);
  const note = useFeedNote();
  const offline = status.state === 'offline';
  const feed = buildFeedUrl(location.origin, settings, [], 'any');

  useEffect(() => {
    let live = true;
    createApi()
      .me()
      .then((m) => live && setAuthRequired(m.authRequired))
      .catch(() => undefined);
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((h: { version?: string } | null) => live && h?.version && setVersion(h.version))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  const lastSynced = status.lastSyncedAt ? new Date(status.lastSyncedAt).toLocaleString() : 'Never';

  const download = () => {
    const blob = new Blob([backupJson(ds)], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = `kaam-backup-${todayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const rotate = async () => {
    const ok = await confirm({
      title: 'Rotate the feed token?',
      body: 'The current feed address stops working. Calendar apps subscribed to it need the new address.',
      confirmLabel: 'Rotate token',
      danger: true,
    });
    if (!ok) return;
    try {
      await rotateFeedToken();
      showToast({ message: 'Feed token rotated. Copy the new address.' });
    } catch (e) {
      showToast({
        message: e instanceof Error ? e.message : "Couldn't rotate the token.",
        tone: 'error',
      });
    }
  };

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <Link to="/" className={styles.back}>
          <Icon name="chevron-left" size={16} />
          Back
        </Link>
        <h1 className={styles.h1}>Settings</h1>
      </header>

      <Section title="Appearance">
        <Row label="Theme">
          <Segmented aria-label="Theme" value={setting} onChange={setSetting} items={THEMES} />
        </Row>
      </Section>

      <Section title="Server">
        <Row label="Name">
          <span data-testid="server-name">{serverName}</span>
        </Row>
        <Row label="Status">
          <div className={styles.statusCell}>
            <SyncStatus />
          </div>
        </Row>
        <Row label="Last synced">
          <span data-testid="last-synced">{lastSynced}</span>
        </Row>
        <div className={styles.actions}>
          <Button variant="outlineSoft" size="sm" onClick={() => void syncNow()}>
            Sync now
          </Button>
        </div>
      </Section>

      <Section title="Calendar feed">
        <p className={styles.p}>Subscribe from any calendar app.</p>
        <FeedUrlField url={feed.url} ready={feed.ready} />
        {note && <p className={styles.note}>Feed updates when this device syncs</p>}
        {offline && <p className={styles.note}>Available when online</p>}
        <div className={styles.actions}>
          <Button
            variant="outlineSoft"
            size="sm"
            disabled={!feed.ready || offline}
            onClick={() => void rotate()}
          >
            Rotate token
          </Button>
        </div>
      </Section>

      {authRequired && (
        <Section title="Account">
          <div className={styles.actions}>
            <Button variant="outlineSoft" size="sm" onClick={() => void logout()}>
              Sign out
            </Button>
          </div>
          <p className={styles.note}>
            Changes made while signed out stay on this device and sync after you sign in.
          </p>
        </Section>
      )}

      <Section title="Data">
        <Row label="Waiting to sync">
          <span data-testid="pending-changes">
            {status.pending} {status.pending === 1 ? 'change' : 'changes'} waiting to sync
          </span>
        </Row>
        <div className={styles.actions}>
          <Button variant="outlineSoft" size="sm" onClick={download}>
            Download backup (JSON)
          </Button>
        </div>
      </Section>

      <Section title="About">
        <Row label="Version">
          <span>{version ? `Kaam ${version}` : 'Kaam'}</span>
        </Row>
      </Section>
    </main>
  );
}

/** `/settings`: one responsive column that works in both the desktop and phone layouts. */
export function SettingsPage() {
  return (
    <>
      <SettingsInner />
      <ToastRegion placement="desktop" />
      <ConfirmHost />
    </>
  );
}
