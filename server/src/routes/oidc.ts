/**
 * The two browser-facing halves of signing in through Cognito:
 *
 *   GET /api/auth/oidc/start     send the browser to Cognito's hosted login page
 *   GET /api/auth/oidc/callback  Cognito sends it back here; we finish the sign-in and start a session
 *
 * Both are plain page navigations (redirects), not fetch calls, because the person leaves our site to
 * sign in. Failures therefore redirect to `/?auth_error=<reason>` for the page to explain, instead of
 * answering with JSON nobody would see.
 *
 * Protections, and what each one stops:
 *  - `state` (random, single use, also in a cookie): someone tricking a browser into finishing *their* sign-in;
 *  - PKCE verifier kept server-side: an intercepted `code` being useful to anyone but us;
 *  - `nonce` inside the ID token: a token from another sign-in being replayed here;
 *  - verified-email requirement: claiming an address you do not control;
 *  - `returnTo` limited to our own paths: using the login as an open redirect.
 */
import { Router, type Response } from 'express';
import { readCookie, setSessionCookie } from '../auth/middleware';
import type { FlowStore } from '../auth/flows';
import { pkceChallenge, randomToken, type OidcClient } from '../auth/oidc';
import { authLimiter } from '../auth/rateLimit';
import type { SessionStore } from '../auth/sessions';
import type { UserRepo } from '../auth/users';
import type { Config } from '../config';
import { HttpError } from '../errors';

interface Deps {
  cfg: Config;
  oidc: OidcClient | undefined;
  users: UserRepo;
  sessions: SessionStore;
  flows: FlowStore;
}

const FLOW_COOKIE_MAX_AGE_MS = 10 * 60 * 1000; // matches the database row's lifetime

/** Only ever send people back to a path on this site. Anything else (another site, odd characters) becomes "/". */
export function safeReturnTo(value: unknown): string {
  if (typeof value !== 'string' || value.length > 200) return '/';
  // Must be a single-slash path. "//host" and "/\host" are treated by browsers as other sites.
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return '/';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) return '/';
  return value;
}

export function oidcRouter({ cfg, oidc, users, sessions, flows }: Deps): Router {
  const router = Router();
  const flowCookie = cfg.cookieSecure ? '__Host-pw_oidc' : 'pw_oidc';
  const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: cfg.cookieSecure, path: '/' };
  const clearFlowCookie = (res: Response) => res.clearCookie(flowCookie, cookieOpts);

  // Each start writes a database row, so it is limited like sign-up is (every request counts).
  router.get('/start', authLimiter(cfg, false), async (req, res) => {
    if (!oidc) throw new HttpError(404, 'signin_unavailable', 'Sign-in with email or Google is not set up here');

    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    // Finish on the address the person started from, so their unsaved work in the page is not lost on a
    // hop to another address. Only our own configured addresses are accepted, so this cannot be pointed elsewhere.
    const requested = typeof req.query.origin === 'string' ? req.query.origin.replace(/\/$/, '') : cfg.publicUrl;
    const origin = cfg.appOrigins.includes(requested) ? requested : cfg.publicUrl;
    await flows.create(state, { verifier, nonce, returnTo: safeReturnTo(req.query.returnTo), origin });

    // The cookie ties the flow to this browser. It only needs to exist until the person comes back.
    res.cookie(flowCookie, state, { ...cookieOpts, maxAge: FLOW_COOKIE_MAX_AGE_MS });
    const provider = req.query.provider === 'google' && cfg.oidc?.google ? 'Google' : undefined;
    res
      .set('Cache-Control', 'no-store')
      .redirect(302, oidc.authorizeUrl({ state, nonce, challenge: pkceChallenge(verifier), redirectUri: `${origin}/api/auth/oidc/callback`, provider }));
  });

  router.get('/callback', async (req, res) => {
    const fail = (reason: 'cancelled' | 'expired' | 'failed' | 'unverified_email') => {
      clearFlowCookie(res);
      res.set('Cache-Control', 'no-store').redirect(302, `/?auth_error=${reason}`);
    };
    if (!oidc) return fail('failed');

    const state = typeof req.query.state === 'string' ? req.query.state : '';
    // No cookie, or a different one: this browser did not start this sign-in. Do not even touch the stored flow.
    if (!state || readCookie(req.headers.cookie, flowCookie) !== state) return fail('expired');

    // Use-once: deleted here, so the same link cannot be replayed even if the rest of this fails.
    const flow = await flows.consume(state);
    if (!flow) return fail('expired');

    if (typeof req.query.error === 'string') return fail(req.query.error === 'access_denied' ? 'cancelled' : 'failed');
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!code) return fail('failed');

    try {
      const tokens = await oidc.exchange(code, flow.verifier, `${flow.origin}/api/auth/oidc/callback`);
      const identity = await oidc.verify(tokens.idToken, flow.nonce);
      // Linking accounts by email is only safe if the provider confirmed the address belongs to this person.
      if (!identity.emailVerified) return fail('unverified_email');

      const { user, claimedLegacyAccount } = await users.resolveIdentity(identity);
      if (claimedLegacyAccount) console.log(`[auth] user ${user.id}: removed old local password after verified sign-in`);

      // Start a new session, and drop any this browser already had (prevents session fixation).
      if (req.sessionToken) await sessions.destroy(req.sessionToken);
      const session = await sessions.create(user.id);
      setSessionCookie(res, cfg, session.token, session.expiresAt);
      clearFlowCookie(res);

      // We only needed Cognito's tokens for this moment; revoke the refresh token rather than leave it valid for an hour.
      if (tokens.refreshToken) void oidc.revoke(tokens.refreshToken);

      const back = new URL(flow.returnTo, 'http://placeholder.invalid');
      back.searchParams.set('signed_in', '1');
      res.set('Cache-Control', 'no-store').redirect(302, `${back.pathname}${back.search}${back.hash}`);
    } catch (err) {
      // Log the reason for us; show the person only a generic message.
      console.error('[auth] Cognito sign-in failed:', err instanceof Error ? err.message : err);
      fail('failed');
    }
  });

  return router;
}

