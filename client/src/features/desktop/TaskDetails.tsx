import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  INBOX_LIST_ID,
  createdLabel,
  describeRepeat,
  dueLong,
  reminderLabel,
  type ID,
  type ISODate,
  type RepeatRule,
  type Subtask,
  type TaskView,
} from '@kaam/shared';
import { Button, Checkbox, Icon, IconButton, cx } from '../../components';
import {
  addSubtask,
  addTag,
  deleteSubtask,
  removeTag,
  setSubtaskDone,
  updateSubtask,
  updateTask,
  useLists,
  useTags,
} from '../../data';
import { useDraft, useTaskActions } from './hooks';
import { renderMarkdown } from './markdown';
import { useShortcut } from './shortcuts';
import styles from './TaskDetails.module.css';

export const NOTES_PLACEHOLDER = 'Add notes, links or a checklist. Markdown supported.';
export const NOTES_DEBOUNCE_MS = 600;

type RepeatChoice = 'none' | 'day' | 'week' | '2weeks' | 'month' | 'monthlyOn' | 'custom';

/** Maps a stored rule to the preset it equals, or 'custom'. */
export function repeatChoice(rule: RepeatRule | null): RepeatChoice {
  if (!rule) return 'none';
  if (rule.kind === 'monthlyOn') return 'monthlyOn';
  if (rule.kind === 'days' && rule.every === 1) return 'day';
  if (rule.kind === 'weeks' && rule.every === 1) return 'week';
  if (rule.kind === 'weeks' && rule.every === 2) return '2weeks';
  if (rule.kind === 'months' && rule.every === 1 && rule.anchorDay === undefined) return 'month';
  return 'custom';
}

export function ruleFor(choice: RepeatChoice, dueDay: number, current: RepeatRule | null) {
  switch (choice) {
    case 'none':
      return null;
    case 'day':
      return { kind: 'days', every: 1 } as const;
    case 'week':
      return { kind: 'weeks', every: 1 } as const;
    case '2weeks':
      return { kind: 'weeks', every: 2 } as const;
    case 'month':
      return { kind: 'months', every: 1 } as const;
    case 'monthlyOn':
      return current?.kind === 'monthlyOn'
        ? current
        : ({ kind: 'monthlyOn', day: dueDay } as const);
    case 'custom':
      return current && repeatChoice(current) === 'custom'
        ? current
        : ({ kind: 'days', every: 2 } as const);
  }
}

export interface TaskDetailsProps {
  view: TaskView;
  today: ISODate;
  onClose: () => void;
}

export function TaskDetails({ view, today, onClose }: TaskDetailsProps) {
  const { task } = view;
  const actions = useTaskActions();
  const [editingTitle, setEditingTitle] = useState(false);
  useShortcut('edit', () => setEditingTitle(true));

  return (
    <>
      <div className={styles.head}>
        <span className={styles.eyebrow}>Task details</span>
        <IconButton aria-label="Close details" onClick={onClose}>
          <Icon name="x" size={18} />
        </IconButton>
      </div>

      <div className={styles.titleRow}>
        <Checkbox
          size="lg"
          className={styles.titleCheck}
          checked={task.done}
          aria-label={task.done ? 'Mark not done' : 'Mark done'}
          onCheckedChange={(v) => actions.toggle(task.id, v)}
        />
        <h2 className={styles.title}>
          <TitleField
            key={task.id}
            id={task.id}
            title={task.title}
            done={task.done}
            editing={editingTitle}
            setEditing={setEditingTitle}
          />
        </h2>
      </div>

      <dl className={styles.dl}>
        <ListRow view={view} />
        <DueRow view={view} today={today} />
        <RepeatRow view={view} today={today} />
        <ReminderRow view={view} today={today} />
      </dl>

      <TagsSection view={view} />
      <NotesSection key={task.id} id={task.id} notes={task.notes} />
      <SubtasksSection taskId={task.id} subtasks={view.subtasks} />

      <div className={styles.foot}>
        <span>{createdLabel(task.createdAt, today)}</span>
        <Button
          variant="dangerText"
          size="sm"
          onClick={() => {
            void actions.remove(task.id, task.title).then((gone) => gone && onClose());
          }}
        >
          Delete
        </Button>
      </div>
    </>
  );
}

function TitleField({
  id,
  title,
  done,
  editing,
  setEditing,
}: {
  id: ID;
  title: string;
  done: boolean;
  editing: boolean;
  setEditing: (v: boolean) => void;
}) {
  const { guard } = useTaskActions();
  const [text, setText] = useState(title);
  const ref = useRef<HTMLInputElement>(null);
  const cancelled = useRef(false);
  useEffect(() => {
    if (editing) {
      cancelled.current = false;
      ref.current?.focus();
      ref.current?.select();
    }
  }, [editing]);

  const save = () => {
    if (cancelled.current) return;
    const next = text.trim();
    setEditing(false);
    if (next && next !== title) void guard(updateTask(id, { title: next }));
  };

  if (editing) {
    return (
      <input
        ref={ref}
        className={styles.titleInput}
        aria-label="Task title"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelled.current = true;
            setText(title);
            setEditing(false);
          }
        }}
      />
    );
  }
  return (
    <button
      type="button"
      className={cx(styles.titleBtn, done && styles.titleDone)}
      onClick={() => {
        setText(title);
        setEditing(true);
      }}
      aria-label={`Edit title: ${title}`}
    >
      {title}
    </button>
  );
}

function Row({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <>
      <dt className={styles.dt}>{htmlFor ? <label htmlFor={htmlFor}>{label}</label> : label}</dt>
      <dd className={styles.dd}>{children}</dd>
    </>
  );
}

function ListRow({ view }: { view: TaskView }) {
  const lists = useLists();
  const { guard } = useTaskActions();
  const id = useId();
  const current = view.list?.id ?? INBOX_LIST_ID;
  return (
    <Row label="List" htmlFor={id}>
      <select
        id={id}
        className={cx(styles.field, styles.select)}
        value={current}
        onChange={(e) => void guard(updateTask(view.task.id, { listId: e.target.value }))}
      >
        {lists.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
    </Row>
  );
}

function DueRow({ view, today }: { view: TaskView; today: ISODate }) {
  const { task } = view;
  const { guard } = useTaskActions();
  const dateId = useId();
  const date = useDraft(
    task.dueDate ?? '',
    (v) => guard(updateTask(task.id, { dueDate: v || null })),
    {
      commitOnChange: true,
    },
  );
  const time = useDraft(
    task.dueTime ?? '',
    (v) => guard(updateTask(task.id, { dueTime: v || null })),
    { commitOnChange: true },
  );
  return (
    <Row label="Due" htmlFor={dateId}>
      <span>{dueLong(task.dueDate, task.dueTime, today)}</span>
      <span className={styles.inputs}>
        <input
          id={dateId}
          type="date"
          className={styles.field}
          value={date.value}
          onFocus={date.onFocus}
          onBlur={date.onBlur}
          onChange={(e) => date.onChange(e.target.value)}
        />
        <input
          type="time"
          aria-label="Due time"
          className={styles.field}
          value={time.value}
          disabled={!task.dueDate && !time.value}
          onFocus={time.onFocus}
          onBlur={time.onBlur}
          onChange={(e) => time.onChange(e.target.value)}
        />
        {(task.dueDate || task.dueTime) && (
          <button
            type="button"
            className={styles.textBtn}
            onClick={() => void guard(updateTask(task.id, { dueDate: null, dueTime: null }))}
          >
            Clear
          </button>
        )}
      </span>
    </Row>
  );
}

function RepeatRow({ view, today }: { view: TaskView; today: ISODate }) {
  const { task } = view;
  const { guard } = useTaskActions();
  const id = useId();
  const [customOpen, setCustomOpen] = useState(false);
  const choice: RepeatChoice = customOpen ? 'custom' : repeatChoice(task.repeat);
  const dueDay = Number((task.dueDate ?? today).slice(8, 10));
  const monthlyLabel = describeRepeat({
    kind: 'monthlyOn',
    day: task.repeat?.kind === 'monthlyOn' ? task.repeat.day : dueDay,
  });

  const apply = (rule: RepeatRule | null) => {
    // A repeat needs a date to repeat from.
    const patch = rule && !task.dueDate ? { repeat: rule, dueDate: today } : { repeat: rule };
    void guard(updateTask(task.id, patch));
  };

  const rule = task.repeat;
  const custom = rule && rule.kind !== 'monthlyOn' ? rule : null;
  return (
    <Row label="Repeat" htmlFor={id}>
      <select
        id={id}
        className={cx(styles.field, styles.select)}
        value={choice}
        onChange={(e) => {
          const next = e.target.value as RepeatChoice;
          setCustomOpen(next === 'custom');
          apply(ruleFor(next, dueDay, task.repeat));
        }}
      >
        <option value="none">Does not repeat</option>
        <option value="day">Every day</option>
        <option value="week">Every week</option>
        <option value="2weeks">Every 2 weeks</option>
        <option value="month">Every month</option>
        <option value="monthlyOn">{monthlyLabel}</option>
        <option value="custom">{custom ? describeRepeat(custom) : 'Custom…'}</option>
      </select>
      {choice === 'custom' && custom && <CustomRepeat rule={custom} onChange={apply} />}
    </Row>
  );
}

function CustomRepeat({
  rule,
  onChange,
}: {
  rule: Exclude<RepeatRule, { kind: 'monthlyOn' }>;
  onChange: (r: RepeatRule) => void;
}) {
  // What is being typed; null shows the stored value.
  const [typed, setTyped] = useState<string | null>(null);
  const n = typed ?? String(rule.every);
  const commitN = (v: string) => {
    setTyped(v);
    const every = Math.floor(Number(v));
    if (Number.isFinite(every) && every >= 1 && every <= 999 && every !== rule.every) {
      onChange({ ...rule, every });
    }
  };
  return (
    <span className={styles.inputs}>
      <span className={styles.every}>Every</span>
      <input
        type="number"
        min={1}
        max={999}
        aria-label="Repeat every"
        className={cx(styles.field, styles.num)}
        value={n}
        onChange={(e) => commitN(e.target.value)}
        onBlur={() => setTyped(null)}
      />
      <select
        aria-label="Repeat unit"
        className={cx(styles.field, styles.select)}
        value={rule.kind}
        onChange={(e) =>
          onChange({ kind: e.target.value as 'days' | 'weeks' | 'months', every: rule.every })
        }
      >
        <option value="days">days</option>
        <option value="weeks">weeks</option>
        <option value="months">months</option>
      </select>
    </span>
  );
}

function ReminderRow({ view, today }: { view: TaskView; today: ISODate }) {
  const { task } = view;
  const { guard } = useTaskActions();
  const id = useId();
  const draft = useDraft(
    task.reminder?.slice(0, 16) ?? '',
    (v) => guard(updateTask(task.id, { reminder: v || null })),
    { commitOnChange: true },
  );
  return (
    <Row label="Reminder" htmlFor={id}>
      <span>{reminderLabel(task.reminder, today)}</span>
      <span className={styles.inputs}>
        <input
          id={id}
          type="datetime-local"
          className={cx(styles.field, styles.wide)}
          value={draft.value}
          onFocus={draft.onFocus}
          onBlur={draft.onBlur}
          onChange={(e) => draft.onChange(e.target.value)}
        />
        {task.reminder && (
          <button
            type="button"
            className={styles.textBtn}
            onClick={() => void guard(updateTask(task.id, { reminder: null }))}
          >
            Clear
          </button>
        )}
      </span>
    </Row>
  );
}

function TagsSection({ view }: { view: TaskView }) {
  const { task } = view;
  const { guard } = useTaskActions();
  const allTags = useTags();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const listId = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (adding) ref.current?.focus();
  }, [adding]);
  const suggestions = useMemo(
    () => allTags.filter((t) => !view.tagIds.includes(t.id)),
    [allTags, view.tagIds],
  );
  const close = () => {
    setAdding(false);
    setText('');
  };
  return (
    <div className={styles.section}>
      <h3 className={styles.h3}>Tags</h3>
      <div className={styles.tags}>
        {view.tags.map((t) => (
          <span key={t.id} className={styles.tag}>
            <span aria-hidden="true" className={styles.tagDot} style={{ background: t.color }} />#
            {t.name}
            <button
              type="button"
              className={styles.tagX}
              aria-label={`Remove tag ${t.name}`}
              onClick={() => void guard(removeTag(task.id, t.id))}
            >
              <Icon name="x" size={12} strokeWidth={2.25} />
            </button>
          </span>
        ))}
        {adding ? (
          <>
            <input
              ref={ref}
              className={styles.tagInput}
              aria-label="New tag name"
              list={listId}
              value={text}
              placeholder="tag name"
              onChange={(e) => setText(e.target.value)}
              onBlur={close}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const name = text.trim();
                  if (name) void guard(addTag(task.id, name));
                  close();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  close();
                }
              }}
            />
            <datalist id={listId}>
              {suggestions.map((t) => (
                <option key={t.id} value={t.name} />
              ))}
            </datalist>
          </>
        ) : (
          <button type="button" className={styles.addTag} onClick={() => setAdding(true)}>
            + Add tag
          </button>
        )}
      </div>
    </div>
  );
}

function NotesSection({ id, notes }: { id: ID; notes: string }) {
  const { guard } = useTaskActions();
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const draft = useDraft(notes, (v) => guard(updateTask(id, { notes: v })), {
    debounceMs: NOTES_DEBOUNCE_MS,
  });
  const html = useMemo(() => renderMarkdown(notes), [notes]);
  // Grow with the text so switching to the rendered view does not shift what is below.
  useEffect(() => {
    const el = ref.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + 2}px`;
    }
  }, [draft.value, editing]);
  useEffect(() => {
    if (editing) {
      const el = ref.current;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }
  }, [editing]);
  const labelId = useId();

  return (
    <div className={styles.section}>
      <div className={styles.notesHead}>
        <h3 className={styles.h3} id={labelId}>
          Notes
        </h3>
        {!editing && notes && (
          <button type="button" className={styles.editLink} onClick={() => setEditing(true)}>
            Edit notes
          </button>
        )}
      </div>
      {editing ? (
        <textarea
          ref={ref}
          className={cx(styles.notes, styles.notesInput)}
          aria-labelledby={labelId}
          placeholder={NOTES_PLACEHOLDER}
          rows={1}
          value={draft.value}
          onFocus={draft.onFocus}
          onChange={(e) => draft.onChange(e.target.value)}
          onBlur={() => {
            draft.onBlur();
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              e.currentTarget.blur();
            }
          }}
        />
      ) : notes ? (
        // Links inside stay usable; any other click starts editing.
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
        <div
          className={cx(styles.notes, styles.rendered)}
          data-testid="notes-rendered"
          onClick={(e) => {
            if (!(e.target as HTMLElement).closest('a')) setEditing(true);
          }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <button
          type="button"
          className={cx(styles.notes, styles.placeholder)}
          aria-labelledby={labelId}
          onClick={() => setEditing(true)}
        >
          {NOTES_PLACEHOLDER}
        </button>
      )}
    </div>
  );
}

function SubtasksSection({ taskId, subtasks }: { taskId: ID; subtasks: Subtask[] }) {
  const { guard } = useTaskActions();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  const skip = useRef(false);
  useEffect(() => {
    if (adding) {
      skip.current = false;
      ref.current?.focus();
    }
  }, [adding]);
  const done = subtasks.filter((s) => s.done).length;
  const add = () => {
    if (skip.current) return;
    const t = text.trim();
    if (t) void guard(addSubtask(taskId, t));
    setText('');
  };
  return (
    <div className={cx(styles.section, styles.subs)}>
      <h3 className={styles.h3}>
        Subtasks{' '}
        {subtasks.length > 0 && (
          <span className={styles.count}>
            {done} of {subtasks.length}
          </span>
        )}
      </h3>
      <ul className={styles.subList}>
        {subtasks.map((s) => (
          <SubtaskItem key={s.id} sub={s} />
        ))}
      </ul>
      {adding ? (
        <input
          ref={ref}
          className={styles.subInput}
          aria-label="New subtask"
          placeholder="Subtask title"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => {
            add();
            setAdding(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              skip.current = true;
              setText('');
              setAdding(false);
            }
          }}
        />
      ) : (
        <button type="button" className={styles.addSub} onClick={() => setAdding(true)}>
          + Add subtask
        </button>
      )}
    </div>
  );
}

function SubtaskItem({ sub }: { sub: Subtask }) {
  const { guard } = useTaskActions();
  const [editing, setEditing] = useState(false);
  const draft = useDraft(sub.title, (v) => {
    const t = v.trim();
    if (t && t !== sub.title) return guard(updateSubtask(sub.id, { title: t }));
  });
  return (
    <li className={cx(styles.sub, sub.done && styles.subDone)}>
      <Checkbox
        size="sm"
        checked={sub.done}
        aria-label={`${sub.done ? 'Mark not done' : 'Mark done'}: ${sub.title}`}
        onCheckedChange={(v) => void guard(setSubtaskDone(sub.id, v))}
      />
      {editing ? (
        <input
          className={styles.subInput}
          aria-label="Subtask title"
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          value={draft.value}
          onFocus={draft.onFocus}
          onChange={(e) => draft.onChange(e.target.value)}
          onBlur={() => {
            draft.onBlur();
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            if (e.key === 'Escape') {
              e.stopPropagation();
              draft.onChange(sub.title);
              e.currentTarget.blur();
            }
          }}
        />
      ) : (
        <button
          type="button"
          className={styles.subTitle}
          aria-label={`Rename subtask: ${sub.title}`}
          onClick={() => setEditing(true)}
        >
          {sub.title}
        </button>
      )}
      <IconButton
        size={28}
        tone="muted"
        className={styles.subDelete}
        aria-label={`Delete subtask: ${sub.title}`}
        onClick={() => void guard(deleteSubtask(sub.id))}
      >
        <Icon name="x" size={14} strokeWidth={2} />
      </IconButton>
    </li>
  );
}
