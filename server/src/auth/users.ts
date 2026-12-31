import type { AuthUser } from '@patchwork/shared';
import type { Pool } from '../db';

export interface UserWithHash extends AuthUser {
  passwordHash: string;
}

const UNIQUE_VIOLATION = '23505';

export function createUserRepo(pool: Pool) {
  return {
    /** Returns 'email_taken' instead of throwing when the (case-insensitive) email exists. */
    async create(input: { email: string; passwordHash: string; displayName: string }): Promise<AuthUser | 'email_taken'> {
      try {
        const { rows } = await pool.query<{ id: string; email: string; display_name: string }>(
          `INSERT INTO users (email, password_hash, display_name) VALUES ($1, $2, $3)
           RETURNING id, email, display_name`,
          [input.email, input.passwordHash, input.displayName],
        );
        const row = rows[0]!;
        return { id: row.id, email: row.email, displayName: row.display_name };
      } catch (err) {
        if ((err as { code?: string }).code === UNIQUE_VIOLATION) return 'email_taken';
        throw err;
      }
    },

    async findByEmail(email: string): Promise<UserWithHash | null> {
      const { rows } = await pool.query<{ id: string; email: string; display_name: string; password_hash: string }>(
        `SELECT id, email, display_name, password_hash FROM users WHERE lower(email) = lower($1)`,
        [email],
      );
      const row = rows[0];
      return row
        ? { id: row.id, email: row.email, displayName: row.display_name, passwordHash: row.password_hash }
        : null;
    },
  };
}

export type UserRepo = ReturnType<typeof createUserRepo>;
