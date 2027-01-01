/**
 * Process entry point: connect to Postgres, migrate, seed, start the HTTP server, and shut down
 * cleanly. Everything that touches the outside world lives here so app.ts stays testable.
 */
import { createApp } from './app';
import { createFlowStore } from './auth/flows';
import { createSessionStore } from './auth/sessions';
import { config } from './config';
import { createPool, migrate, waitForDb } from './db';
import { createRepo } from './repo';

async function main() {
  const pool = createPool(config.databaseUrl, config.dbSsl);
  // On a cold start the database may still be booting (docker-compose, or a fresh RDS failover).
  await waitForDb(pool);

  const applied = await migrate(pool);
  if (applied.length) console.log(`[db] applied migrations: ${applied.join(', ')}`);
  // Idempotent: inserts the built-in presets once and refreshes them if the code changed.
  await createRepo(pool).seedFactory();

  // Expired sessions and unfinished sign-ins are already ignored by lookups; this just keeps the tables small.
  const sessions = createSessionStore(pool, config.sessionDays);
  const flows = createFlowStore(pool);
  const purge = () =>
    Promise.all([sessions.purgeExpired(), flows.purgeExpired()]).catch((err) => console.error('[auth] purge failed', err));
  void purge();
  const purgeTimer = setInterval(purge, 60 * 60 * 1000);
  purgeTimer.unref();

  const server = createApp(pool, config).listen(config.port, () => {
    console.log(`[api] listening on http://localhost:${config.port}${config.staticDir ? ' (serving client)' : ''}`);
  });

  // ECS sends SIGTERM on deploys: stop accepting connections, drain, close the pool.
  const shutdown = () => {
    clearInterval(purgeTimer);
    server.close(() => void pool.end().then(() => process.exit(0)));
    // Safety net: if a connection refuses to drain, exit anyway (ECS force-kills after 30s regardless).
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
