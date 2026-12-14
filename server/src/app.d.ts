import { Hono } from 'hono';
import { type Config } from './config';
import type { Db } from './db';
import { Store } from './store';
export declare const MAX_PUSH_OPS = 500;
export interface AppOptions {
    db: Db;
    config: Config;
    now?: () => Date;
}
export interface Server {
    app: Hono;
    store: Store;
    /** Prune expired rows; index.ts calls this on a timer. */
    maintain: () => void;
}
export declare function createServer({ db, config, now }: AppOptions): Server;
export declare function createApp(opts: AppOptions): Hono;
