import { type AnyOp, type EntityMap, type EntityName, type HLClock, type PullResponse, type PushResponse } from '@kaam/shared';
import type { Hono } from 'hono';
import { type Server } from './app';
import type { Config } from './config';
import { type Db } from './db';
/** Test helpers: in-memory server, simulated devices and JSON request shortcuts. */
export declare const FIXED_NOW: () => Date;
export declare function testConfig(over?: Partial<Config>): Config;
export interface TestServer extends Server {
    db: Db;
    config: Config;
}
export declare function makeServer(over?: Partial<Config>, now?: () => Date): TestServer;
/** A simulated client device with its own HLC; `at` pins the wall clock. */
export declare class Device {
    readonly id: string;
    private wall;
    readonly clock: HLClock;
    constructor(id: string, wall?: number);
    at(ms: number): this;
    op<E extends EntityName>(entity: E, id: string, kind: 'create' | 'patch' | 'delete', fields?: Partial<Omit<EntityMap[E], 'id' | 'updatedAt' | 'deleted'>>): AnyOp;
}
export declare const json: (body: unknown, init?: RequestInit) => RequestInit;
export declare function push(app: Hono, ops: unknown[]): Promise<PushResponse>;
export declare function pull(app: Hono, cursor?: number): Promise<PullResponse>;
export declare function taskFields(over?: Record<string, unknown>): {
    title: string;
    listId: string;
    dueDate: null;
    dueTime: null;
    repeat: null;
    reminder: null;
    notes: string;
    done: boolean;
    doneAt: null;
    createdAt: string;
    repeatOf: null;
};
