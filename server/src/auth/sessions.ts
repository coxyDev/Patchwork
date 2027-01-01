/**
 * Server-side sessions. The browser holds a random token in a cookie; the database holds only
 * its SHA-256 hash. So a leaked database backup contains nothing that can be replayed as a login,
 * and deleting a row signs that device out immediately (unlike a stateless JWT).
 */
import { createHash, randomBytes } from 'node:crypto';
import type { AuthUser } from '@patchwork/shared';
import type { Pool } from '../db';

// Plain SHA-256 (not scrypt) is fine here: the token is 256 random bits, so there is nothing to brute-force.
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export interface SessionStore {
  /** Start a session. The raw token is returned once, for the cookie, and never stored. */
  create(userId: string): Promise<{ token: string; expiresAt: Date }>;
  /** Resolve a cookie token to its user, sliding the expiry forward when due. */
  lookup(token: string): Promise<AuthUser | null>;
  /** End a session now (sign out). */
  destroy(token: string): Promise<void>;
  /** Delete expired rows; returns how many. Run periodically from index.ts. */
  purgeExpired(): Promise<number>;
}

/** `days` is how long a session lasts without use; each lookup (at most hourly) extends it. */
export function createSessionStore(pool: Pool, days: number): SessionStore {
  const ttlMs = days * 24 * 60 * 60 * 1000;

  return {
    async create(userId) {
      // 256 bits from the OS CSPRNG; unguessable, so a plain SHA-256 is enough to store.
      const token = randomBytes(32).toString('base64url');
      const expiresAt = new Date(Date.now() + ttlMs);
      await pool.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
        hashToken(token),
        userId,
        expiresAt,
      ]);
      return { token, expiresAt };
    },

    async lookup(token) {
      const hash = hashToken(token);
      // One round trip: the CTE slides the expiry forward (only if the last touch was over an hour
      // ago, so reads are not a write on every request) while the outer SELECT returns the user.
      // The UPDATE and SELECT see the same snapshot, so the returned row is valid either way.
      const { rows } = await pool.query<{ id: string; email: string; display_name: string }>(
        `WITH s AS (
           UPDATE sessions
              SET last_seen_at = now(), expires_at = now() + make_interval(secs => $2)
            WHERE token_hash = $1 AND expires_at > now() AND last_seen_at < now() - interval '1 hour'
        RETURNING user_id
         )
         SELECT u.id, u.email, u.display_name
           FROM sessions ss JOIN users u ON u.id = ss.user_id
          WHERE ss.token_hash = $1 AND ss.expires_at > now()`,
        [hash, ttlMs / 1000],
      );
      const row = rows[0];
      return row ? { id: row.id, email: row.email, displayName: row.display_name } : null;
    },

    async destroy(token) {
      await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
    },

    async purgeExpired() {
      const { rowCount } = await pool.query('DELETE FROM sessions WHERE expires_at < now()');
      return rowCount ?? 0;
    },
  };
}
