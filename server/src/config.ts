import { hostname } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '0.1.0';

export interface Config {
  port: number;
  host: string;
  dbPath: string;
  /** Null means no sign-in; only allowed together with `insecureNoAuth`. */
  password: string | null;
  /** KAAM_INSECURE_NO_AUTH=1: the explicit opt-out that lets the server run without a password. */
  insecureNoAuth: boolean;
  /** Hostnames accepted in no-auth mode besides IP literals and localhost (KAAM_ALLOWED_HOSTS). */
  allowedHosts: string[];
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
    insecureNoAuth: env.KAAM_INSECURE_NO_AUTH === '1',
    allowedHosts: (env.KAAM_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase().replace(/\.$/, ''))
      .filter(Boolean),
    serverName: env.KAAM_SERVER_NAME || hostname(),
    seed: env.KAAM_SEED !== '0',
    // The server package is the parent of both src/ (tsx) and dist/ (built).
    staticDir: env.KAAM_STATIC_DIR
      ? resolve(env.KAAM_STATIC_DIR)
      : resolve(here, '..', '..', 'client', 'dist'),
    trustProxy: env.KAAM_TRUST_PROXY === '1',
  };
}

/** Why this config must not start, or null. A password is required unless explicitly waived. */
export function configError(config: Config): string | null {
  if (config.password || config.insecureNoAuth) return null;
  return (
    'KAAM_PASSWORD is not set. Set a password, or set KAAM_INSECURE_NO_AUTH=1 to run with no ' +
    'sign-in (anyone who can reach this server can read and change every task).'
  );
}

/** Hostnames accepted in no-auth mode: the configured list plus this machine's own names. */
export function noAuthHosts(config: Config): Set<string> {
  const own = hostname().toLowerCase().replace(/\.$/, '');
  const base = own.replace(/\.local$/, '');
  return new Set([...config.allowedHosts, own, base, `${base}.local`]);
}
