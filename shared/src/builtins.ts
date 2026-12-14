import { deterministicId } from './id';
import { ZERO_HLC } from './hlc';
import type { ID, List } from './types';

/**
 * The built-in Inbox list. Its id is derived, so the server and every client can each create the
 * row (offline) with the same id and the creates converge under last-writer-wins.
 */
export const INBOX_LIST_ID = deterministicId('builtin-list', 'inbox');
export const INBOX_NAME = 'Inbox';

/**
 * The Inbox is server-owned: only the server's startup creates its row, clients never do. Code that
 * needs the Inbox and has no row for it uses this virtual one.
 */
export function virtualInbox(): List {
  return {
    id: INBOX_LIST_ID,
    name: INBOX_NAME,
    sort: -1,
    createdAt: new Date(0).toISOString(),
    updatedAt: ZERO_HLC,
    deleted: false,
  };
}

/** A task whose list is missing or deleted belongs to the Inbox. */
export function effectiveListId(listId: ID, liveListIds: ReadonlySet<ID>): ID {
  return liveListIds.has(listId) ? listId : INBOX_LIST_ID;
}

/** Canonical tag name: trimmed, without a leading '#', lower-case. */
export function normalizeTagName(raw: string): string {
  return raw.trim().replace(/^#/, '').toLowerCase();
}
