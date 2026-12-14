import { deterministicId } from './id';

/**
 * The built-in Inbox list. Its id is derived, so the server and every client can each create the
 * row (offline) with the same id and the creates converge under last-writer-wins.
 */
export const INBOX_LIST_ID = deterministicId('builtin-list', 'inbox');
export const INBOX_NAME = 'Inbox';

/** Canonical tag name: trimmed, without a leading '#', lower-case. */
export function normalizeTagName(raw: string): string {
  return raw.trim().replace(/^#/, '').toLowerCase();
}
