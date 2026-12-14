import { useSyncExternalStore } from 'react';
import type { ID, TaskView } from '@kaam/shared';
import { allViews, useData } from '../../data';

/** One task with its list, tags and subtasks. The object is stable until something it shows changes. */
export function useTaskView(id: ID | null | undefined): TaskView | undefined {
  const { store } = useData();
  const get = () => (id ? allViews(store.getDataset()).find((v) => v.task.id === id) : undefined);
  return useSyncExternalStore(store.subscribe, get, get);
}
