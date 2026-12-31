import { createApp } from './app';
import { createSessionStore } from './auth/sessions';
import { config } from './config';
import { createPool, migrate, waitForDb } from './db';
import { createRepo } from './repo';

async function main() {
  const pool = createPool(config.databaseUrl, config.dbSsl);
  await waitForDb(pool);

  const applied = await migrate(pool);
  if (applied.length) console.log(`[db] applied migrations: ${applied.join(', ')}`);
  await createRepo(pool).seedFactory();

  // Expired sessions are already ignored by lookups; this just keeps the table small.
  const sessions = createSessionStore(pool, config.sessionDays);
  const purge = () => sessions.purgeExpired().catch((err) => console.error('[auth] session purge failed', err));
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
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
