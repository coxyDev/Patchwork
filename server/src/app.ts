import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { CATEGORY_ORDER, MODULE_DEFS, MODULE_TYPES } from '@patchwork/shared';
import { loadSession, originGuard } from './auth/middleware';
import { createSessionStore } from './auth/sessions';
import { createUserRepo } from './auth/users';
import { config as defaultConfig, type Config } from './config';
import type { Pool } from './db';
import { errorHandler, notFound } from './errors';
import { createRepo } from './repo';
import { authRouter } from './routes/auth';
import { patchesRouter } from './routes/patches';

export function createApp(pool: Pool, cfg: Config = defaultConfig): Express {
  const app = express();
  const repo = createRepo(pool);
  const users = createUserRepo(pool);
  const sessions = createSessionStore(pool, cfg.sessionDays);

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
  app.use(cors({ origin: cfg.appOrigins, credentials: true }));
  app.use(express.json({ limit: '1mb' }));

  // Liveness: cheap, no database, so a database blip does not make the load balancer kill healthy tasks.
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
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

  app.use('/api/auth', authRouter({ cfg, users, sessions }));
  app.use('/api/patches', patchesRouter(repo));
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
