import { useEffect, useRef, useState } from 'react';
import { useSettings, useSyncStatus } from '../../data';
import { buildFeedUrl } from './calendarModel';
import { useUi } from './ui';
import styles from './FeedBox.module.css';

/** The feed URL in a code box with a Copy button that says "Copied" for two seconds. */
export function FeedUrlField({ url, ready }: { url: string; ready: boolean }) {
  const { toast } = useUi();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      toast({ message: "Couldn't copy. Select the address and copy it by hand." });
      return;
    }
    setCopied(true);
    toast({ message: 'Feed address copied' });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className={styles.field}>
      <code className={styles.code} title={url} data-testid="feed-url">
        {url}
      </code>
      <button type="button" className={styles.copy} disabled={!ready} onClick={() => void copy()}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

/** True while the token cannot be trusted to be current: offline, or settings never loaded. */
export function useFeedNote(): boolean {
  const settings = useSettings();
  const status = useSyncStatus();
  return status.state === 'offline' || !settings?.feedToken;
}

export function FeedBox({ tagNames, mode }: { tagNames: string[]; mode: 'any' | 'all' }) {
  const settings = useSettings();
  const note = useFeedNote();
  const { url, ready } = buildFeedUrl(location.origin, settings, tagNames, mode);
  return (
    <div className={styles.box}>
      <h3 className={styles.h3}>Calendar feed</h3>
      <p className={styles.p}>Subscribe from any calendar app. Respects the tag filter you save.</p>
      <FeedUrlField url={url} ready={ready} />
      {note && <p className={styles.note}>Feed updates when this device syncs</p>}
    </div>
  );
}
