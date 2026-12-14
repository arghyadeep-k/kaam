import type { SyncState } from '@kaam/shared';
import type { FullStatus } from './store';

/** The sidebar/phone status line and the dot to draw next to it. */
export function describeStatus(s: Pick<FullStatus, 'state' | 'pending' | 'issues'>): {
  label: string;
  dot: SyncState;
} {
  if (s.state === 'signedOut')
    return { label: 'Signed out · changes kept locally', dot: 'signedOut' };
  if (s.issues.length > 0 || s.state === 'error') return { label: 'Sync issue', dot: 'error' };
  if (s.state === 'offline') {
    const n = s.pending;
    return {
      label:
        n === 0
          ? 'Offline · no pending changes'
          : `Offline · ${n} ${n === 1 ? 'change' : 'changes'} saved locally`,
      dot: 'offline',
    };
  }
  if (s.state === 'syncing') return { label: 'Syncing…', dot: 'syncing' };
  return { label: 'Synced · offline ready', dot: 'synced' };
}
