// Vitest global setup: runs once before all test files, and the function it returns runs once after them.
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { TEST_DB } from './test-db';

/** Boots a throwaway real PostgreSQL for the API tests, so they exercise the actual SQL. */
export default async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'patchwork-pg-'));
  const pg = new EmbeddedPostgres({
    databaseDir: dir,
    user: TEST_DB.user,
    password: TEST_DB.password,
    port: TEST_DB.port,
    persistent: false,
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase(TEST_DB.name);

  return async () => {
    await pg.stop();
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  };
}
