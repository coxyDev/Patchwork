import { FACTORY_PRESETS, type PatchData, type PatchList, type PatchRecord, type PatchSummary } from '@patchwork/shared';
import type { Pool } from './db';

interface SummaryRow {
  id: string;
  name: string;
  description: string;
  is_factory: boolean;
  module_count: number;
  created_at: Date;
  updated_at: Date;
  total: string;
}

interface RecordRow extends Omit<SummaryRow, 'module_count' | 'total'> {
  data: PatchData;
}

const toSummary = (r: SummaryRow): PatchSummary => ({
  id: r.id,
  name: r.name,
  description: r.description,
  isFactory: r.is_factory,
  moduleCount: r.module_count,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

const toRecord = (r: RecordRow): PatchRecord => ({
  id: r.id,
  name: r.name,
  description: r.description,
  isFactory: r.is_factory,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
  data: r.data,
});

const RECORD_COLUMNS = `id, name, description, data, (factory_key IS NOT NULL) AS is_factory, created_at, updated_at`;

/**
 * Visibility rule used by every query: factory presets are public, everything
 * else belongs to exactly one user. `userId` may be null (signed out), in which
 * case `user_id = NULL` is never true and only presets are visible.
 */
const VISIBLE = `(factory_key IS NOT NULL OR user_id = $USER)`;
const visible = (n: number) => VISIBLE.replace('$USER', `$${n}`);

export function createRepo(pool: Pool) {
  const repo = {
    async list(opts: { userId: string | null; q?: string; limit: number; offset: number }): Promise<PatchList> {
      const escaped = opts.q?.replace(/[\\%_]/g, '\\$&') ?? null;
      const { rows } = await pool.query<SummaryRow>(
        `SELECT id, name, description,
                (factory_key IS NOT NULL) AS is_factory,
                jsonb_array_length(data->'modules') AS module_count,
                created_at, updated_at,
                count(*) OVER() AS total
           FROM patches
          WHERE ${visible(1)} AND ($2::text IS NULL OR name ILIKE '%' || $2 || '%')
          ORDER BY (factory_key IS NOT NULL),
                   CASE WHEN factory_key IS NULL THEN updated_at END DESC NULLS LAST,
                   created_at, name
          LIMIT $3 OFFSET $4`,
        [opts.userId, escaped, opts.limit, opts.offset],
      );
      return { items: rows.map(toSummary), total: rows[0] ? Number(rows[0].total) : 0 };
    },

    /** A patch the given user is allowed to see, or null. */
    async get(id: string, userId: string | null): Promise<PatchRecord | null> {
      const { rows } = await pool.query<RecordRow>(
        `SELECT ${RECORD_COLUMNS} FROM patches WHERE id = $1 AND ${visible(2)}`,
        [id, userId],
      );
      return rows[0] ? toRecord(rows[0]) : null;
    },

    async create(userId: string, input: { name: string; description: string; data: PatchData }): Promise<PatchRecord> {
      const { rows } = await pool.query<RecordRow>(
        `INSERT INTO patches (name, description, data, user_id) VALUES ($1, $2, $3, $4)
         RETURNING ${RECORD_COLUMNS}`,
        [input.name, input.description, JSON.stringify(input.data), userId],
      );
      return toRecord(rows[0]!);
    },

    /** null = not found (or not yours), 'forbidden' = a read-only factory preset. */
    async update(
      id: string,
      userId: string,
      input: { name: string; description: string; data: PatchData },
    ): Promise<PatchRecord | null | 'forbidden'> {
      const existing = await repo.get(id, userId);
      if (!existing) return null;
      if (existing.isFactory) return 'forbidden';
      const { rows } = await pool.query<RecordRow>(
        `UPDATE patches
            SET name = $3, description = $4, data = $5, updated_at = now()
          WHERE id = $1 AND user_id = $2
        RETURNING ${RECORD_COLUMNS}`,
        [id, userId, input.name, input.description, JSON.stringify(input.data)],
      );
      return rows[0] ? toRecord(rows[0]) : null;
    },

    async remove(id: string, userId: string): Promise<'deleted' | 'forbidden' | 'missing'> {
      const existing = await repo.get(id, userId);
      if (!existing) return 'missing';
      if (existing.isFactory) return 'forbidden';
      const { rowCount } = await pool.query(`DELETE FROM patches WHERE id = $1 AND user_id = $2`, [id, userId]);
      return rowCount ? 'deleted' : 'missing';
    },

    /** Idempotently install the built-in presets. */
    async seedFactory(): Promise<void> {
      for (const preset of FACTORY_PRESETS) {
        await pool.query(
          `INSERT INTO patches (name, description, data, factory_key)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (factory_key) DO UPDATE
              SET name = EXCLUDED.name, description = EXCLUDED.description,
                  data = EXCLUDED.data, updated_at = now()
            WHERE patches.data IS DISTINCT FROM EXCLUDED.data
               OR patches.name IS DISTINCT FROM EXCLUDED.name
               OR patches.description IS DISTINCT FROM EXCLUDED.description`,
          [preset.name, preset.description, JSON.stringify(preset.data), preset.key],
        );
      }
    },
  };
  return repo;
}

export type Repo = ReturnType<typeof createRepo>;
