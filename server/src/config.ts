/**
 * Runtime configuration, read once from environment variables. Defaults are for local development;
 * on AWS the CDK stack sets the production values (see infra/lib/patchwork-stack.ts).
 * `loadConfig` takes the environment as an argument so tests can build configs without touching
 * process.env.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

/** Everything needed to talk to the Amazon Cognito user pool. Present only when sign-in is configured. */
export interface OidcConfig {
  /** Cognito's hosted login address, e.g. https://patchwork-coxhub.auth.ap-southeast-2.amazoncognito.com */
  domainUrl: string;
  userPoolId: string;
  clientId: string;
  clientSecret: string;
  /** Whether the Google button should be offered (the provider exists on the user pool). */
  google: boolean;
}

export interface Config {
  port: number;
  databaseUrl: string;
  /** Postgres TLS: undefined = off, otherwise passed to node-postgres. */
  dbSsl?: { rejectUnauthorized: boolean; ca?: string };
  /** Origins allowed to make state-changing requests (CSRF guard) and CORS. */
  appOrigins: string[];
  /** The one address people should use, and where OAuth callbacks land. Defaults to the first origin. */
  publicUrl: string;
  /** Cognito sign-in. Undefined in development unless you point it at a real pool. */
  oidc?: OidcConfig;
  /** Mark the session cookie `Secure` (HTTPS only) and give it the `__Host-` prefix. */
  cookieSecure: boolean;
  /** How many reverse proxies sit in front of the app (for client IPs). */
  trustProxy: number;
  /** Built client to serve (production). Unset in development. */
  staticDir?: string;
  /** How long a sign-in lasts without activity. Each use pushes it forward (see sessions.ts). */
  sessionDays: number;
  /** Max login/signup attempts per IP per window. */
  authRateLimit: { windowMs: number; limit: number };
  isProduction: boolean;
}


type Env = Record<string, string | undefined>;

/** Connection string: an explicit DATABASE_URL wins, then the separate DB_* parts, then local dev. */
function databaseUrl(env: Env): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  // On AWS the pieces arrive separately from the RDS-generated secret.
  if (env.DB_HOST) {
    // Encode the parts: generated passwords can contain characters (@ : /) that break a URL.
    const user = encodeURIComponent(env.DB_USER ?? 'synth');
    const pass = encodeURIComponent(env.DB_PASSWORD ?? '');
    return `postgres://${user}:${pass}@${env.DB_HOST}:${env.DB_PORT ?? '5432'}/${env.DB_NAME ?? 'synth'}`;
  }
  return 'postgres://synth:synth@localhost:54320/synth';
}

/**
 * TLS settings for the database connection, strongest option first:
 *  1. DB_SSL_CA_PATH: encrypted and the server certificate is verified against that CA bundle
 *     (what production uses, with AWS's RDS bundle). Protects against an impostor database.
 *  2. DB_SSL=true: encrypted only, no verification.
 *  3. neither: plain TCP, for local development.
 */
function dbSsl(env: Env): Config['dbSsl'] {
  if (env.DB_SSL_CA_PATH) {
    // Fail loudly at startup rather than silently connecting without verification.
    if (!existsSync(env.DB_SSL_CA_PATH)) throw new Error(`DB_SSL_CA_PATH not found: ${env.DB_SSL_CA_PATH}`);
    return { rejectUnauthorized: true, ca: readFileSync(env.DB_SSL_CA_PATH, 'utf8') };
  }
  // Encrypted but not verified: only for databases you reach over a trusted network.
  if (env.DB_SSL === 'true') return { rejectUnauthorized: false };
  return undefined;
}

/** All-or-nothing: a half-configured sign-in would fail confusingly at the first login, so refuse to start. */
function oidcConfig(env: Env): OidcConfig | undefined {
  if (!env.COGNITO_DOMAIN_URL) return undefined;
  const missing = ['COGNITO_USER_POOL_ID', 'COGNITO_CLIENT_ID', 'COGNITO_CLIENT_SECRET'].filter((k) => !env[k]);
  if (missing.length) throw new Error(`COGNITO_DOMAIN_URL is set but these are missing: ${missing.join(', ')}`);
  return {
    domainUrl: env.COGNITO_DOMAIN_URL.replace(/\/$/, ''),
    userPoolId: env.COGNITO_USER_POOL_ID!,
    clientId: env.COGNITO_CLIENT_ID!,
    clientSecret: env.COGNITO_CLIENT_SECRET!,
    google: env.SIGNIN_GOOGLE === 'true',
  };
}

/** Read and validate configuration. Throws on a bad value so a misconfigured server never starts. */
export function loadConfig(env: Env = process.env): Config {
  const isProduction = env.NODE_ENV === 'production';
  // The public origin(s) of the site, used for CORS and the CSRF origin check. CORS_ORIGIN is the
  // older name for the same setting. Trailing slashes are stripped so comparisons are exact.
  const origins = (env.APP_ORIGIN ?? env.CORS_ORIGIN ?? 'http://localhost:5173')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

  const staticDir = env.STATIC_DIR ? path.resolve(env.STATIC_DIR) : undefined;
  if (staticDir && !existsSync(path.join(staticDir, 'index.html'))) {
    throw new Error(`STATIC_DIR has no index.html: ${staticDir}`);
  }

  const publicUrl = (env.PUBLIC_URL ?? origins[0] ?? 'http://localhost:5173').replace(/\/$/, '');

  return {
    publicUrl,
    oidc: oidcConfig(env),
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

/** The process-wide config. Importing this reads the environment at import time. */
export const config = loadConfig();
