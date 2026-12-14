import type { DataStore } from './store';

let current: DataStore | null = null;

export function setStore(s: DataStore | null): void {
  current = s;
}

export function getStore(): DataStore {
  if (!current) throw new Error('The data store is not ready yet');
  return current;
}

export function peekStore(): DataStore | null {
  return current;
}
