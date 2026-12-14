import { type Store } from './store';
/** Create the design's sample lists, tags and tasks. Goes through applyOps, so it syncs normally. */
export declare function seed(store: Store): void;
export declare function seedIfEmpty(store: Store): boolean;
