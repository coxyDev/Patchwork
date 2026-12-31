import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export interface Config {
  port: number;
  databaseUrl: string;
  /** Postgres TLS: undefined = off, otherwise passed to node-postgres. */
  dbSsl?: { rejectUnauthorized: boolean; ca?: string };
  /** Origins allowed to make state-changing requests (CSRF guard) and CORS. */
  appOrigins: string[];
  cookieSecure: boolean;
  /** How many reverse proxies sit in front of the app (for client IPs). */
  trustProxy: number;
  /** Built client to serve (production). Unset in development. */
  staticDir?: string;
  sessionDays: number;
  /** Max login/signup attempts per IP per window. */
  authRateLimit: { windowMs: number; limit: number };
  isProduction: boolean;
}

type Env = Record<string, string | undefined>;

function databaseUrl(env: Env): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  // On AWS the pieces arrive separately from the RDS-generated secret.
  if (env.DB_HOST) {
    const user = encodeURIComponent(env.DB_USER ?? 'synth');
    const pass = encodeURIComponent(env.DB_PASSWORD ?? '');
    return `postgres://${user}:${pass}@${env.DB_HOST}:${env.DB_PORT ?? '5432'}/${env.DB_NAME ?? 'synth'}`;
  }
  return 'postgres://synth:synth@localhost:54320/synth';
}

function dbSsl(env: Env): Config['dbSsl'] {
  if (env.DB_SSL_CA_PATH) {
    if (!existsSync(env.DB_SSL_CA_PATH)) throw new Error(`DB_SSL_CA_PATH not found: ${env.DB_SSL_CA_PATH}`);
    return { rejectUnauthorized: true, ca: readFileSync(env.DB_SSL_CA_PATH, 'utf8') };
  }
  // Encrypted but not verified: only for databases you reach over a trusted network.
  if (env.DB_SSL === 'true') return { rejectUnauthorized: false };
  return undefined;
}

export function loadConfig(env: Env = process.env): Config {
  const isProduction = env.NODE_ENV === 'production';
  const origins = (env.APP_ORIGIN ?? env.CORS_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

  const staticDir = env.STATIC_DIR ? path.resolve(env.STATIC_DIR) : undefined;
  if (staticDir && !existsSync(path.join(staticDir, 'index.html'))) {
    throw new Error(`STATIC_DIR has no index.html: ${staticDir}`);
  }

  return {
    port: Number(env.PORT ?? 3001),
    databaseUrl: databaseUrl(env),
    dbSsl: dbSsl(env),
    appOrigins: origins,
    // Secure cookies need HTTPS, so they default on only in production.
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProduction,
    trustProxy: Number(env.TRUST_PROXY ?? 0),
    staticDir,
    sessionDays: Number(env.SESSION_DAYS ?? 30),
    authRateLimit: { windowMs: 15 * 60_000, limit: Number(env.AUTH_RATE_LIMIT ?? 20) },
    isProduction,
  };
}

export const config = loadConfig();
