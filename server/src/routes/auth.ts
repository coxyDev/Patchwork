import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { LoginSchema, SignupSchema, type AuthUser, type MeResponse } from '@patchwork/shared';
import { clearSessionCookie, cookieName, setSessionCookie } from '../auth/middleware';
import { dummyHash, hashPassword, verifyPassword } from '../auth/passwords';
import type { SessionStore } from '../auth/sessions';
import type { UserRepo } from '../auth/users';
import type { Config } from '../config';
import { HttpError } from '../errors';

interface Deps {
  cfg: Config;
  users: UserRepo;
  sessions: SessionStore;
}

export function authRouter({ cfg, users, sessions }: Deps): Router {
  const router = Router();

  const limited = (skipSuccessfulRequests: boolean) =>
    rateLimit({
      windowMs: cfg.authRateLimit.windowMs,
      limit: cfg.authRateLimit.limit,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      skipSuccessfulRequests,
      handler: (_req, _res, next) =>
        next(new HttpError(429, 'rate_limited', 'Too many attempts. Please wait a few minutes and try again.')),
    });

  const startSession = async (res: Parameters<typeof setSessionCookie>[0], user: AuthUser) => {
    const { token, expiresAt } = await sessions.create(user.id);
    setSessionCookie(res, cfg, token, expiresAt);
  };

  router.get('/me', (req, res) => {
    const body: MeResponse = { user: req.user ?? null };
    res.set('Cache-Control', 'no-store').json(body);
  });

  router.post('/signup', limited(false), async (req, res) => {
    const input = SignupSchema.parse(req.body);
    const created = await users.create({
      email: input.email,
      passwordHash: await hashPassword(input.password),
      displayName: input.displayName,
    });
    if (created === 'email_taken') {
      throw new HttpError(409, 'email_taken', 'An account with that email already exists. Try signing in.');
    }
    await startSession(res, created);
    res.status(201).json({ user: created } satisfies MeResponse);
  });

  router.post('/login', limited(true), async (req, res) => {
    const input = LoginSchema.parse(req.body);
    const user = await users.findByEmail(input.email);
    // Always do one hash comparison so unknown emails cost the same as wrong passwords.
    const ok = await verifyPassword(user?.passwordHash ?? (await dummyHash()), input.password);
    if (!user || !ok) throw new HttpError(401, 'invalid_credentials', 'Incorrect email or password');

    if (req.sessionToken) await sessions.destroy(req.sessionToken);
    await startSession(res, user);
    res.json({ user: { id: user.id, email: user.email, displayName: user.displayName } } satisfies MeResponse);
  });

  router.post('/logout', async (req, res) => {
    if (req.sessionToken) await sessions.destroy(req.sessionToken);
    clearSessionCookie(res, cfg);
    res.status(204).end();
  });

  return router;
}

export { cookieName };
