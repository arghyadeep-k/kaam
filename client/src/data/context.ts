import { createContext, useContext } from 'react';
import type { SyncEngine } from './sync';
import type { DataStore } from './store';

export interface DataContextValue {
  store: DataStore;
  /** null in tests and in tabs that never sync. */
  engine: SyncEngine | null;
}

export const DataContext = createContext<DataContextValue | null>(null);

export function useData(): DataContextValue {
  const v = useContext(DataContext);
  if (!v) throw new Error('Data hooks must be used inside <DataProvider>');
  return v;
}

export function useOptionalData(): DataContextValue | null {
  return useContext(DataContext);
}
