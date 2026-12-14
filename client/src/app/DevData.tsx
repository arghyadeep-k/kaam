import { useState } from 'react';
import {
  createTask,
  deleteTask,
  quickAdd,
  setDone,
  undo,
  updateTask,
  useData,
  useSyncActions,
  useSyncStatus,
  useTaskViews,
  useToday,
} from '../data';
import { DEFAULT_FILTER } from '@kaam/shared';
import { SyncStatus } from './SyncStatus';

const ALL = { ...DEFAULT_FILTER, showDone: true };

/** Test-only page that drives the data API. Only routed in dev and in the e2e build. */
export function DevData() {
  const today = useToday();
  const views = useTaskViews(ALL, today);
  const status = useSyncStatus();
  const { store } = useData();
  const { syncNow } = useSyncActions();
  const [text, setText] = useState('');
  const [repeatTitle, setRepeatTitle] = useState('');

  return (
    <main style={{ padding: 16, maxWidth: 760, margin: '0 auto' }}>
      <h1>Data</h1>
      <p>
        <SyncStatus />
      </p>
      <p>
        pending: <output data-testid="pending">{status.pending}</output> · state:{' '}
        <output data-testid="state">{status.state}</output> · issues:{' '}
        <output data-testid="issues">{status.issues.length}</output> · device:{' '}
        <output data-testid="device">{store.deviceId}</output>
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const t = text;
          setText('');
          void quickAdd(t);
        }}
      >
        <label>
          Quick add
          <input
            data-testid="quick-add-input"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <button type="submit" data-testid="quick-add-submit">
          Add
        </button>
      </form>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void createTask({
            title: repeatTitle,
            dueDate: today,
            repeat: { kind: 'days', every: 1 },
          }).then(() => setRepeatTitle(''));
        }}
      >
        <label>
          Repeating daily task
          <input
            data-testid="repeat-input"
            value={repeatTitle}
            onChange={(e) => setRepeatTitle(e.target.value)}
          />
        </label>
        <button type="submit" data-testid="repeat-submit">
          Add repeating
        </button>
      </form>
      <button type="button" data-testid="undo" onClick={() => void undo()}>
        Undo
      </button>{' '}
      <button type="button" data-testid="sync-now" onClick={() => void syncNow()}>
        Sync now
      </button>
      <ul style={{ listStyle: 'none', padding: 0 }}>
        {views.map((v) => (
          <TaskRow key={v.task.id} id={v.task.id} />
        ))}
      </ul>
    </main>
  );
}

function TaskRow({ id }: { id: string }) {
  const today = useToday();
  const v = useTaskViews(ALL, today).find((x) => x.task.id === id);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  if (!v) return null;
  const t = v.task;
  return (
    <li data-testid="task" data-id={t.id} data-done={t.done} style={{ margin: '8px 0' }}>
      <input
        type="checkbox"
        aria-label={`Done: ${t.title}`}
        data-testid="toggle-done"
        checked={t.done}
        onChange={(e) => void setDone(t.id, e.target.checked)}
      />{' '}
      <span data-testid="task-title">{t.title}</span>{' '}
      <span data-testid="task-due">{t.dueDate ?? ''}</span>{' '}
      <span data-testid="task-tags">{v.tags.map((x) => x.name).join(',')}</span>{' '}
      <span data-testid="task-list">{v.list?.name}</span>{' '}
      <input
        aria-label={`Rename ${t.title}`}
        data-testid="rename-input"
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <button
        type="button"
        data-testid="rename"
        onClick={() => {
          const next = title;
          setTitle('');
          void updateTask(t.id, { title: next });
        }}
      >
        Rename
      </button>
      <input
        type="date"
        aria-label={`Due date ${t.title}`}
        data-testid="due-input"
        value={due}
        onChange={(e) => setDue(e.target.value)}
      />
      <button
        type="button"
        data-testid="set-due"
        onClick={() => void updateTask(t.id, { dueDate: due || null })}
      >
        Set due
      </button>
      <button type="button" data-testid="delete" onClick={() => void deleteTask(t.id)}>
        Delete
      </button>
    </li>
  );
}
