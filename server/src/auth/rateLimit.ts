/** Rate limiting shared by everything that can be hammered from outside: sign-up, sign-in, and starting a Cognito sign-in. */
import { rateLimit } from 'express-rate-limit';
import type { Config } from '../config';
import { HttpError } from '../errors';

/**
 * Per client IP. With `skipSuccessfulRequests` only failures count, so a real person who signs in
 * successfully many times is never locked out. Counters live in this process's memory, so with several
 * tasks each keeps its own count: a brake against brute force, not an exact quota.
 */
export function authLimiter(cfg: Config, skipSuccessfulRequests: boolean) {
  return rateLimit({
    windowMs: cfg.authRateLimit.windowMs,
    limit: cfg.authRateLimit.limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests,
    handler: (_req, _res, next) =>
      next(new HttpError(429, 'rate_limited', 'Too many attempts. Please wait a few minutes and try again.')),
  });
}
