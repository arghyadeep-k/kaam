import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

export const ADMIN = 'admin';
export const PASSWORD = 'test-pass-12345';

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => res(port));
    });
    s.on('error', rej);
  });
}

export interface AuthServer {
  url: string;
  name: string;
  stop: () => Promise<void>;
  /** Logs in over the API and returns the task titles of that user. */
  taskTitles: (username: string, password: string) => Promise<string[]>;
}

export interface AuthServerOptions {
  name: string;
  signups: 'open' | 'closed';
  /** KAAM_CORS_ORIGINS. */
  cors?: string;
  /** Create the admin account on start (default true). */
  admin?: boolean;
}

/** A production server (built client from dist-e2e) on its own port and empty database. */
export async function startAuthServer(opts: AuthServerOptions): Promise<AuthServer> {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), 'kaam-auth-e2e-'));
  const env: Record<string, string | undefined> = {
    ...process.env,
    KAAM_DB: join(dir, 'kaam.db'),
    KAAM_SEED: '0',
    KAAM_PORT: String(port),
    KAAM_HOST: '127.0.0.1',
    KAAM_STATIC_DIR: join(root, 'client/dist-e2e'),
    KAAM_SERVER_NAME: opts.name,
    KAAM_SIGNUPS: opts.signups,
    KAAM_CORS_ORIGINS: opts.cors,
  };
  if (opts.admin !== false) {
    env.KAAM_ADMIN_USERNAME = ADMIN;
    env.KAAM_ADMIN_PASSWORD = PASSWORD;
  }
  const child: ChildProcess = spawn('node', [join(root, 'server/dist/index.js')], {
    env,
    stdio: 'ignore',
  });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    url,
    name: opts.name,
    async stop() {
      child.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 100));
      rmSync(dir, { recursive: true, force: true });
    },
    async taskTitles(username, password) {
      const login = await fetch(`${url}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, remember: false }),
      });
      const { token } = (await login.json()) as { token: string };
      const res = await fetch(`${url}/api/tasks?includeDone=1`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      return ((await res.json()) as { title: string }[]).map((t) => t.title);
    },
  };
}
