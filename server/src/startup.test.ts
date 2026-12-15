import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { isLegacyDb, migrateLegacyDb } from './authdb';
import { createHasher } from './passwords';
import { TEST_PARAMS } from './testkit';

/**
 * The real entry point, started as a process (through tsx). The bootstrap admin settings are only
 * checked when they will be used, so an old deployment with a short KAAM_PASSWORD still starts
 * once it has accounts, and is told clearly what to change when it needs them.
 */
const serverDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(serverDir, 'test-fixtures', 'legacy-kaam.db');
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

interface Run {
  code: number | null;
  out: string;
  err: string;
  /** Present when the server is still up (listening); kill() stops exactly this process. */
  child: ChildProcess;
}

/** Start the server; resolves when it listens or exits. */
function start(env: Record<string, string>, dir: string): Promise<Run> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
      cwd: serverDir,
      env: {
        PATH: process.env.PATH ?? '',
        KAAM_DB: join(dir, 'kaam.db'),
        KAAM_HOST: '127.0.0.1',
        KAAM_PORT: '0',
        KAAM_STATIC_DIR: join(dir, 'none'),
        ...env,
      },
    });
    let out = '';
    let err = '';
    let done = false;
    const finish = (code: number | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, out, err, child });
    };
    const timer = setTimeout(() => finish(null), 20_000);
    child.stdout.on('data', (d: Buffer) => {
      out += d;
      if (/listening on/.test(out)) finish(null);
    });
    child.stderr.on('data', (d: Buffer) => (err += d));
    child.on('exit', (code) => finish(code));
  });
}

async function stop(r: Run): Promise<void> {
  if (r.child.exitCode !== null) return;
  await new Promise<void>((res) => {
    r.child.on('exit', () => res());
    r.child.kill('SIGTERM');
  });
}

const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'kaam-start-'));
  dirs.push(d);
  return d;
};

describe('bootstrap settings are checked only when they are used', () => {
  it('a fresh server with a too-short KAAM_PASSWORD refuses to start and names KAAM_PASSWORD', async () => {
    const dir = tmp();
    const r = await start({ KAAM_PASSWORD: 'change-me' }, dir);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/KAAM_PASSWORD is not a valid admin password/);
    expect(r.err).toMatch(/12 or more/);
    expect(r.err).not.toMatch(/KAAM_ADMIN_PASSWORD is not/);
    expect(readdirSync(dir)).toEqual([]); // no empty auth database left behind
  });

  it('names KAAM_ADMIN_PASSWORD when that is the one set', async () => {
    const r = await start({ KAAM_ADMIN_USERNAME: 'root', KAAM_ADMIN_PASSWORD: 'short' }, tmp());
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/KAAM_ADMIN_PASSWORD is not a valid admin password/);
  });

  it('an old single-user database with a short KAAM_PASSWORD is refused clearly and left alone', async () => {
    const dir = tmp();
    copyFileSync(FIXTURE, join(dir, 'kaam.db'));
    const r = await start({ KAAM_PASSWORD: 'change-me' }, dir);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/single-user/);
    expect(r.err).toMatch(/KAAM_PASSWORD is not a valid admin password/);
    expect(r.err).toMatch(/KAAM_ADMIN_PASSWORD \(12 or more characters\)/);
    expect(isLegacyDb(join(dir, 'kaam.db'))).toBe(true);
    expect(existsSync(join(dir, 'users'))).toBe(false);
    expect(readdirSync(dir).filter((f) => f.includes('.bak'))).toEqual([]);
  });

  it('with accounts in place the settings are ignored, even a short KAAM_PASSWORD', async () => {
    const dir = tmp();
    const first = await start(
      { KAAM_ADMIN_USERNAME: 'root', KAAM_ADMIN_PASSWORD: 'a long admin password' },
      dir,
    );
    expect(first.out).toMatch(/Created the admin account "root"/);
    await stop(first);
    const again = await start({ KAAM_PASSWORD: 'change-me' }, dir);
    expect(again.code).toBeNull(); // it started
    expect(again.out).toMatch(/KAAM_PASSWORD.*ignored/);
    await stop(again);
    // The same goes for settings that are invalid in other ways.
    const odd = await start({ KAAM_ADMIN_USERNAME: 'x' }, dir);
    expect(odd.code).toBeNull();
    await stop(odd);
  });

  it('a valid KAAM_PASSWORD migrates an old database, and a later start needs nothing', async () => {
    const dir = tmp();
    copyFileSync(FIXTURE, join(dir, 'kaam.db'));
    const r = await start({ KAAM_PASSWORD: 'a long enough old password' }, dir);
    expect(r.code).toBeNull();
    expect(r.out).toMatch(/Moved the existing tasks into the account "admin"/);
    expect(r.out).not.toMatch(/ignored/);
    expect(existsSync(join(dir, 'kaam.db.pre-accounts.bak'))).toBe(true);
    await stop(r);
    const later = await start({}, dir);
    expect(later.code).toBeNull();
    await stop(later);
  });

  it('with no accounts and no settings it starts and says how to create the admin', async () => {
    const r = await start({}, tmp());
    expect(r.code).toBeNull();
    expect(r.err).toMatch(/user add <username> --admin/);
    await stop(r);
  });
});

describe('the migration backup is named after the database file', () => {
  it('uses <name>.pre-accounts.bak', async () => {
    const dir = tmp();
    copyFileSync(FIXTURE, join(dir, 'tasks.sqlite'));
    const m = await migrateLegacyDb(
      join(dir, 'tasks.sqlite'),
      join(dir, 'users'),
      { username: 'root', password: 'a long admin password' },
      createHasher(TEST_PARAMS),
    );
    expect(m.backupPath).toBe(join(dir, 'tasks.sqlite.pre-accounts.bak'));
    expect(existsSync(join(dir, 'tasks.sqlite.pre-accounts.bak'))).toBe(true);
  });

  it('an explanation of the problem is included when the settings were rejected', async () => {
    const dir = tmp();
    copyFileSync(FIXTURE, join(dir, 'kaam.db'));
    await expect(
      migrateLegacyDb(
        join(dir, 'kaam.db'),
        join(dir, 'users'),
        null,
        createHasher(TEST_PARAMS),
        Date.now,
        'KAAM_PASSWORD is too short',
      ),
    ).rejects.toThrow(/Problem with the current settings: KAAM_PASSWORD is too short/);
  });
});
