import { describe, expect, it } from 'vitest';
import { INBOX_LIST_ID, INBOX_NAME, normalizeTagName } from './builtins';
import { deterministicId } from './id';

describe('builtins', () => {
  it('has a stable derived Inbox id', () => {
    expect(INBOX_LIST_ID).toBe(deterministicId('builtin-list', 'inbox'));
    expect(INBOX_NAME).toBe('Inbox');
  });
  it('normalises tag names', () => {
    expect(normalizeTagName('  #Work ')).toBe('work');
    expect(normalizeTagName('home')).toBe('home');
  });
});
