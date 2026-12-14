import { useEffect, useRef, useState } from 'react';
import { useSettings, useSyncStatus } from '../data';
import { showToast } from './Toast';
import styles from './FeedUrl.module.css';

export interface FeedSettings {
  feedPath: string;
  feedToken: string;
}

export interface FeedUrl {
  url: string;
  /** False when there is no token yet: the URL is not valid and Copy is disabled. */
  ready: boolean;
}

/** `origin + feedPath + ?token=…`, plus `&tags=…&mode=…` while a tag filter is active. */
export function buildFeedUrl(
  origin: string,
  settings: FeedSettings | null,
  tagNames: string[],
  mode: 'any' | 'all',
): FeedUrl {
  const path = settings?.feedPath || '/feeds/tasks.ics';
  const token = settings?.feedToken ?? '';
  if (!token) return { url: origin + path, ready: false };
  let url = `${origin}${path}?token=${encodeURIComponent(token)}`;
  if (tagNames.length > 0) {
    url += `&tags=${tagNames.map(encodeURIComponent).join(',')}&mode=${mode}`;
  }
  return { url, ready: true };
}

/** The feed URL in a code box with a Copy button that says "Copied" for two seconds. */
export function FeedUrlField({ url, ready }: { url: string; ready: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      showToast({ message: "Couldn't copy. Select the address and copy it by hand." });
      return;
    }
    setCopied(true);
    showToast({ message: 'Feed address copied' });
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
