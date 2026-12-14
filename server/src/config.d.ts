export declare const VERSION = "0.1.0";
export interface Config {
    port: number;
    host: string;
    dbPath: string;
    /** Unset means the API is open. */
    password: string | null;
    serverName: string;
    seed: boolean;
    /** Absolute directory with the built client, or null to serve no static files. */
    staticDir: string | null;
    /** Trust X-Forwarded-For for the login rate limit (only behind a reverse proxy). */
    trustProxy: boolean;
}
export declare function loadConfig(env?: Record<string, string | undefined>): Config;
