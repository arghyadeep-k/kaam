import { serve } from '@hono/node-server';
import { createServer } from './app';
import { configError, loadConfig } from './config';
import { openDb } from './db';

const config = loadConfig();
const problem = configError(config);
if (problem) {
  console.error(`Kaam will not start: ${problem}`);
  process.exit(1);
}
const db = openDb(config.dbPath);
const { app, maintain } = createServer({ db, config });

// One hourly timer prunes expired session revocations and applied_ops past retention.
const maintenance = setInterval(maintain, 60 * 60 * 1000);
maintenance.unref();

if (!config.password) {
  console.warn(
    'WARNING: running with no sign-in (KAAM_INSECURE_NO_AUTH=1). Anyone who can reach this ' +
      'server can read and change every task. Only hostnames that are IP addresses, localhost, ' +
      'this machine’s name or listed in KAAM_ALLOWED_HOSTS are accepted.',
  );
} else if (config.insecureNoAuth) {
  console.warn('KAAM_INSECURE_NO_AUTH is ignored because KAAM_PASSWORD is set.');
}

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(
    `Kaam server "${config.serverName}" listening on http://${info.address}:${info.port}`,
  );
  console.log(`Database: ${config.dbPath}`);
});

function shutdown(): void {
  clearInterval(maintenance);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
