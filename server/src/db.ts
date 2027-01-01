/**
 * PostgreSQL access: connection pool, startup wait, and a minimal migration runner.
 * Migrations are plain .sql files so there is no ORM or migration framework to learn.
 */
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

export type Pool = pg.Pool;

/**
 * `ssl` is undefined for local development, and `{ rejectUnauthorized: true, ca }` on AWS so the
 * connection to RDS is encrypted *and* the server's certificate is verified (see config.ts).
 * The pool is capped at 10 connections, comfortably under RDS's limit for a small instance
 * even with several app tasks running.
 */
export function createPool(connectionString: string, ssl?: pg.PoolConfig['ssl']): Pool {
  const pool = new pg.Pool({ connectionString, max: 10, ssl });
  // An idle client dropping (database restart, failover) must not crash the process.
  pool.on('error', (err) => console.error('[db] idle client error:', err.message));
  return pool;
}

/** Retry until Postgres accepts connections (useful when it boots alongside the API). */
export async function waitForDb(pool: Pool, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  let announced = false;
  while (Date.now() < deadline) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      lastError = err;
      if (!announced) {
        console.log('[db] waiting for Postgres...');
        announced = true;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error(`Could not connect to Postgres: ${(lastError as Error)?.message ?? lastError}`);
}

// Relative to this file, so it resolves from both src/ (dev, tsx) and dist/ (the esbuild bundle),
// which both sit one level below server/ next to migrations/.
const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');
// Arbitrary constant: any value works as long as every app instance uses the same one.
const MIGRATION_LOCK_ID = 727_274;

/**
 * Apply every unapplied *.sql file in /migrations, in filename order, one transaction each.
 * Returns the names applied this run.
 *
 * A Postgres advisory lock makes this safe when several app tasks start at once (an ECS rolling
 * deploy briefly runs old and new tasks together): the first one migrates, the others wait, then
 * find nothing left to do. Applied files are recorded in `schema_migrations`, so never edit a
 * migration that has shipped; add a new numbered file instead.
 */
export async function migrate(pool: Pool): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    // Session-level lock: held by this connection until unlocked in `finally` (or it disconnects).
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    const done = new Set(
      (await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
    );
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
      applied.push(file);
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => undefined);
    client.release();
  }
  return applied;
}
