/** User accounts: create and look up. Password hashing lives in passwords.ts; this file only stores the result. */
import type { AuthUser } from '@patchwork/shared';
import type { Pool } from '../db';

/**
 * Only `findByEmail` returns the hash, and only the sign-in route should ever see it.
 * It is null for accounts that only ever signed in through Cognito: they have no local password.
 */
export interface UserWithHash extends AuthUser {
  passwordHash: string | null;
}

/** What `resolveIdentity` tells its caller about how the person was matched. */
export interface ResolvedUser {
  user: AuthUser;
  /** True when an account that had a local password was claimed by a verified sign-in (its password was removed). */
  claimedLegacyAccount: boolean;
}

/** A name to show for someone whose provider gave no name: the part of the email before the @. */
const fallbackName = (email: string) => email.split('@')[0]!.slice(0, 50) || 'Player';

// Postgres error code for a unique-index violation. Catching it (rather than SELECT-then-INSERT)
// is race-free: two simultaneous sign-ups with one email cannot both succeed.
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

    /**
     * Find or create the account for a verified Cognito identity.
     *
     *  1. Known identity (its `sub` is already linked): that account.
     *  2. Otherwise an account with the same email: link this identity to it. This is how "Google" and
     *     "email code" end up as one person. It is only safe because the caller has already checked that
     *     the provider verified the email, so nobody can claim an address they do not control.
     *  3. Otherwise make a new account.
     *
     * If the matched account still had a *local password* (from before Cognito), that password is
     * removed and its sessions are ended. Those accounts never verified their email, so someone could
     * have registered another person's address with a password they know; this takes that access away
     * the moment the real owner proves they own the address.
     */
    async resolveIdentity(identity: { sub: string; email: string; name?: string }): Promise<ResolvedUser> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const toUser = (r: { id: string; email: string; display_name: string }): AuthUser => ({
          id: r.id,
          email: r.email,
          displayName: r.display_name,
        });

        const known = await client.query(
          `SELECT u.id, u.email, u.display_name FROM user_identities i JOIN users u ON u.id = i.user_id WHERE i.sub = $1`,
          [identity.sub],
        );
        if (known.rows[0]) {
          await client.query('COMMIT');
          return { user: toUser(known.rows[0]), claimedLegacyAccount: false };
        }

        // Lock the matching row (if any) so two simultaneous first sign-ins cannot both create an account.
        const byEmail = await client.query(
          `SELECT id, email, display_name, password_hash FROM users WHERE lower(email) = lower($1) FOR UPDATE`,
          [identity.email],
        );
        let row = byEmail.rows[0];
        let claimed = false;
        if (row) {
          if (row.password_hash) {
            await client.query('UPDATE users SET password_hash = NULL WHERE id = $1', [row.id]);
            await client.query('DELETE FROM sessions WHERE user_id = $1', [row.id]);
            claimed = true;
          }
        } else {
          const created = await client.query(
            `INSERT INTO users (email, password_hash, display_name) VALUES ($1, NULL, $2)
             RETURNING id, email, display_name`,
            [identity.email, (identity.name?.trim() || fallbackName(identity.email)).slice(0, 50)],
          );
          row = created.rows[0];
        }
        await client.query('INSERT INTO user_identities (sub, user_id) VALUES ($1, $2) ON CONFLICT (sub) DO NOTHING', [
          identity.sub,
          row.id,
        ]);
        await client.query('COMMIT');
        return { user: toUser(row), claimedLegacyAccount: claimed };
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },

    /** Did this account sign in through Cognito? Decides whether sign-out must also end the Cognito session. */
    async hasIdentity(userId: string): Promise<boolean> {
      const { rowCount } = await pool.query('SELECT 1 FROM user_identities WHERE user_id = $1 LIMIT 1', [userId]);
      return (rowCount ?? 0) > 0;
    },

    /** Case-insensitive lookup (matches the unique index on lower(email)). */
    async findByEmail(email: string): Promise<UserWithHash | null> {
      const { rows } = await pool.query<{ id: string; email: string; display_name: string; password_hash: string | null }>(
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
