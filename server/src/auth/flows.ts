/**
 * Sign-ins in progress. Between sending someone to Cognito and getting them back, we must remember the
 * PKCE secret and nonce we made for that attempt. Keeping them in the database (not in the browser)
 * means nothing secret travels through the browser except the random `state`, which is also kept in a
 * cookie so we can tell that the person finishing the sign-in is the same browser that started it.
 */
import { createHash } from 'node:crypto';
import type { Pool } from '../db';

/** Long enough to type an emailed code, short enough that abandoned attempts do not pile up. */
const FLOW_TTL_MINUTES = 10;

const hashState = (state: string) => createHash('sha256').update(state).digest('hex');

export interface Flow {
  verifier: string;
  nonce: string;
  returnTo: string;
  /** The site address the sign-in started from. */
  origin: string;
}

export function createFlowStore(pool: Pool) {
  return {
    async create(state: string, flow: Flow): Promise<void> {
      await pool.query(
        `INSERT INTO oidc_flows (state_hash, verifier, nonce, return_to, origin, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + make_interval(mins => $6))`,
        [hashState(state), flow.verifier, flow.nonce, flow.returnTo, flow.origin, FLOW_TTL_MINUTES],
      );
    },

    /**
     * Fetch and delete in one statement, so each attempt can be finished exactly once: a second
     * request with the same `state` (a replay, or a double-click) finds nothing.
     */
    async consume(state: string): Promise<Flow | null> {
      const { rows } = await pool.query<{ verifier: string; nonce: string; return_to: string; origin: string }>(
        `DELETE FROM oidc_flows WHERE state_hash = $1 AND expires_at > now()
         RETURNING verifier, nonce, return_to, origin`,
        [hashState(state)],
      );
      const row = rows[0];
      return row ? { verifier: row.verifier, nonce: row.nonce, returnTo: row.return_to, origin: row.origin } : null;
    },

    async purgeExpired(): Promise<number> {
      const { rowCount } = await pool.query('DELETE FROM oidc_flows WHERE expires_at < now()');
      return rowCount ?? 0;
    },
  };
}

export type FlowStore = ReturnType<typeof createFlowStore>;
