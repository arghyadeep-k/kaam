import { AuthError } from '../../data/account';

export function retryCopy(seconds: number | null): string {
  if (seconds === null) return 'Too many attempts. Try again in a minute.';
  if (seconds > 90) {
    const m = Math.ceil(seconds / 60);
    return `Too many attempts. Try again in ${m} minutes.`;
  }
  const n = Math.max(1, Math.ceil(seconds));
  return `Too many attempts. Try again in ${n} ${n === 1 ? 'second' : 'seconds'}.`;
}

/** The text for an error that has no field of its own. */
export function authErrorSummary(err: unknown, serverName: string): string {
  if (err instanceof AuthError) {
    if (err.status === 429 || err.status === 503) return retryCopy(err.retryAfter);
    if (err.status === 0) return `Can't reach ${serverName}`;
    return err.message;
  }
  return err instanceof Error ? err.message : 'Something went wrong. Try again.';
}
