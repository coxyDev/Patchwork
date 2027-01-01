/**
 * Cookie handling and the two request guards that every /api route passes through:
 * `loadSession` (who is this?) and `originGuard` (did this request come from our own site?).
 */
import type { CookieOptions, RequestHandler, Response } from 'express';
import type { AuthUser } from '@patchwork/shared';
import type { Config } from '../config';
import { HttpError } from '../errors';
import type { SessionStore } from './sessions';

// Teach TypeScript about the fields `loadSession` adds to every request.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionToken?: string;
    }
  }
}

/** `__Host-` pins the cookie to this exact host over HTTPS (no Domain, Path=/, Secure). */
export const cookieName = (cfg: Pick<Config, 'cookieSecure'>) => (cfg.cookieSecure ? '__Host-pw_sid' : 'pw_sid');

// Hand-rolled instead of pulling in cookie-parser: we only ever read one or two cookies.
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/**
 * httpOnly: JavaScript cannot read the cookie, so an XSS bug cannot steal the session.
 * sameSite=lax: the browser does not attach it to cross-site POSTs (first line of CSRF defence).
 * secure: sent over HTTPS only (production). The same options must be used to clear the cookie.
 */
function cookieOptions(cfg: Config): CookieOptions {
  return { httpOnly: true, sameSite: 'lax', secure: cfg.cookieSecure, path: '/' };
}

/** Send the session token to the browser. The cookie expires when the server-side session does. */
export function setSessionCookie(res: Response, cfg: Config, token: string, expiresAt: Date) {
  res.cookie(cookieName(cfg), token, { ...cookieOptions(cfg), expires: expiresAt });
}

/** Tell the browser to forget the session cookie (sign out). */
export function clearSessionCookie(res: Response, cfg: Config) {
  res.clearCookie(cookieName(cfg), cookieOptions(cfg));
}

/** Attach `req.user` when the request carries a valid session cookie. */
export function loadSession(cfg: Config, sessions: SessionStore): RequestHandler {
  return async (req, _res, next) => {
    try {
      // A missing, expired or forged token is not an error: the request simply stays anonymous,
      // and routes that need a user reject it with `requireUser`.
      const token = readCookie(req.headers.cookie, cookieName(cfg));
      if (token) {
        const user = await sessions.lookup(token);
        if (user) {
          req.user = user;
          req.sessionToken = token;
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

/** Route guard: answer 401 unless `loadSession` found a signed-in user. */
export const requireUser: RequestHandler = (req, _res, next) => {
  if (!req.user) return next(new HttpError(401, 'unauthenticated', 'Sign in to continue'));
  next();
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence in depth on top of SameSite=Lax: browsers always send `Origin` on
 * cross-site writes, so reject any write whose Origin is not ours. Requests with
 * no Origin (curl, server-to-server) carry no ambient browser cookies to abuse.
 */
export function originGuard(cfg: Config): RequestHandler {
  const allowed = new Set(cfg.appOrigins);
  return (req, _res, next) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.get('origin');
    if (!origin) return next();
    // Same-host fallback covers deployments where APP_ORIGIN was not set (the Origin still matches the Host).
    const sameHost = origin === `${req.protocol}://${req.get('host')}`;
    if (allowed.has(origin) || sameHost) return next();
    next(new HttpError(403, 'bad_origin', 'Cross-site request blocked'));
  };
}
