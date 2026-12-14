import Database from 'better-sqlite3';
export type Db = Database.Database;
/** Forward-only migrations. Never edit a shipped one; append a new entry. */
export declare const MIGRATIONS: {
    version: number;
    sql: string;
}[];
export declare function migrate(db: Db): number;
export declare function openDb(path: string): Db;
