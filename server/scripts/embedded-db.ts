/**
 * Zero-install dev database: runs a real PostgreSQL server from the
 * `embedded-postgres` package, with data persisted in server/.pgdata.
 * If you have Postgres or Docker, skip this and point DATABASE_URL at it.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const url = new URL(process.env.DATABASE_URL ?? 'postgres://synth:synth@localhost:54320/synth');
const dataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.pgdata');
const dbName = url.pathname.slice(1);

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  port: Number(url.port || 54320),
  persistent: true,
});

if (!existsSync(path.join(dataDir, 'PG_VERSION'))) {
  console.log('[pg] initialising new cluster in', dataDir);
  await pg.initialise();
}
await pg.start();
try {
  await pg.createDatabase(dbName);
  console.log(`[pg] created database "${dbName}"`);
} catch {
  // already exists
}
console.log(`[pg] ready on port ${url.port || 54320}`);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
