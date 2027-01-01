// Sign-in through Cognito, end to end through the real app and database, with a fake Cognito
// (see fake-oidc.ts) so the security rules can be proven without AWS: one-use state, PKCE, nonce,
// verified email, account linking, and safe redirects.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/db';
import { safeReturnTo } from '../src/routes/oidc';
import { createRepo } from '../src/repo';
import { createFakeOidc } from './fake-oidc';
import { PASSWORD, makeApp, pool, signedUpAgent, simplePatch, uniqueEmail } from './helpers';

const oidcConfig = {
  domainUrl: 'https://login.example.test',
  userPoolId: 'ap-southeast-2_test',
  clientId: 'client',
  clientSecret: 'secret',
  google: true,
};

const fake = createFakeOidc();
// Two allowed addresses, like production (custom domain + the CloudFront address).
const app = makeApp(
  { oidc: oidcConfig, appOrigins: ['https://patchwork.example.test', 'https://d111.cloudfront.example'], publicUrl: 'https://patchwork.example.test' },
  { oidc: fake },
);

beforeAll(async () => {
  await migrate(pool);
  await createRepo(pool).seedFactory();
});
afterAll(async () => {
  await pool.end();
});

const locationOf = (res: request.Response) => String(res.headers.location ?? '');

/** Walk the whole browser journey: start, (Cognito), callback. Returns the agent so the session cookie is kept. */
async function signIn(identity: { sub: string; email: string; name?: string; emailVerified?: boolean }, returnTo = '/') {
  fake.nextIdentity = { emailVerified: true, ...identity };
  const agent = request.agent(app);
  const start = await agent.get('/api/auth/oidc/start').query({ returnTo });
  const state = new URL(locationOf(start)).searchParams.get('state')!;
  const done = await agent.get('/api/auth/oidc/callback').query({ code: 'abc', state });
  return { agent, start, done, state };
}

const newIdentity = (label = 'person') => ({ sub: `sub-${label}-${Date.now()}-${Math.random()}`, email: uniqueEmail(label) });

describe('what the page is told', () => {
  it('reports which sign-in methods exist', async () => {
    const res = await request(app).get('/api/auth/providers');
    expect(res.body).toEqual({ cognito: true, google: true });
    const without = await request(makeApp()).get('/api/auth/providers');
    expect(without.body.cognito).toBe(false);
    expect(without.body.google).toBe(false);
  });

  it('refuses to start when Cognito is not configured', async () => {
    const res = await request(makeApp()).get('/api/auth/oidc/start');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('signin_unavailable');
  });
});

describe('starting a sign-in', () => {
  it('redirects to Cognito with state, nonce and an S256 PKCE challenge, and sets a flow cookie', async () => {
    const res = await request(app).get('/api/auth/oidc/start');
    expect(res.status).toBe(302);
    const url = new URL(locationOf(res));
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    for (const k of ['state', 'nonce', 'code_challenge']) expect(url.searchParams.get(k)!.length).toBeGreaterThan(30);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('pw_oidc='))!;
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain(url.searchParams.get('state')!);
  });

  it('only asks for Google when that was requested', async () => {
    const plain = new URL(locationOf(await request(app).get('/api/auth/oidc/start')));
    expect(plain.searchParams.has('identity_provider')).toBe(false);
    const google = new URL(locationOf(await request(app).get('/api/auth/oidc/start').query({ provider: 'google' })));
    expect(google.searchParams.get('identity_provider')).toBe('Google');
  });

  it('has no password sign-up or sign-in at all when Cognito is the sign-in system', async () => {
    const origin = 'https://patchwork.example.test';
    const body = { email: 'a@example.com', password: 'a-long-enough-password', displayName: 'A' };
    expect((await request(app).post('/api/auth/signup').set('Origin', origin).send(body)).status).toBe(404);
    expect((await request(app).post('/api/auth/login').set('Origin', origin).send(body)).status).toBe(404);
  });

  it('finishes on the address the person started from, if it is one of ours', async () => {
    const other = new URL(locationOf(await request(app).get('/api/auth/oidc/start').query({ origin: 'https://d111.cloudfront.example' })));
    expect(other.searchParams.get('redirect_uri')).toBe('https://d111.cloudfront.example/api/auth/oidc/callback');
    const usual = new URL(locationOf(await request(app).get('/api/auth/oidc/start')));
    expect(usual.searchParams.get('redirect_uri')).toBe('https://patchwork.example.test/api/auth/oidc/callback');
  });

  it('ignores an origin that is not one of ours, so sign-in cannot be pointed at another site', async () => {
    const res = new URL(locationOf(await request(app).get('/api/auth/oidc/start').query({ origin: 'https://evil.example' })));
    expect(res.searchParams.get('redirect_uri')).toBe('https://patchwork.example.test/api/auth/oidc/callback');
  });

  it('only ever sends people back to a path on this site', () => {
    expect(safeReturnTo('/patches?x=1')).toBe('/patches?x=1');
    for (const bad of ['//evil.example', 'https://evil.example', '/\\evil.example', 'evil', '/a\nb', undefined, 42, '/' + 'x'.repeat(300)]) {
      expect(safeReturnTo(bad)).toBe('/');
    }
  });
});

describe('finishing a sign-in', () => {
  it('creates an account with no local password, starts a session, and returns to the page', async () => {
    const id = { ...newIdentity('new'), name: 'Ada Lovelace' };
    const { agent, done } = await signIn(id, '/library');
    expect(done.status).toBe(302);
    expect(locationOf(done)).toBe('/library?signed_in=1');
    const me = await agent.get('/api/auth/me');
    expect(me.body.user).toMatchObject({ email: id.email, displayName: 'Ada Lovelace' });
    const { rows } = await pool.query('SELECT password_hash FROM users WHERE email = $1', [id.email]);
    expect(rows[0].password_hash).toBeNull();
    expect(fake.revoked).toContain('fake-refresh'); // the Cognito refresh token is not left alive
  });

  it('uses the part of the email before the @ when the provider gives no name', async () => {
    const id = { sub: `sub-noname-${Date.now()}`, email: `grace.hopper-${Date.now()}@example.com` };
    const { agent } = await signIn(id);
    expect((await agent.get('/api/auth/me')).body.user.displayName).toMatch(/^grace\.hopper-/);
  });

  it('recognises a returning person by their identity, not by re-creating them', async () => {
    const id = newIdentity('again');
    const first = (await (await signIn(id)).agent.get('/api/auth/me')).body.user;
    const second = (await (await signIn(id)).agent.get('/api/auth/me')).body.user;
    expect(second.id).toBe(first.id);
  });

  it('treats Google and email-code sign-ins with the same verified email as one account', async () => {
    const email = uniqueEmail('both');
    const viaCode = await signIn({ sub: `code-${Date.now()}`, email });
    const saved = await viaCode.agent.post('/api/patches').send({ name: 'Mine', data: simplePatch() });
    expect(saved.status).toBe(201);

    const viaGoogle = await signIn({ sub: `google-${Date.now()}`, email });
    const list = await viaGoogle.agent.get('/api/patches');
    expect(list.body.items.map((p: { name: string }) => p.name)).toContain('Mine');
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM users WHERE lower(email) = lower($1)', [email]);
    expect(rows[0].n).toBe(1);
  });

  it('takes over an old password account only for its verified owner, and removes the old password and sessions', async () => {
    const legacy = await signedUpAgent(makeApp(), 'legacy'); // signed up the old way, email never verified
    expect((await legacy.agent.get('/api/auth/me')).body.user).not.toBeNull();

    await signIn({ sub: `owner-${Date.now()}`, email: legacy.email });

    // Whoever knew the old password can no longer use it, and their old session is gone.
    const stillLoggedIn = await legacy.agent.get('/api/auth/me');
    expect(stillLoggedIn.body.user).toBeNull();
    // (Password sign-in does not exist on the Cognito app now; check against the plain app that holds the same database.)
    const oldLogin = await request(makeApp()).post('/api/auth/login').send({ email: legacy.email, password: PASSWORD });
    expect(oldLogin.status).toBe(401);
  });

  it('will not link or create an account for an email the provider has not verified', async () => {
    const email = uniqueEmail('unverified');
    const { agent, done } = await signIn({ sub: `unv-${Date.now()}`, email, emailVerified: false });
    expect(locationOf(done)).toBe('/?auth_error=unverified_email');
    expect((await agent.get('/api/auth/me')).body.user).toBeNull();
    const { rows } = await pool.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email]);
    expect(rows).toHaveLength(0);
  });
});

describe('attacks and failures', () => {
  it('refuses a callback from a browser that did not start the sign-in', async () => {
    fake.nextIdentity = { ...newIdentity('victim'), emailVerified: true };
    const start = await request(app).get('/api/auth/oidc/start');
    const state = new URL(locationOf(start)).searchParams.get('state')!;
    // A different browser (no flow cookie) tries to finish it.
    const res = await request(app).get('/api/auth/oidc/callback').query({ code: 'abc', state });
    expect(locationOf(res)).toBe('/?auth_error=expired');
    expect(String(res.headers['set-cookie'] ?? '')).not.toContain('pw_sid=');
  });

  it('lets each sign-in be finished only once', async () => {
    const { agent, state, done } = await signIn(newIdentity('once'));
    expect(locationOf(done)).toContain('signed_in=1');
    const replay = await agent.get('/api/auth/oidc/callback').query({ code: 'abc', state });
    expect(locationOf(replay)).toBe('/?auth_error=expired');
  });

  it('rejects a made-up state', async () => {
    const res = await request(app).get('/api/auth/oidc/callback').query({ code: 'abc', state: 'nope' }).set('Cookie', 'pw_oidc=nope');
    expect(locationOf(res)).toBe('/?auth_error=expired');
  });

  it('reports a cancelled sign-in as cancelled, with no session', async () => {
    const agent = request.agent(app);
    const start = await agent.get('/api/auth/oidc/start');
    const state = new URL(locationOf(start)).searchParams.get('state')!;
    const res = await agent.get('/api/auth/oidc/callback').query({ error: 'access_denied', state });
    expect(locationOf(res)).toBe('/?auth_error=cancelled');
    expect((await agent.get('/api/auth/me')).body.user).toBeNull();
  });

  it('fails safely, with no session, when Cognito refuses the code', async () => {
    fake.failExchange = true;
    try {
      const { agent, done } = await signIn(newIdentity('refused'));
      expect(locationOf(done)).toBe('/?auth_error=failed');
      expect((await agent.get('/api/auth/me')).body.user).toBeNull();
    } finally {
      fake.failExchange = false;
    }
  });

  it('does not let a redirect target send people to another site', async () => {
    const { done } = await signIn(newIdentity('redirect'), '//evil.example/x');
    expect(locationOf(done)).toBe('/?signed_in=1');
  });
});

describe('signing out', () => {
  it('also returns the Cognito sign-out address for Cognito users, so signing in again asks again', async () => {
    const { agent } = await signIn(newIdentity('out'));
    const res = await agent.post('/api/auth/logout');
    expect(res.status).toBe(200);
    expect(res.body.logoutUrl).toMatch(/^https:\/\/login\.example\.test\/logout\?logout_uri=/);
    expect((await agent.get('/api/auth/me')).body.user).toBeNull();
  });

  it('returns no Cognito address for people who only used a password', async () => {
    // An account made the old way (on a plain app), then signed out through the Cognito app.
    const signup = await request(makeApp())
      .post('/api/auth/signup')
      .send({ email: uniqueEmail('pwonly'), password: PASSWORD, displayName: 'pwonly' });
    const cookie = (signup.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]!).join('; ');
    const res = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body.logoutUrl).toBeNull();
  });
});
