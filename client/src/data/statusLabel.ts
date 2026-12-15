import type { SyncState } from '@kaam/shared';
import type { FullStatus } from './store';

/**
 * The status line text and dot. Issues never mask the real state: they are reported separately
 * (`issues`) so the UI can add a "· N issues" button next to the state.
 */
export function describeStatus(
  s: Pick<FullStatus, 'state' | 'pending' | 'issues'> & { accountMismatch?: boolean },
): {
  label: string;
  dot: SyncState;
  issues: number;
} {
  const issues = s.issues.length;
  const out = (label: string, dot: SyncState) => ({ label, dot, issues });
  if (s.accountMismatch) return out('Signed in as a different account', 'error');
  if (s.state === 'signedOut') return out('Signed out · changes kept locally', 'signedOut');
  if (s.state === 'error') return out('Sync issue', 'error');
  if (s.state === 'offline') {
    const n = s.pending;
    return out(
      n === 0
        ? 'Offline · no pending changes'
        : `Offline · ${n} ${n === 1 ? 'change' : 'changes'} saved locally`,
      'offline',
    );
  }
  if (s.state === 'syncing') return out('Syncing…', 'syncing');
  return out('Synced · offline ready', 'synced');
}
