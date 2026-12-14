import type { DataStore } from './store';
import type { SyncEngine } from './sync';

let current: DataStore | null = null;
let engine: SyncEngine | null = null;

export function setStore(s: DataStore | null): void {
  current = s;
}

export function getStore(): DataStore {
  if (!current) throw new Error('The data store is not ready yet');
  return current;
}

export function setEngine(e: SyncEngine | null): void {
  engine = e;
}

export function getEngine(): SyncEngine | null {
  return engine;
}
