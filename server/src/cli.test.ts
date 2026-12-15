import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuthResult } from '@kaam/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createServer } from './app';
import { openAuthDb } from './authdb';
import { createHasher } from './passwords';
import { json, testConfig, TEST_PARAMS } from './testkit';
import { UserStores } from './userstores';

/**
 * The CLI is run as a separate process (through tsx, so no build is needed) against the same
 * database files that an in-process server has open, which is how it is used in production.
 */
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'kaam-cli-'));
const dbPath = join(dir, 'kaam.db');
const usersDir = join(dir, 'users');
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function cli(args: string[], stdin = '') {
  const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], {
    cwd: serverDir,
    input: stdin,
    encoding: 'utf8',
    env: { ...process.env, KAAM_DB: dbPath, KAAM_SEED: '0' },
    timeout: 30_000,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe('command line', () => {
  const authDb = openAuthDb(dbPath);
  const stores = new UserStores({ dir: usersDir });
  const server = createServer({
    authDb,
    config: testConfig({ usersDir }),
    stores,
    hasher: createHasher(TEST_PARAMS),
  });
  const login = async (username: string, password: string) =>
    server.app.request('/api/auth/login', json({ username, password }));
  const as = (token: string) => ({ headers: { authorization: `Bearer ${token}` } });
  afterAll(() => {
    stores.closeAll();
    authDb.close();
  });

  const PW1 = 'first long password';
  const PW2 = 'second long password';
  let token = '';

  it('prints usage and rejects unknown commands', () => {
    expect(cli(['--help']).out).toMatch(/user add/);
    const bad = cli(['frobnicate']);
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/unknown command/);
  });

  it('user add reads the password from stdin and the account can sign in at once', async () => {
    const r = cli(['user', 'add', 'Alice', '--admin', '--name', 'Alice A.'], `${PW1}\n`);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/Created admin user alice/);
    const res = await login('alice', PW1);
    expect(res.status).toBe(200);
    const out = (await res.json()) as AuthResult;
    expect(out.user).toMatchObject({ username: 'alice', name: 'Alice A.', admin: true });
    token = out.token;
    expect((await server.app.request('/api/tasks', as(token))).status).toBe(200);
    // Their own database file exists, and the running server can read what the CLI created.
    expect(readdirSync(usersDir)).toContain(`${out.user.id}.db`);
    expect((await server.app.request('/api/sync', as(token))).status).toBe(200);
  });

  it('user add refuses duplicates, bad usernames and weak passwords', () => {
    expect(cli(['user', 'add', 'alice'], `${PW1}\n`)).toMatchObject({ code: 1 });
    expect(cli(['user', 'add', 'alice'], `${PW1}\n`).err).toMatch(/already exists/);
    expect(cli(['user', 'add', '-x'], `${PW1}\n`).err).toMatch(/Username/);
    expect(cli(['user', 'add', 'bobby'], 'short\n').err).toMatch(/12 or more/);
    expect(cli(['user', 'add', 'bobby'], 'bobby\n').err).toMatch(/12 or more/);
    expect(cli(['user', 'add'], PW1).err).toMatch(/Username/);
    expect(cli(['user', 'list']).out).not.toMatch(/bobby/);
  });

  it('user list shows accounts, roles, state and live sessions', async () => {
    cli(['user', 'add', 'bobby'], `${PW1}\n`);
    const r = cli(['user', 'list']);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/alice\s+admin\s+active\s+1 session/);
    expect(r.out).toMatch(/bobby\s+user\s+active\s+0 sessions/);
  });

  it('reset-password changes the password and signs the user out everywhere', async () => {
    const r = cli(['user', 'reset-password', 'ALICE'], `${PW2}\n`);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/1 session\(s\) signed out/);
    expect((await server.app.request('/api/tasks', as(token))).status).toBe(401);
    expect((await login('alice', PW1)).status).toBe(401);
    const ok = await login('alice', PW2);
    expect(ok.status).toBe(200);
    token = ((await ok.json()) as AuthResult).token;
    expect(cli(['user', 'reset-password', 'nobody'], `${PW2}\n`).err).toMatch(/no such user/);
  });

  it('disable refuses logins and kills sessions; enable brings the account back', async () => {
    expect(cli(['user', 'disable', 'alice']).code).toBe(0);
    expect((await login('alice', PW2)).status).toBe(401);
    expect((await server.app.request('/api/tasks', as(token))).status).toBe(401);
    expect(cli(['user', 'list']).out).toMatch(/alice\s+admin\s+disabled/);
    expect(cli(['user', 'enable', 'alice']).code).toBe(0);
    const ok = await login('alice', PW2);
    expect(ok.status).toBe(200);
    token = ((await ok.json()) as AuthResult).token;
  });

  it('sessions revoke signs a user out of everything', async () => {
    const second = ((await (await login('alice', PW2)).json()) as AuthResult).token;
    const r = cli(['sessions', 'revoke', 'alice']);
    expect(r.out).toMatch(/out of 2 session/);
    for (const t of [token, second]) {
      expect((await server.app.request('/api/tasks', as(t))).status).toBe(401);
    }
    expect((await login('alice', PW2)).status).toBe(200); // the password still works
  });

  it('delete needs --yes when not on a terminal, then removes the account and its file', async () => {
    const id = (
      authDb.prepare("SELECT id FROM users WHERE username = 'bobby'").get() as { id: string }
    ).id;
    const file = join(usersDir, `${id}.db`);
    expect(existsSync(file)).toBe(true);
    const refused = cli(['user', 'delete', 'bobby']);
    expect(refused.code).toBe(1);
    expect(refused.err).toMatch(/--yes/);
    expect(existsSync(file)).toBe(true);

    const r = cli(['user', 'delete', 'bobby', '--yes']);
    expect(r.code).toBe(0);
    expect(existsSync(file)).toBe(false);
    expect(readdirSync(usersDir).filter((f) => f.startsWith(id))).toEqual([]);
    expect((await login('bobby', PW1)).status).toBe(401);
    expect(cli(['user', 'list']).out).not.toMatch(/bobby/);
    expect(cli(['user', 'delete', 'bobby', '--yes']).err).toMatch(/no such user/);
  });

  it('explains a single-user database instead of corrupting it', () => {
    const old = mkdtempSync(join(tmpdir(), 'kaam-cli-old-'));
    try {
      const fixture = join(serverDir, 'test-fixtures', 'legacy-kaam.db');
      const copy = join(old, 'kaam.db');
      spawnSync('cp', [fixture, copy]);
      const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli.ts', 'user', 'list'], {
        cwd: serverDir,
        encoding: 'utf8',
        env: { ...process.env, KAAM_DB: copy },
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/single-user/);
    } finally {
      rmSync(old, { recursive: true, force: true });
    }
  });
});
