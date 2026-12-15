import {
  normalizeUsername,
  passwordProblem,
  usernameProblem,
  DISPLAY_NAME_MAX,
} from '@kaam/shared';
import { Accounts, type UserRow } from './auth';
import { openAuthDb } from './authdb';
import { loadConfig } from './config';
import { HttpError } from './http';
import { createHasher } from './passwords';
import { UserStores } from './userstores';

const USAGE = `Usage: node server/dist/cli.js <command>

  user add <username> [--admin] [--name <display name>]
  user list
  user reset-password <username>      (signs the user out everywhere)
  user disable <username>             (signs the user out everywhere)
  user enable <username>
  user delete <username> [--yes]      (deletes the account and all its tasks)
  sessions revoke <username>

Works on the database named by KAAM_DB, also while the server is running.
Passwords are read from a hidden prompt, or from stdin when it is not a terminal.`;

class UsageError extends Error {}

/** Reads one line without echoing it (TTY), or the first line of piped stdin. */
async function readSecret(prompt: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    let data = '';
    stdin.setEncoding('utf8');
    for await (const chunk of stdin) data += chunk;
    return data.split(/\r?\n/)[0] ?? '';
  }
  process.stderr.write(prompt);
  return new Promise((resolve, reject) => {
    let value = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const done = (fn: () => void) => {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off('data', onData);
      process.stderr.write('\n');
      fn();
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done(() => resolve(value));
        if (ch === '\u0003') return done(() => reject(new UsageError('cancelled')));
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function readLine(prompt: string): Promise<string> {
  process.stderr.write(prompt);
  return new Promise((resolve) => {
    process.stdin.setEncoding('utf8');
    process.stdin.once('data', (d: string) => {
      process.stdin.pause();
      resolve(d.split(/\r?\n/)[0] ?? '');
    });
    process.stdin.resume();
  });
}

async function newPassword(username: string): Promise<string> {
  const pw = await readSecret('Password: ');
  if (process.stdin.isTTY) {
    const again = await readSecret('Repeat password: ');
    if (again !== pw) throw new UsageError('the passwords do not match');
  }
  const bad = passwordProblem(pw, username);
  if (bad) throw new UsageError(bad);
  return pw;
}

function parseArgs(args: string[]): { pos: string[]; flags: Map<string, string | true> } {
  const pos: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === '--name') {
      const v = args[++i];
      if (v === undefined) throw new UsageError('--name needs a value');
      flags.set('name', v);
    } else if (a === '--admin' || a === '--yes') {
      flags.set(a.slice(2), true);
    } else if (a.startsWith('--')) {
      throw new UsageError(`unknown option ${a}`);
    } else pos.push(a);
  }
  return { pos, flags };
}

function need(accounts: Accounts, raw: string | undefined): UserRow {
  if (!raw) throw new UsageError('a username is required');
  const user = accounts.byUsername(normalizeUsername(raw));
  if (!user) throw new UsageError(`no such user: ${raw}`);
  return user;
}

async function run(argv: string[]): Promise<void> {
  const [group, cmd, ...rest] = argv;
  if (!group || group === '--help' || group === '-h' || group === 'help') {
    console.log(USAGE);
    return;
  }
  const { pos, flags } = parseArgs(rest);
  const known =
    (group === 'user' &&
      ['add', 'list', 'reset-password', 'disable', 'enable', 'delete'].includes(cmd ?? '')) ||
    (group === 'sessions' && cmd === 'revoke');
  if (!known) throw new UsageError(`unknown command: ${argv.join(' ')}`);

  const config = loadConfig();
  const authDb = openAuthDb(config.dbPath);
  const stores = new UserStores({ dir: config.usersDir });
  const accounts = new Accounts({
    db: authDb,
    stores,
    hasher: createHasher(),
    now: Date.now,
    seed: config.seed,
  });
  try {
    switch (`${group} ${cmd}`) {
      case 'user add': {
        const username = normalizeUsername(pos[0] ?? '');
        const bad = usernameProblem(username);
        if (bad) throw new UsageError(bad);
        const name =
          typeof flags.get('name') === 'string' ? (flags.get('name') as string).trim() : '';
        if (name.length > DISPLAY_NAME_MAX) throw new UsageError('the name is too long');
        if (accounts.byUsername(username)) throw new UsageError(`${username} already exists`);
        const password = await newPassword(username);
        const u = await accounts.createUser({
          username,
          password,
          name,
          admin: flags.get('admin') === true,
        });
        console.log(`Created ${u.admin ? 'admin ' : ''}user ${u.username} (${u.id}).`);
        break;
      }
      case 'user list': {
        const rows = accounts.listUsers();
        if (rows.length === 0) console.log('No users.');
        for (const u of rows) {
          console.log(
            [
              u.username.padEnd(32),
              (u.admin ? 'admin' : 'user').padEnd(6),
              (u.disabled ? 'disabled' : 'active').padEnd(9),
              `${u.sessions} session${u.sessions === 1 ? '' : 's'}`.padEnd(12),
              new Date(u.created_at).toISOString().slice(0, 10),
              u.name,
            ].join(' '),
          );
        }
        break;
      }
      case 'user reset-password': {
        const u = need(accounts, pos[0]);
        const password = await newPassword(u.username);
        await accounts.setPassword(u.id, password);
        const n = accounts.revokeAll(u.id);
        console.log(`Password changed for ${u.username}; ${n} session(s) signed out.`);
        break;
      }
      case 'user disable': {
        const u = need(accounts, pos[0]);
        accounts.setDisabled(u.id, true);
        console.log(`Disabled ${u.username} and signed them out.`);
        break;
      }
      case 'user enable': {
        const u = need(accounts, pos[0]);
        accounts.setDisabled(u.id, false);
        console.log(`Enabled ${u.username}.`);
        break;
      }
      case 'user delete': {
        const u = need(accounts, pos[0]);
        if (flags.get('yes') !== true) {
          if (!process.stdin.isTTY) {
            throw new UsageError('refusing to delete without --yes when not on a terminal');
          }
          const typed = await readLine(
            `This permanently deletes ${u.username} and all of their tasks.\nType the username to confirm: `,
          );
          if (normalizeUsername(typed) !== u.username) throw new UsageError('not deleted');
        }
        accounts.deleteUser(u.id);
        console.log(`Deleted ${u.username} and their data.`);
        break;
      }
      case 'sessions revoke': {
        const u = need(accounts, pos[0]);
        console.log(`Signed ${u.username} out of ${accounts.revokeAll(u.id)} session(s).`);
        break;
      }
    }
  } finally {
    stores.closeAll();
    authDb.close();
  }
}

try {
  await run(process.argv.slice(2));
} catch (e) {
  if (e instanceof UsageError || e instanceof HttpError) {
    console.error(`Error: ${e.message}`);
    if (e instanceof UsageError && /unknown command/.test(e.message)) console.error(USAGE);
  } else {
    console.error(`Error: ${e instanceof Error ? e.message : String(e)}`);
  }
  process.exitCode = 1;
}
