import { useEffect, useId, useMemo, useRef, useState, type Ref } from 'react';
import {
  describeRepeat,
  dueLabel,
  formatTime,
  parseQuickAdd,
  type ID,
  type ISODate,
} from '@kaam/shared';
import { TextInput } from '../../components';
import { QUICK_ADD_ID } from '../../app/ids';
import { quickAdd, SaveError } from '../../data';
import styles from './QuickAdd.module.css';

export const QUICK_ADD_PLACEHOLDER = 'Add a task. Try: Call plumber fri 9am #home ^Personal';

export interface PreviewToken {
  kind: 'date' | 'time' | 'tag' | 'list' | 'repeat';
  label: string;
}

/** The parsed parts of `text`, as small pill labels. Empty when nothing was recognised. */
export function previewTokens(text: string, today: ISODate): PreviewToken[] {
  if (!text.trim()) return [];
  const p = parseQuickAdd(text, today);
  const out: PreviewToken[] = [];
  if (p.dueDate) out.push({ kind: 'date', label: dueLabel(p.dueDate, null, today) });
  if (p.dueTime) out.push({ kind: 'time', label: formatTime(p.dueTime) });
  for (const t of p.tagNames) out.push({ kind: 'tag', label: `#${t}` });
  if (p.listName) out.push({ kind: 'list', label: p.listName });
  if (p.repeat) out.push({ kind: 'repeat', label: describeRepeat(p.repeat) });
  return out;
}

const KIND_LABEL: Record<PreviewToken['kind'], string> = {
  date: 'Date',
  time: 'Time',
  tag: 'Tag',
  list: 'List',
  repeat: 'Repeats',
};

export interface QuickAddProps {
  today: ISODate;
  inputRef?: Ref<HTMLInputElement>;
  /** Called with the new task's id after it was saved. */
  onAdded?: (id: ID) => void;
}

export function QuickAdd({ today, inputRef, onAdded }: QuickAddProps) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const tokens = useMemo(() => previewTokens(text, today), [text, today]);
  const previewId = useId();
  // Entries wait here while one is being saved, so a fast typist never loses or merges a line.
  const queue = useRef<string[]>([]);
  const running = useRef(false);

  const drain = async () => {
    if (running.current) return;
    running.current = true;
    try {
      for (let sent = queue.current.shift(); sent !== undefined; sent = queue.current.shift()) {
        try {
          const id = await quickAdd(sent);
          if (id) onAddedRef.current?.(id);
        } catch (e) {
          // Put the text back (unless something new is being typed) so nothing typed is lost.
          setText((t) => (t === '' ? sent : t));
          setError(e instanceof SaveError ? e.message : "Couldn't add the task.");
        }
      }
    } finally {
      running.current = false;
    }
  };
  const onAddedRef = useRef(onAdded);
  useEffect(() => {
    onAddedRef.current = onAdded;
  });

  const submit = () => {
    const sent = text;
    if (!sent.trim()) return;
    queue.current.push(sent);
    setError(null);
    // Clear only what was sent; text typed since (not possible before this render) is kept.
    setText((t) => (t === sent ? '' : t));
    void drain();
  };

  return (
    <div className={styles.root}>
      <TextInput
        label="Quick add a task"
        id={QUICK_ADD_ID}
        ref={inputRef}
        value={text}
        placeholder={QUICK_ADD_PLACEHOLDER}
        autoComplete="off"
        aria-describedby={tokens.length ? previewId : undefined}
        onChange={(e) => {
          setText(e.target.value);
          if (error) setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
      {tokens.length > 0 && (
        <ul id={previewId} className={styles.preview} aria-label="Parsed from your text">
          {tokens.map((t, i) => (
            <li key={`${t.kind}-${i}`} className={styles.token}>
              <span className={styles.kind}>{KIND_LABEL[t.kind]}</span>
              {t.label}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <div role="alert" className={styles.error}>
          {error}
        </div>
      )}
    </div>
  );
}
