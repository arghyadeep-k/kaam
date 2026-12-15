import { serve } from '@hono/node-server';
import { bootstrapAdmin, createServer } from './app';
import { migrateLegacyDb, openAuthDb } from './authdb';
import { configError, loadConfig } from './config';
import type { Db } from './db';
import { createHasher } from './passwords';

const config = loadConfig();
for (const w of config.warnings) console.warn(`WARNING: ${w}`);
const problem = configError(config);
if (problem) {
  console.error(`Kaam will not start: ${problem}`);
  process.exit(1);
}

const hasher = createHasher();
const admin =
  config.adminUsername && config.adminPassword
    ? { username: config.adminUsername, password: config.adminPassword }
    : null;

let authDb: Db;
try {
  const m = await migrateLegacyDb(config.dbPath, config.usersDir, admin, hasher);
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
