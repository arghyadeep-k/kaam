import { hostname } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.1.0';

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

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const here = dirname(fileURLToPath(import.meta.url));
  const port = Number(env.KAAM_PORT ?? env.PORT ?? 8787);
  return {
    port: Number.isInteger(port) && port >= 0 ? port : 8787,
    host: env.KAAM_HOST || '0.0.0.0',
    dbPath: env.KAAM_DB || './data/kaam.db',
    password: env.KAAM_PASSWORD ? env.KAAM_PASSWORD : null,
    serverName: env.KAAM_SERVER_NAME || hostname(),
    seed: env.KAAM_SEED !== '0',
    // The server package is the parent of both src/ (tsx) and dist/ (built).
    staticDir: env.KAAM_STATIC_DIR
      ? resolve(env.KAAM_STATIC_DIR)
      : resolve(here, '..', '..', 'client', 'dist'),
    trustProxy: env.KAAM_TRUST_PROXY === '1',
  };
}
