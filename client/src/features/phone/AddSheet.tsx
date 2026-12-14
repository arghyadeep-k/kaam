import { useMemo, useState } from 'react';
import {
  addDays,
  normalizeTagName,
  parseQuickAdd,
  shortDate,
  weekdayMon0,
  type ID,
  type ISODate,
} from '@kaam/shared';
import { Button, TagChip, TagPill, TextInput } from '../../components';
import { createList, createTask, quickAdd, SaveError, useTags, useToday } from '../../data';
import { Sheet } from './Sheet';
import styles from './AddSheet.module.css';

export interface AddPreset {
  /** Due date the sheet starts with (the Calendar's selected day). */
  date?: ISODate;
  /** List new tasks go to unless the text says `^List` (the open list on the Lists tab). */
  listId?: ID;
}

/** The coming Saturday; today when it is already the weekend. */
export function thisWeekend(today: ISODate): ISODate {
  const wd = weekdayMon0(today);
  return wd >= 5 ? today : addDays(today, 5 - wd);
}

const TOKEN_COLOR = {
  date: 'var(--accent)',
  time: 'var(--accent)',
  repeat: 'var(--accent)',
  list: 'var(--muted)',
  tag: 'var(--muted)',
} as const;

export function AddSheet({ preset, onClose }: { preset: AddPreset; onClose: () => void }) {
  const today = useToday();
  const tags = useTags();
  const [text, setText] = useState('');
  const [date, setDate] = useState<ISODate | null>(preset.date ?? null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const parsed = useMemo(() => parseQuickAdd(text, today), [text, today]);
  const tomorrow = addDays(today, 1);
  const weekend = thisWeekend(today);
  const effectiveDate = parsed.dueDate ?? date;

  const submit = async () => {
    if (!parsed.title.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      // Plain text with nothing chosen goes through quickAdd unchanged.
      if (!date && !preset.listId) await quickAdd(text);
      else {
        const listId = parsed.listName ? await createList(parsed.listName) : preset.listId;
        await createTask({
          title: parsed.title,
          tagNames: parsed.tagNames,
          dueDate: parsed.dueDate ?? date,
          dueTime: parsed.dueTime,
          repeat: parsed.repeat,
          ...(listId ? { listId } : {}),
        });
      }
      setAdded(parsed.title.trim());
      setText('');
    } catch (e) {
      setError(
        e instanceof SaveError ? e.message : e instanceof Error ? e.message : "Couldn't add task",
      );
    } finally {
      setBusy(false);
    }
  };

  const quick = (label: string, d: ISODate) => (
    <TagChip size="md" pressed={date === d} onClick={() => setDate(date === d ? null : d)}>
      {label}
    </TagChip>
  );

  return (
    <Sheet label="Add task" onClose={onClose} focusSel="[data-autofocus]" keyboardAware>
      <form
        className={styles.body}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className={styles.head}>
          <h2 className={styles.title}>Add task</h2>
          <Button variant="linkAccent" size="lg" onClick={onClose}>
            Done
          </Button>
        </div>
        <TextInput
          label="New task"
          data-autofocus
          value={text}
          placeholder="Call plumber fri 9am #home ^Personal"
          autoComplete="off"
          autoCapitalize="sentences"
          enterKeyHint="done"
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
            setAdded(null);
          }}
        />
        <div className={styles.preview} aria-label="Parsed from your text">
          {parsed.tokens.map((t) => {
            const known =
              t.kind === 'tag' ? tags.find((x) => x.name === normalizeTagName(t.text)) : undefined;
            return (
              <TagPill key={`${t.start}-${t.kind}`} color={known?.color ?? TOKEN_COLOR[t.kind]}>
                {t.text}
              </TagPill>
            );
          })}
          {!parsed.dueDate && date && (
            <TagPill color={TOKEN_COLOR.date}>{shortDate(date, today)}</TagPill>
          )}
        </div>
        <div className={styles.quick} role="group" aria-label="Due date">
          {quick('Today', today)}
          {quick('Tomorrow', tomorrow)}
          {quick('This weekend', weekend)}
          <label className={styles.picker}>
            <span className={styles.pickerLabel}>Pick date</span>
            <input
              type="date"
              className={styles.date}
              value={date ?? ''}
              onChange={(e) => setDate(e.target.value || null)}
            />
          </label>
        </div>
        {effectiveDate && <p className={styles.hint}>Due {shortDate(effectiveDate, today)}</p>}
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div aria-live="polite" className={styles.added}>
          {added ? `Added “${added}”` : ''}
        </div>
        <Button
          type="submit"
          variant="primary"
          size="xl"
          className={styles.add}
          disabled={!parsed.title.trim() || busy}
        >
          Add
        </Button>
      </form>
    </Sheet>
  );
}
