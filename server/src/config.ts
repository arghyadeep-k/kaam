import { hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeUsername, passwordProblem, usernameProblem } from '@kaam/shared';

export const VERSION = '0.1.0';
/** The oldest client this server still speaks to; reported by /api/auth/server-info. */
export const MIN_CLIENT_VERSION = '0.1.0';

export interface Config {
  port: number;
  host: string;
  /** The auth database. */
  dbPath: string;
  /** Directory of the per-user databases (`<dir of dbPath>/users`). */
  usersDir: string;
  /** Bootstrap admin, used only when the server has no accounts at all. */
  adminUsername: string | null;
  adminPassword: string | null;
  /** Which environment variables the admin values came from, for error messages. */
  adminUsernameVar: string;
  adminPasswordVar: string;
  signups: 'open' | 'closed';
  /** Web origins other than this server's own that may call /api (KAAM_CORS_ORIGINS). */
  corsOrigins: string[] | '*';
  serverName: string;
  /** Seed the sample tasks into each NEW account. */
  seed: boolean;
  /** Absolute directory with the built client, or null to serve no static files. */
  staticDir: string | null;
  /** Trust X-Forwarded-For for the rate limits (only behind a reverse proxy). */
  trustProxy: boolean;
  /** Startup notes about deprecated settings, for the caller to print. */
  warnings: string[];
}

function parseCors(raw: string | undefined): string[] | '*' {
  const items = (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (items.includes('*')) return '*';
  return items.map((s) => s.toLowerCase().replace(/\/+$/, ''));
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const here = dirname(fileURLToPath(import.meta.url));
  const port = Number(env.KAAM_PORT ?? env.PORT ?? 8787);
  const dbPath = env.KAAM_DB || './data/kaam.db';
  const warnings: string[] = [];

  let adminUsername = env.KAAM_ADMIN_USERNAME?.trim() || null;
  let adminPassword = env.KAAM_ADMIN_PASSWORD || null;
  let adminUsernameVar = 'KAAM_ADMIN_USERNAME';
  let adminPasswordVar = 'KAAM_ADMIN_PASSWORD';
  if (env.KAAM_PASSWORD) {
    warnings.push(
      'KAAM_PASSWORD is deprecated: use KAAM_ADMIN_USERNAME and KAAM_ADMIN_PASSWORD. ' +
        'When the admin settings are needed (no accounts yet, or a migration), it is used as the admin password' +
        (adminUsername ? '.' : ' of an account named "admin".'),
    );
    if (!adminPassword) {
      adminPassword = env.KAAM_PASSWORD;
      adminPasswordVar = 'KAAM_PASSWORD';
      if (adminUsername === null) {
        adminUsername = 'admin';
        adminUsernameVar = 'the default admin username "admin"';
      }
    }
  }
  for (const gone of ['KAAM_INSECURE_NO_AUTH', 'KAAM_ALLOWED_HOSTS']) {
    if (env[gone]) warnings.push(`${gone} is no longer used: accounts are always required.`);
  }

  return {
    port: Number.isInteger(port) && port >= 0 ? port : 8787,
    host: env.KAAM_HOST || '0.0.0.0',
    dbPath,
    usersDir: join(dirname(resolve(dbPath)), 'users'),
    adminUsername: adminUsername === null ? null : normalizeUsername(adminUsername),
    adminPassword,
    adminUsernameVar,
    adminPasswordVar,
    signups: env.KAAM_SIGNUPS === 'open' ? 'open' : 'closed',
    corsOrigins: parseCors(env.KAAM_CORS_ORIGINS),
    serverName: env.KAAM_SERVER_NAME || hostname(),
    seed: env.KAAM_SEED === '1',
    // The server package is the parent of both src/ (tsx) and dist/ (built).
    staticDir: env.KAAM_STATIC_DIR
      ? resolve(env.KAAM_STATIC_DIR)
      : resolve(here, '..', '..', 'client', 'dist'),
    trustProxy: env.KAAM_TRUST_PROXY === '1',
    warnings,
  };
}

/**
 * What is wrong with the bootstrap admin settings, or null when they are unset or fine. The caller
 * checks this only when the settings will actually be used (the server has no accounts, or an old
 * single-user database is waiting to be migrated); with accounts in place they are ignored.
 */
export function adminConfigProblem(config: Config): string | null {
  const { adminUsername: u, adminPassword: p } = config;
  if (u === null && p === null) return null;
  if (u === null || p === null) {
    return 'Set both KAAM_ADMIN_USERNAME and KAAM_ADMIN_PASSWORD, or neither.';
  }
  const badUser = usernameProblem(u);
  if (badUser) return `${config.adminUsernameVar} is not a valid username: ${badUser}`;
  const badPass = passwordProblem(p, u);
  if (badPass) {
    return (
      `${config.adminPasswordVar} is not a valid admin password: ${badPass} ` +
      'Set KAAM_ADMIN_USERNAME and KAAM_ADMIN_PASSWORD (12 or more characters) to a password you choose.'
    );
  }
  return null;
}
