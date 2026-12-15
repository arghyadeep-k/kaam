import { serve } from '@hono/node-server';
import { bootstrapAdmin, createServer } from './app';
import { existsSync } from 'node:fs';
import { migrateLegacyDb, openAuthDb } from './authdb';
import { adminConfigProblem, loadConfig } from './config';
import type { Db } from './db';
import { createHasher } from './passwords';

const config = loadConfig();
for (const w of config.warnings) console.warn(`WARNING: ${w}`);
// The bootstrap settings matter only when an old database is waiting to be migrated or the
// server has no accounts; they are checked then, not on every start.
const hasher = createHasher();
const adminProblem = adminConfigProblem(config);
const admin =
  !adminProblem && config.adminUsername && config.adminPassword
    ? { username: config.adminUsername, password: config.adminPassword }
    : null;

// A first start that cannot create its admin must not leave an empty auth database behind.
if (adminProblem && !existsSync(config.dbPath)) {
  console.error(`Kaam will not start: ${adminProblem}`);
  process.exit(1);
}

let authDb: Db;
let migrated = false;
try {
  const m = await migrateLegacyDb(
    config.dbPath,
    config.usersDir,
    admin,
    hasher,
    Date.now,
    adminProblem,
  );
  migrated = m.migrated;
  if (m.migrated) {
    console.log(
      `Moved the existing tasks into the account "${admin?.username}". Backup: ${m.backupPath}`,
    );
  }
  authDb = openAuthDb(config.dbPath);
} catch (e) {
  console.error(`Kaam will not start: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}

const { app, accounts, stores, maintain } = createServer({ authDb, config, hasher });

if (accounts.userCount() === 0 && adminProblem) {
  console.error(`Kaam will not start: ${adminProblem}`);
  process.exit(1);
}
if (!migrated && accounts.userCount() > 0 && (config.adminUsername || config.adminPassword)) {
  console.log(
    'Accounts already exist, so KAAM_ADMIN_USERNAME / KAAM_ADMIN_PASSWORD (and KAAM_PASSWORD) are ignored.',
  );
}
const created = await bootstrapAdmin(accounts, config);
if (created) console.log(`Created the admin account "${created.username}".`);
if (accounts.userCount() === 0) {
  console.warn(
    'There are no accounts yet. Create the admin with:\n' +
      '  node server/dist/cli.js user add <username> --admin\n' +
      '(in Docker: docker compose exec kaam node server/dist/cli.js user add <username> --admin),\n' +
      'or set KAAM_ADMIN_USERNAME and KAAM_ADMIN_PASSWORD and restart.',
  );
}

// One hourly timer prunes expired sessions and, per open database, applied_ops past retention.
const maintenance = setInterval(maintain, 60 * 60 * 1000);
maintenance.unref();

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(
    `Kaam server "${config.serverName}" listening on http://${info.address}:${info.port}`,
  );
  console.log(`Database: ${config.dbPath} (user data in ${config.usersDir})`);
  console.log(`Sign-ups are ${config.signups}.`);
});

function shutdown(): void {
  clearInterval(maintenance);
  server.close(() => {
    stores.closeAll();
    authDb.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
