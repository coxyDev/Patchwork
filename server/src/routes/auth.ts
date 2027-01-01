/**
 * Sign out, "who am I", which sign-in methods exist, and (only where Cognito is not configured) the
 * built-in email-and-password sign-up and sign-in. Security notes for reviewers:
 *  - password sign-in answers identically for an unknown email and a wrong password, and does the same
 *    amount of hashing work in both cases, so neither the message nor the timing reveals which
 *    emails have accounts;
 *  - a fresh session token is issued on every sign-in (never reuse one), which prevents session
 *    fixation;
 *  - sign-up and failed sign-ins are rate limited per client IP.
 */
import { Router } from 'express';
import {
  LoginSchema,
  SignupSchema,
  type AuthUser,
  type LogoutResponse,
  type MeResponse,
  type ProvidersResponse,
} from '@patchwork/shared';
import { clearSessionCookie, cookieName, setSessionCookie } from '../auth/middleware';
import type { OidcClient } from '../auth/oidc';
import { dummyHash, hashPassword, verifyPassword } from '../auth/passwords';
import { authLimiter } from '../auth/rateLimit';
import type { SessionStore } from '../auth/sessions';
import type { UserRepo } from '../auth/users';
import type { Config } from '../config';
import { HttpError } from '../errors';

interface Deps {
  cfg: Config;
  users: UserRepo;
  sessions: SessionStore;
  oidc: OidcClient | undefined;
}

/** Create a server-side session and send its token to the browser in the cookie. */
async function startSession(res: Parameters<typeof setSessionCookie>[0], { cfg, sessions }: Deps, user: AuthUser) {
  const { token, expiresAt } = await sessions.create(user.id);
  setSessionCookie(res, cfg, token, expiresAt);
}

/** Mounted at /api/auth. Needs `loadSession` to have run first, so `req.user` is populated. */
export function authRouter(deps: Deps): Router {
  const { cfg, users, sessions, oidc } = deps;
  const router = Router();

  // Always 200: "not signed in" is a normal answer here, not an error, so the page load does not
  // log a 401 in the browser console. `no-store` stops a shared cache serving one user's identity to another.
  router.get('/me', (req, res) => {
    const body: MeResponse = { user: req.user ?? null };
    res.set('Cache-Control', 'no-store').json(body);
  });

  // Lets the page show only the sign-in buttons that will work on this server (for example, no Google
  // button until Google is set up).
  router.get('/providers', (_req, res) => {
    const body: ProvidersResponse = {
      cognito: !!oidc,
      google: !!oidc && !!cfg.oidc?.google,
    };
    res.set('Cache-Control', 'no-store').json(body);
  });

  // The built-in email-and-password routes exist only when Cognito is not configured (local development
  // and tests). Where Cognito is the sign-in system they are not registered at all, so they answer 404:
  // there is no second, weaker way in to attack.
  if (!oidc) addPasswordRoutes(router, deps);

  // Revokes the session in the database, not just in the browser, so a copied cookie stops working.
  // People who signed in through Cognito also have a login session on Cognito's own page; if that stayed
  // alive, pressing "sign in" again would silently sign them straight back in. So for them we return a
  // Cognito sign-out address for the page to visit, which ends that session and comes back to the site.
  router.post('/logout', async (req, res) => {
    const usesCognito = !!oidc && !!req.user && (await users.hasIdentity(req.user.id));
    if (req.sessionToken) await sessions.destroy(req.sessionToken);
    clearSessionCookie(res, cfg);
    // The Origin header on this POST was already checked against our allowed list by the origin guard.
    const origin = req.get('origin') ?? cfg.publicUrl;
    res.json({ logoutUrl: usesCognito ? oidc!.logoutUrl(origin) : null } satisfies LogoutResponse);
  });

  return router;
}

/** Built-in sign-up and sign-in with an email and password. Used when there is no Cognito (see above). */
function addPasswordRoutes(router: Router, deps: Deps): void {
  const { cfg, users, sessions } = deps;

  // Brute-force protection (see auth/rateLimit.ts). Sign-in only counts *failed* attempts, so a real
  // user who signs in successfully many times is never locked out; sign-up counts every request, since
  // each one creates a row and costs a ~32 MiB password hash.
  const limited = (skipSuccessfulRequests: boolean) => authLimiter(cfg, skipSuccessfulRequests);

  router.post('/signup', limited(false), async (req, res) => {
    const input = SignupSchema.parse(req.body);
    const created = await users.create({
      email: input.email,
      passwordHash: await hashPassword(input.password),
      displayName: input.displayName,
    });
    // Trade-off: saying "already exists" reveals that an email is registered, but without it a
    // user could never tell why sign-up failed. Rate limiting makes bulk probing expensive.
    if (created === 'email_taken') {
      throw new HttpError(409, 'email_taken', 'An account with that email already exists. Try signing in.');
    }
    await startSession(res, deps, created);
    res.status(201).json({ user: created } satisfies MeResponse);
  });

  router.post('/login', limited(true), async (req, res) => {
    const input = LoginSchema.parse(req.body);
    const user = await users.findByEmail(input.email);
    // Always do one hash comparison so unknown emails cost the same as wrong passwords.
    const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash()), input.password);
    if (!user || !ok) throw new HttpError(401, 'invalid_credentials', 'Incorrect email or password');

    // Drop any session this browser already had, then start a new one (prevents session fixation).
    if (req.sessionToken) await sessions.destroy(req.sessionToken);
    await startSession(res, deps, user);
    res.json({ user: { id: user.id, email: user.email, displayName: user.displayName } } satisfies MeResponse);
  });
}

export { cookieName };
