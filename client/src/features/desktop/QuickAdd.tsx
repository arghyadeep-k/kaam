import { useId, useMemo, useState, type Ref } from 'react';
import {
  describeRepeat,
  dueLabel,
  formatTime,
  parseQuickAdd,
  type ID,
  type ISODate,
} from '@kaam/shared';
import { TextInput } from '../../components';
import { QUICK_ADD_ID } from './ids';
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
  const [busy, setBusy] = useState(false);
  const tokens = useMemo(() => previewTokens(text, today), [text, today]);
  const previewId = useId();

  const submit = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    try {
      const id = await quickAdd(text);
      if (id) {
        setText('');
        setError(null);
        onAdded?.(id);
      }
    } catch (e) {
      // Keep the text so nothing typed is lost.
      setError(e instanceof SaveError ? e.message : "Couldn't add the task.");
    } finally {
      setBusy(false);
    }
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
            void submit();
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
