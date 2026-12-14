import { serve } from '@hono/node-server';
import { createServer } from './app';
import { loadConfig } from './config';
import { openDb } from './db';

const config = loadConfig();
const db = openDb(config.dbPath);
const { app } = createServer({ db, config });

if (!config.password) {
  console.warn(
    'WARNING: KAAM_PASSWORD is not set; the API is open to anyone who can reach this server.',
  );
}

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(
    `Kaam server "${config.serverName}" listening on http://${info.address}:${info.port}`,
  );
  console.log(`Database: ${config.dbPath}`);
});

function shutdown(): void {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
