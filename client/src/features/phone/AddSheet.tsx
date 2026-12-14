import { useMemo, useRef, useState } from 'react';
import {
  addDays,
  normalizeTagName,
  parseQuickAdd,
  shortDate,
  weekdayMon0,
  type ID,
  type ISODate,
} from '@kaam/shared';
import { Button, Sheet, TagChip, TagPill, TextInput } from '../../components';
import { createList, createTask, quickAdd, SaveError, useTags, useToday } from '../../data';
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
  const input = useRef<HTMLInputElement>(null);
  // Entries wait here while one is being saved, so a fast typist never loses or merges a line.
  const queue = useRef<{ text: string; date: ISODate | null }[]>([]);
  const running = useRef(false);

  const parsed = useMemo(() => parseQuickAdd(text, today), [text, today]);
  const tomorrow = addDays(today, 1);
  const weekend = thisWeekend(today);
  const effectiveDate = parsed.dueDate ?? date;

  const save = async (job: { text: string; date: ISODate | null }) => {
    const p = parseQuickAdd(job.text, today);
    // Plain text with nothing chosen goes through quickAdd unchanged.
    if (!job.date && !preset.listId) await quickAdd(job.text);
    else {
      const listId = p.listName ? await createList(p.listName) : preset.listId;
      await createTask({
        title: p.title,
        tagNames: p.tagNames,
        dueDate: p.dueDate ?? job.date,
        dueTime: p.dueTime,
        repeat: p.repeat,
        ...(listId ? { listId } : {}),
      });
    }
    return p.title.trim();
  };
  const drain = async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (let job = queue.current.shift(); job; job = queue.current.shift()) {
        try {
          setAdded(await save(job));
        } catch (e) {
          // Put the text back (unless something new is being typed) so nothing typed is lost.
          setText((t) => (t === '' ? job.text : t));
          setError(
            e instanceof SaveError
              ? e.message
              : e instanceof Error
                ? e.message
                : "Couldn't add task",
          );
        }
      }
    } finally {
      running.current = false;
    }
  };
  const submit = () => {
    const sent = text;
    if (!parseQuickAdd(sent, today).title.trim()) return;
    queue.current.push({ text: sent, date });
    setError(null);
    setAdded(null);
    // Clear only what was sent; the field is free for the next entry straight away.
    setText((t) => (t === sent ? '' : t));
    void drain();
  };

  const quick = (label: string, d: ISODate) => (
    <TagChip
      size="md"
      pressed={date === d}
      onClick={() => {
        setDate(date === d ? null : d);
        // The keyboard stays up: tapping a preset must not take focus from the text field.
        input.current?.focus();
      }}
    >
      {label}
    </TagChip>
  );

  return (
    <Sheet title="Add task" onClose={onClose} focusSel="[data-autofocus]" keyboardAware>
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
          ref={input}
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
        <div className={styles.previewBox}>
          {(parsed.tokens.length > 0 || (!parsed.dueDate && date)) && (
            <ul className={styles.preview} aria-label="Parsed from your text">
              {parsed.tokens.map((t) => {
                const known =
                  t.kind === 'tag'
                    ? tags.find((x) => x.name === normalizeTagName(t.text))
                    : undefined;
                return (
                  <li key={`${t.start}-${t.kind}`}>
                    <TagPill color={known?.color ?? TOKEN_COLOR[t.kind]}>{t.text}</TagPill>
                  </li>
                );
              })}
              {!parsed.dueDate && date && (
                <li>
                  <TagPill color={TOKEN_COLOR.date}>{shortDate(date, today)}</TagPill>
                </li>
              )}
            </ul>
          )}
        </div>
        {/* Keeping focus in the text field: the presses must not move it to the button. */}
        <div
          className={styles.quick}
          role="group"
          aria-label="Due date"
          onPointerDown={(e) => {
            if ((e.target as HTMLElement).closest('button')) e.preventDefault();
          }}
        >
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
          disabled={!parsed.title.trim()}
        >
          Add
        </Button>
      </form>
    </Sheet>
  );
}
