// Shared test utilities: one connection pool, an app factory, and helpers to create signed-in users.
import request from 'supertest';
import { defaultParams, emptyPatch, type PatchData } from '@patchwork/shared';
import { loadConfig, type Config } from '../src/config';
import { createPool } from '../src/db';
import { createApp } from '../src/app';
import type { OidcClient } from '../src/auth/oidc';
import { TEST_DB } from './test-db';

// One pool per test file (each file runs in its own worker); the files close it in afterAll.
export const pool = createPool(TEST_DB.url);

export const PASSWORD = 'correct horse battery';

// Every test makes its own users with unique emails instead of cleaning the database between tests, so tests
// cannot interfere with each other and files can share one database.
let counter = 0;
export const uniqueEmail = (label = 'user') => `${label}-${Date.now()}-${++counter}@example.com`;

/** App with generous auth rate limits so ordinary tests are not throttled. `deps.oidc` swaps in a fake Cognito. */
export function makeApp(overrides: Partial<Config> = {}, deps: { oidc?: OidcClient } = {}) {
  const cfg: Config = {
    ...loadConfig({}),
    authRateLimit: { windowMs: 60_000, limit: 10_000 },
    ...overrides,
  };
  return createApp(pool, cfg, deps);
}

type App = ReturnType<typeof makeApp>;

/** A supertest agent (keeps cookies) that has signed up as a fresh user. */
export async function signedUpAgent(app: App, label = 'user') {
  const agent = request.agent(app);
  const email = uniqueEmail(label);
  const res = await agent.post('/api/auth/signup').send({ email, password: PASSWORD, displayName: label });
  if (res.status !== 201) throw new Error(`signup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, email, user: res.body.user as { id: string; email: string; displayName: string } };
}

/** The smallest useful valid patch: an oscillator patched into the output. */
export const simplePatch = (): PatchData => ({
  ...emptyPatch(),
  modules: [
    { id: 'osc', type: 'vco', x: 10, y: 20, params: defaultParams('vco') },
    { id: 'out', type: 'output', x: 300, y: 20, params: defaultParams('output') },
  ],
  cables: [{ id: 'c1', from: { module: 'osc', port: 'out' }, to: { module: 'out', port: 'in' } }],
});
