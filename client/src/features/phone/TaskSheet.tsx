import { useEffect, useId, useMemo, useState } from 'react';
import {
  createdLabel,
  describeRepeat,
  INBOX_LIST_ID,
  normalizeTagName,
  parseISODate,
  todayISO,
  type ID,
  type RepeatRule,
  type Subtask,
  type Tag,
  type Task,
} from '@kaam/shared';
import { Button, Checkbox, Icon, SectionHeader, TagPill, cx } from '../../components';
import {
  addSubtask,
  addTag,
  deleteSubtask,
  deleteTask,
  removeTag,
  setDone,
  setSubtaskDone,
  undo,
  updateSubtask,
  updateTask,
  useDataset,
  useLists,
  useTags,
  useTask,
  useToday,
} from '../../data';
import { renderNotes } from './markdown';
import { Sheet } from './Sheet';
import { showToast } from './Toasts';
import { useDraft } from './useDraft';
import styles from './TaskSheet.module.css';

// ---- repeat presets ----

type RepeatChoice = 'none' | 'd1' | 'w1' | 'w2' | 'm1' | 'on' | 'custom';

export function repeatChoice(rule: RepeatRule | null): RepeatChoice {
  if (!rule) return 'none';
  if (rule.kind === 'monthlyOn') return 'on';
  if (rule.kind === 'days' && rule.every === 1) return 'd1';
  if (rule.kind === 'weeks' && rule.every === 1) return 'w1';
  if (rule.kind === 'weeks' && rule.every === 2) return 'w2';
  if (rule.kind === 'months' && rule.every === 1) return 'm1';
  return 'custom';
}

function ruleFor(choice: RepeatChoice, dayOfMonth: number, current: RepeatRule | null) {
  switch (choice) {
    case 'none':
      return null;
    case 'd1':
      return { kind: 'days', every: 1 } as const;
    case 'w1':
      return { kind: 'weeks', every: 1 } as const;
    case 'w2':
      return { kind: 'weeks', every: 2 } as const;
    case 'm1':
      return { kind: 'months', every: 1 } as const;
    case 'on':
      return { kind: 'monthlyOn', day: dayOfMonth } as const;
    case 'custom':
      return current && repeatChoice(current) === 'custom'
        ? current
        : ({ kind: 'days', every: 3 } as const);
  }
}

function RepeatField({ task, today }: { task: Task; today: string }) {
  const id = useId();
  const day = parseISODate(task.dueDate ?? today).d;
  const choice = repeatChoice(task.repeat);
  const custom = task.repeat && task.repeat.kind !== 'monthlyOn' ? task.repeat : null;
  const save = (rule: RepeatRule | null) => void updateTask(task.id, { repeat: rule });
  return (
    <>
      <select
        id={id}
        className={styles.control}
        value={choice}
        onChange={(e) => save(ruleFor(e.target.value as RepeatChoice, day, task.repeat))}
      >
        <option value="none">{describeRepeat(null)}</option>
        <option value="d1">{describeRepeat({ kind: 'days', every: 1 })}</option>
        <option value="w1">{describeRepeat({ kind: 'weeks', every: 1 })}</option>
        <option value="w2">{describeRepeat({ kind: 'weeks', every: 2 })}</option>
        <option value="m1">{describeRepeat({ kind: 'months', every: 1 })}</option>
        <option value="on">{describeRepeat({ kind: 'monthlyOn', day })}</option>
        <option value="custom">Custom</option>
      </select>
      {choice === 'custom' && custom && (
        <div className={styles.customRepeat}>
          <span>Every</span>
          <input
            type="number"
            min={1}
            max={365}
            inputMode="numeric"
            aria-label="Repeat every"
            className={cx(styles.control, styles.num)}
            value={custom.every}
            onChange={(e) => {
              const n = Math.min(365, Math.max(1, Math.round(Number(e.target.value) || 1)));
              save({ kind: custom.kind, every: n });
            }}
          />
          <select
            aria-label="Repeat unit"
            className={styles.control}
            value={custom.kind}
            onChange={(e) =>
              save({ kind: e.target.value as 'days' | 'weeks' | 'months', every: custom.every })
            }
          >
            <option value="days">days</option>
            <option value="weeks">weeks</option>
            <option value="months">months</option>
          </select>
        </div>
      )}
    </>
  );
}

// ---- tags ----

function TagsField({ task, tags, all }: { task: Task; tags: Tag[]; all: Tag[] }) {
  const [text, setText] = useState('');
  const [focused, setFocused] = useState(false);
  const q = normalizeTagName(text);
  const onTask = new Set(tags.map((t) => t.id));
  const suggestions = all
    .filter((t) => !onTask.has(t.id) && (!q || t.name.includes(q)))
    .slice(0, 6);
  const exact = all.some((t) => t.name === q);
  const add = (name: string) => {
    const n = normalizeTagName(name);
    if (!n) return;
    void addTag(task.id, n);
    setText('');
  };
  return (
    <div className={styles.tagsField}>
      {tags.length > 0 && (
        <ul className={styles.tagList}>
          {tags.map((t) => (
            <li key={t.id}>
              <TagPill color={t.color} className={styles.removable}>
                #{t.name}
                <button
                  type="button"
                  className={styles.removeTag}
                  aria-label={`Remove tag #${t.name}`}
                  onClick={() => void removeTag(task.id, t.id)}
                >
                  <Icon name="x" size={12} strokeWidth={2.25} />
                </button>
              </TagPill>
            </li>
          ))}
        </ul>
      )}
      <form
        className={styles.addRow}
        onSubmit={(e) => {
          e.preventDefault();
          add(text);
        }}
      >
        <input
          className={styles.control}
          value={text}
          placeholder="Add tag"
          aria-label="Add tag"
          autoComplete="off"
          autoCapitalize="none"
          enterKeyHint="done"
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
        />
      </form>
      {(focused || q) && (suggestions.length > 0 || (q && !exact)) && (
        // The mousedown guard keeps the input focused so a tap on a suggestion isn't lost to blur.
        <ul
          className={styles.suggest}
          aria-label="Tag suggestions"
          onPointerDown={(e) => e.preventDefault()}
        >
          {suggestions.map((t) => (
            <li key={t.id}>
              <button type="button" className={styles.suggestBtn} onClick={() => add(t.name)}>
                <span className={styles.dot} style={{ background: t.color }} aria-hidden="true" />#
                {t.name}
              </button>
            </li>
          ))}
          {q && !exact && (
            <li>
              <button type="button" className={styles.suggestBtn} onClick={() => add(q)}>
                Create #{q}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

// ---- subtasks ----

function SubtaskRow({ sub }: { sub: Subtask }) {
  const draft = useDraft(sub.title, (v) => {
    if (v.trim() && v.trim() !== sub.title) void updateSubtask(sub.id, { title: v });
  });
  return (
    <li className={styles.subRow}>
      <Checkbox
        size="lg"
        className={styles.hit}
        checked={sub.done}
        aria-label={sub.done ? `Mark not done: ${sub.title}` : `Mark done: ${sub.title}`}
        onCheckedChange={(v) => void setSubtaskDone(sub.id, v)}
      />
      <input
        className={cx(styles.subInput, sub.done && styles.struck)}
        value={draft.value}
        aria-label={`Subtask: ${sub.title}`}
        onChange={(e) => draft.onChange(e.target.value)}
        onBlur={draft.flush}
        onKeyDown={(e) => {
          if (e.key === 'Enter') draft.flush();
        }}
      />
      <button
        type="button"
        className={styles.iconBtn}
        aria-label={`Delete subtask: ${sub.title}`}
        onClick={() => void deleteSubtask(sub.id)}
      >
        <Icon name="x" size={16} />
      </button>
    </li>
  );
}

function SubtasksField({ taskId, subs }: { taskId: ID; subs: Subtask[] }) {
  const [text, setText] = useState('');
  return (
    <>
      {subs.length > 0 && (
        <ul className={styles.subList}>
          {subs.map((s) => (
            <SubtaskRow key={s.id} sub={s} />
          ))}
        </ul>
      )}
      <form
        className={styles.addRow}
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          void addSubtask(taskId, text);
          setText('');
        }}
      >
        <input
          className={styles.control}
          value={text}
          placeholder="Add subtask"
          aria-label="Add subtask"
          autoComplete="off"
          enterKeyHint="done"
          onChange={(e) => setText(e.target.value)}
        />
      </form>
    </>
  );
}

// ---- notes ----

function NotesField({ task }: { task: Task }) {
  const draft = useDraft(task.notes, (v) => void updateTask(task.id, { notes: v }), 600);
  const [editing, setEditing] = useState(task.notes === '');
  const html = useMemo(() => renderNotes(draft.value), [draft.value]);
  return (
    <>
      <SectionHeader
        variant="phone"
        title="Notes"
        action={
          draft.value !== '' ? (
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => {
                draft.flush();
                setEditing((e) => !e);
              }}
            >
              {editing ? 'Preview' : 'Edit'}
            </button>
          ) : undefined
        }
        className={styles.sectionHead}
      />
      {editing || draft.value === '' ? (
        <textarea
          className={cx(styles.control, styles.notes)}
          value={draft.value}
          rows={5}
          placeholder="Add notes (Markdown works)"
          aria-label="Notes"
          onChange={(e) => draft.onChange(e.target.value)}
          onBlur={draft.flush}
        />
      ) : (
        <div
          className={styles.md}
          data-testid="notes-preview"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      )}
    </>
  );
}

// ---- the sheet ----

export function TaskSheet({ id, onClose }: { id: ID; onClose: () => void }) {
  const task = useTask(id);
  useEffect(() => {
    if (!task) onClose();
  }, [task, onClose]);
  if (!task) return null;
  return (
    <Sheet label="Task details" variant="full" closeButton onClose={onClose}>
      <TaskForm task={task} onClose={onClose} />
    </Sheet>
  );
}

function Row({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.row}>
      <label className={styles.rowLabel} htmlFor={htmlFor}>
        {label}
      </label>
      <div className={styles.rowBody}>{children}</div>
    </div>
  );
}

export function TaskForm({ task, onClose }: { task: Task; onClose: () => void }) {
  const today = useToday() || todayISO();
  const ds = useDataset();
  const lists = useLists();
  const allTags = useTags();
  const uid = useId();

  const tags = useMemo(() => {
    const ids = new Set(ds.taskTags.filter((tt) => tt.taskId === task.id).map((tt) => tt.tagId));
    return allTags.filter((t) => ids.has(t.id));
  }, [ds.taskTags, allTags, task.id]);
  const subs = useMemo(
    () =>
      ds.subtasks
        .filter((s) => s.taskId === task.id)
        .sort((a, b) => a.sort - b.sort || (a.id < b.id ? -1 : 1)),
    [ds.subtasks, task.id],
  );

  const title = useDraft(task.title, (v) => {
    if (v.trim() && v.trim() !== task.title) void updateTask(task.id, { title: v });
  });
  const due = useDraft(
    task.dueDate ?? '',
    (v) => void updateTask(task.id, v ? { dueDate: v } : { dueDate: null, dueTime: null }),
    250,
  );
  const time = useDraft(
    task.dueTime ?? '',
    (v) => void updateTask(task.id, { dueTime: v || null }),
    250,
  );
  const reminder = useDraft(
    task.reminder ?? '',
    (v) => void updateTask(task.id, { reminder: v || null }),
    250,
  );

  const listId = lists.some((l) => l.id === task.listId) ? task.listId : INBOX_LIST_ID;
  const doneSubs = subs.filter((s) => s.done).length;

  return (
    <div className={styles.scroll}>
      <div className={styles.titleRow}>
        <Checkbox
          size="lg"
          className={styles.hit}
          checked={task.done}
          aria-label={task.done ? `Mark not done: ${task.title}` : `Mark done: ${task.title}`}
          onCheckedChange={(v) => void setDone(task.id, v)}
        />
        <textarea
          className={cx(styles.titleInput, task.done && styles.struck)}
          aria-label="Title"
          rows={2}
          value={title.value}
          onChange={(e) => title.onChange(e.target.value)}
          onBlur={title.flush}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              title.flush();
              e.currentTarget.blur();
            }
          }}
        />
      </div>

      <div className={styles.card}>
        <Row label="List" htmlFor={`${uid}-list`}>
          <select
            id={`${uid}-list`}
            className={styles.control}
            value={listId}
            onChange={(e) => void updateTask(task.id, { listId: e.target.value })}
          >
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Due" htmlFor={`${uid}-due`}>
          <div className={styles.pair}>
            <input
              id={`${uid}-due`}
              type="date"
              className={styles.control}
              value={due.value}
              onChange={(e) => due.onChange(e.target.value)}
              onBlur={due.flush}
            />
            <input
              type="time"
              aria-label="Due time"
              className={styles.control}
              value={time.value}
              disabled={!due.value}
              onChange={(e) => time.onChange(e.target.value)}
              onBlur={time.flush}
            />
          </div>
          {(due.value || time.value) && (
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => {
                if (time.value && due.value) time.onChange('');
                else due.onChange('');
                due.flush();
                time.flush();
              }}
            >
              {time.value && due.value ? 'Clear time' : 'Clear date'}
            </button>
          )}
        </Row>
        <Row label="Repeat" htmlFor={undefined}>
          <RepeatField task={task} today={today} />
        </Row>
        <Row label="Reminder" htmlFor={`${uid}-rem`}>
          <input
            id={`${uid}-rem`}
            type="datetime-local"
            className={styles.control}
            value={reminder.value}
            onChange={(e) => reminder.onChange(e.target.value)}
            onBlur={reminder.flush}
          />
          {reminder.value && (
            <button
              type="button"
              className={styles.linkBtn}
              onClick={() => {
                reminder.onChange('');
                reminder.flush();
              }}
            >
              Clear reminder
            </button>
          )}
        </Row>
      </div>

      <section className={styles.section} aria-label="Tags">
        <SectionHeader variant="phone" title="Tags" className={styles.sectionHead} />
        <TagsField task={task} tags={tags} all={allTags} />
      </section>

      <section className={styles.section} aria-label="Notes">
        <NotesField task={task} />
      </section>

      <section className={styles.section} aria-label="Subtasks">
        <SectionHeader
          variant="phone"
          title="Subtasks"
          sub={subs.length ? `${doneSubs} of ${subs.length}` : undefined}
          className={styles.sectionHead}
        />
        <SubtasksField taskId={task.id} subs={subs} />
      </section>

      <div className={styles.footer}>
        <span className={styles.created}>{createdLabel(task.createdAt, today)}</span>
        <Button
          variant="dangerText"
          size="lg"
          onClick={async () => {
            await deleteTask(task.id);
            onClose();
            showToast('Task deleted', { action: { label: 'Undo', onClick: () => void undo() } });
          }}
        >
          Delete task
        </Button>
      </div>
    </div>
  );
}
