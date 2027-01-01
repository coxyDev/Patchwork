/**
 * Builds the Express application. It takes the database pool and config as arguments (rather than
 * importing singletons) so tests can build isolated apps with different settings.
 */
import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { CATEGORY_ORDER, MODULE_DEFS, MODULE_TYPES } from '@patchwork/shared';
import { createFlowStore } from './auth/flows';
import { loadSession, originGuard } from './auth/middleware';
import { createCognitoClient, type OidcClient } from './auth/oidc';
import { createSessionStore } from './auth/sessions';
import { createUserRepo } from './auth/users';
import { config as defaultConfig, type Config } from './config';
import type { Pool } from './db';
import { errorHandler, notFound } from './errors';
import { createRepo } from './repo';
import { authRouter } from './routes/auth';
import { oidcRouter } from './routes/oidc';
import { patchesRouter } from './routes/patches';

/**
 * Middleware order matters here:
 *   1. security headers, CORS, body parsing
 *   2. health checks (before auth, so the load balancer never needs a session)
 *   3. `originGuard` then `loadSession` for everything under /api (CSRF check, then who is this?)
 *   4. the API routes, an /api 404, then the static client, then the generic 404 and error handler
 */
export function createApp(pool: Pool, cfg: Config = defaultConfig, deps: { oidc?: OidcClient } = {}): Express {
  const app = express();
  const repo = createRepo(pool);
  const users = createUserRepo(pool);
  const sessions = createSessionStore(pool, cfg.sessionDays);
  const flows = createFlowStore(pool);
  // Cognito sign-in exists only when configured. Tests pass a fake client instead of talking to AWS.
  const oidc = deps.oidc ?? (cfg.oidc ? createCognitoClient(cfg.oidc) : undefined);

  // How many reverse proxies sit in front (CloudFront + load balancer = 2 on AWS). Without this,
  // req.ip would be the load balancer and the rate limiter would treat every user as one person.
  app.set('trust proxy', cfg.trustProxy);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        // Only upgrade to https when we are actually served over it (not on http://localhost).
        directives: { 'upgrade-insecure-requests': cfg.cookieSecure ? [] : null },
      },
    }),
  );
  // Only needed in development, where the client (:5173) and API (:3001) are different origins.
  // In production one server serves both, so requests are same-origin and CORS never applies.
  app.use(cors({ origin: cfg.appOrigins, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  // Liveness: cheap, no database, so a database blip does not make the load balancer kill healthy tasks.
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  // Deeper check for humans and monitoring. An async handler's rejection reaches errorHandler (Express 5).
  app.get('/api/health/db', async (_req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'up' });
  });

  app.use('/api', originGuard(cfg), loadSession(cfg, sessions));

  // The module catalog is shared code; exposing it lets other clients discover what a patch can contain.
  app.get('/api/modules', (_req, res) => {
    res.json({
      categories: CATEGORY_ORDER,
      modules: MODULE_TYPES.map((t) => MODULE_DEFS[t]),
    });
  });

  // The Cognito routes are mounted first: /api/auth/oidc/* must not fall into the password router.
  app.use('/api/auth/oidc', oidcRouter({ cfg, oidc, users, sessions, flows }));
  app.use('/api/auth', authRouter({ cfg, users, sessions, oidc }));
  app.use('/api/patches', patchesRouter(repo));
  // Unknown /api paths must 404 as JSON here, not fall through to the SPA fallback below.
  app.use('/api', notFound);

  if (cfg.staticDir) serveClient(app, cfg.staticDir);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

/** Serve the built React app (production): hashed assets cache forever, everything else revalidates. */
function serveClient(app: Express, dir: string) {
  app.use(
    express.static(dir, {
      index: false,
      setHeaders(res, file) {
        const immutable = file.includes(`${path.sep}assets${path.sep}`);
        res.setHeader('Cache-Control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );
  // Single-page app: any other GET that is not the API gets index.html.
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    res.set('Cache-Control', 'no-cache').sendFile(path.join(dir, 'index.html'));
  });
}
