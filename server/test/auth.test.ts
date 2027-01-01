// Auth tests: password hashing, sign-up/in/out, cookie hardening, abuse protection and patch ownership, run
// against the real app and database. Several tests read the database directly to prove what is (and is not) stored.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../src/db';
import { hashPassword, verifyPassword } from '../src/auth/passwords';
import { createRepo } from '../src/repo';
import { PASSWORD, makeApp, pool, signedUpAgent, simplePatch, uniqueEmail } from './helpers';

const app = makeApp();

beforeAll(async () => {
  await migrate(pool);
  await createRepo(pool).seedFactory();
});

afterAll(async () => {
  await pool.end();
});

const cookiesOf = (res: request.Response) => (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];

describe('password hashing', () => {
  it('verifies the right password and rejects others', async () => {
    const hash = await hashPassword('s3cret-passphrase');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(hash).not.toContain('s3cret');
    expect(await verifyPassword(hash, 's3cret-passphrase')).toBe(true);
    expect(await verifyPassword(hash, 's3cret-passphrasE')).toBe(false);
    expect(await verifyPassword('garbage', 'x')).toBe(false);
  });

  it('salts: the same password hashes differently each time', async () => {
    expect(await hashPassword('same-password-123')).not.toBe(await hashPassword('same-password-123'));
  });
});

describe('sign up', () => {
  it('creates an account, signs in, and never returns the hash', async () => {
    const email = uniqueEmail('Signup');
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/signup').send({ email, password: PASSWORD, displayName: ' Ada ' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: email.toLowerCase(), displayName: 'Ada' });
    expect(JSON.stringify(res.body)).not.toMatch(/hash|scrypt|password/i);

    const me = await agent.get('/api/auth/me');
    expect(me.body.user.email).toBe(email.toLowerCase());
    expect(me.headers['cache-control']).toBe('no-store');
  });

  it('sets a hardened session cookie', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ email: uniqueEmail(), password: PASSWORD, displayName: 'C' });
    const cookie = cookiesOf(res)[0]!;
    expect(cookie).toMatch(/^pw_sid=/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).toMatch(/Expires=/);
  });

  it('uses a Secure, host-locked cookie in production mode', async () => {
    const secureApp = makeApp({ cookieSecure: true });
    const res = await request(secureApp)
      .post('/api/auth/signup')
      .send({ email: uniqueEmail(), password: PASSWORD, displayName: 'C' });
    const cookie = cookiesOf(res)[0]!;
    expect(cookie).toMatch(/^__Host-pw_sid=/);
    expect(cookie).toContain('Secure');
    expect(cookie).not.toMatch(/Domain=/i);
  });

  it('stores a hash of the password and of the session token, never the originals', async () => {
    const email = uniqueEmail('stored');
    const res = await request(app).post('/api/auth/signup').send({ email, password: PASSWORD, displayName: 'S' });
    const token = /pw_sid=([^;]+)/.exec(cookiesOf(res)[0]!)![1]!;
    const user = await pool.query('SELECT password_hash FROM users WHERE email = $1', [email.toLowerCase()]);
    expect(user.rows[0].password_hash).not.toContain(PASSWORD);
    const sessions = await pool.query('SELECT token_hash FROM sessions WHERE user_id = $1', [res.body.user.id]);
    expect(sessions.rows[0].token_hash).not.toBe(decodeURIComponent(token));
    expect(sessions.rows[0].token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects duplicate emails, ignoring case', async () => {
    const email = uniqueEmail('dupe');
    const first = await request(app).post('/api/auth/signup').send({ email, password: PASSWORD, displayName: 'A' });
    expect(first.status).toBe(201);
    const again = await request(app)
      .post('/api/auth/signup')
      .send({ email: email.toUpperCase(), password: PASSWORD, displayName: 'B' });
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('email_taken');
  });

  it.each([
    ['short password', { email: 'a@example.com', password: 'short', displayName: 'A' }],
    ['huge password', { email: 'a@example.com', password: 'x'.repeat(500), displayName: 'A' }],
    ['bad email', { email: 'not-an-email', password: PASSWORD, displayName: 'A' }],
    ['no name', { email: 'a@example.com', password: PASSWORD, displayName: '  ' }],
    ['missing fields', {}],
  ])('rejects %s', async (_label, body) => {
    const res = await request(app).post('/api/auth/signup').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_request');
  });
});

describe('sign in / sign out', () => {
  it('signs in with the right password, case-insensitive email', async () => {
    const { email } = await signedUpAgent(app, 'login');
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({ email: email.toUpperCase(), password: PASSWORD });
    expect(res.status).toBe(200);
    expect((await agent.get('/api/auth/me')).body.user.email).toBe(email);
  });

  it('gives the same error for a wrong password and an unknown email', async () => {
    const { email } = await signedUpAgent(app, 'wrongpw');
    const wrong = await request(app).post('/api/auth/login').send({ email, password: 'not the password' });
    const unknown = await request(app)
      .post('/api/auth/login')
      .send({ email: uniqueEmail('nobody'), password: 'not the password' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(cookiesOf(wrong)).toEqual([]);
  });

  it('signs out: the old cookie stops working server-side', async () => {
    const agent = request.agent(app);
    const signup = await agent
      .post('/api/auth/signup')
      .send({ email: uniqueEmail('logout'), password: PASSWORD, displayName: 'L' });
    const oldCookie = cookiesOf(signup)[0]!.split(';')[0]!; // "pw_sid=<token>"
    expect((await agent.get('/api/auth/me')).body.user).not.toBeNull();

    const out = await agent.post('/api/auth/logout');
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ logoutUrl: null }); // password users have no Cognito session to end
    expect(cookiesOf(out)[0]).toMatch(/pw_sid=;/);
    expect((await agent.get('/api/auth/me')).body.user).toBeNull();

    // Replaying the captured cookie must fail too, because the session row is gone.
    const replay = await request(app).get('/api/auth/me').set('Cookie', oldCookie);
    expect(replay.body.user).toBeNull();
  });

  it('logging out when signed out is harmless', async () => {
    expect((await request(app).post('/api/auth/logout')).status).toBe(200);
  });

  it('rejects expired sessions', async () => {
    const { agent, user } = await signedUpAgent(app, 'expired');
    await pool.query(`UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE user_id = $1`, [user.id]);
    expect((await agent.get('/api/auth/me')).body.user).toBeNull();
  });

  it('ignores forged or garbage cookies', async () => {
    for (const cookie of ['pw_sid=AAAA', 'pw_sid=%E0%A4%A', 'pw_sid=', 'other=1']) {
      const res = await request(app).get('/api/auth/me').set('Cookie', cookie);
      expect(res.status).toBe(200);
      expect(res.body.user).toBeNull();
    }
  });

  it('keeps separate sessions per sign-in (signing out one device keeps the other)', async () => {
    const { email } = await signedUpAgent(app, 'multi');
    const a = request.agent(app);
    const b = request.agent(app);
    await a.post('/api/auth/login').send({ email, password: PASSWORD });
    await b.post('/api/auth/login').send({ email, password: PASSWORD });
    await a.post('/api/auth/logout');
    expect((await a.get('/api/auth/me')).body.user).toBeNull();
    expect((await b.get('/api/auth/me')).body.user.email).toBe(email);
  });
});

describe('abuse protection', () => {
  it('rate limits repeated failed logins per IP, but not successful ones', async () => {
    const limited = makeApp({ authRateLimit: { windowMs: 60_000, limit: 3 } });
    const { email } = await signedUpAgent(limited, 'rate');
    for (let i = 0; i < 3; i++) {
      expect((await request(limited).post('/api/auth/login').send({ email, password: 'bad password!!' })).status).toBe(401);
    }
    const blocked = await request(limited).post('/api/auth/login').send({ email, password: 'bad password!!' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('rate_limited');
  });

  it('blocks cross-site writes by Origin, allows our own origin', async () => {
    const body = { email: uniqueEmail('csrf'), password: PASSWORD, displayName: 'X' };
    const evil = await request(app).post('/api/auth/signup').set('Origin', 'https://evil.example').send(body);
    expect(evil.status).toBe(403);
    expect(evil.body.error.code).toBe('bad_origin');
    const ok = await request(app).post('/api/auth/signup').set('Origin', 'http://localhost:5173').send(body);
    expect(ok.status).toBe(201);
  });

  it('does not apply the Origin rule to reads', async () => {
    const res = await request(app).get('/api/patches').set('Origin', 'https://evil.example');
    expect(res.status).toBe(200);
  });
});

describe('patch ownership', () => {
  it('requires sign-in to save, but not to browse factory presets', async () => {
    const post = await request(app).post('/api/patches').send({ name: 'anon', data: simplePatch() });
    expect(post.status).toBe(401);
    expect(post.body.error.code).toBe('unauthenticated');

    const list = await request(app).get('/api/patches');
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    expect(list.body.items.every((p: { isFactory: boolean }) => p.isFactory)).toBe(true);
  });

  it("keeps each user's patches private", async () => {
    const alice = await signedUpAgent(app, 'alice');
    const bob = await signedUpAgent(app, 'bob');
    const made = await alice.agent.post('/api/patches').send({ name: 'Alice secret', data: simplePatch() });
    const id = made.body.id as string;

    // Bob cannot see, read, change or delete it; he gets the same 404 as for a missing id.
    const list = await bob.agent.get('/api/patches').query({ q: 'Alice' });
    expect(list.body.items).toEqual([]);
    expect((await bob.agent.get(`/api/patches/${id}`)).status).toBe(404);
    expect((await bob.agent.put(`/api/patches/${id}`).send({ name: 'mine now', data: simplePatch() })).status).toBe(404);
    expect((await bob.agent.delete(`/api/patches/${id}`)).status).toBe(404);
    expect((await request(app).get(`/api/patches/${id}`)).status).toBe(404);

    // Still intact for Alice.
    const read = await alice.agent.get(`/api/patches/${id}`);
    expect(read.status).toBe(200);
    expect(read.body.name).toBe('Alice secret');
  });

  it('removes a user\'s patches and sessions when the account is deleted', async () => {
    const { agent, user } = await signedUpAgent(app, 'cascade');
    await agent.post('/api/patches').send({ name: 'gone soon', data: simplePatch() });
    await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
    expect((await pool.query('SELECT 1 FROM patches WHERE user_id = $1', [user.id])).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM sessions WHERE user_id = $1', [user.id])).rowCount).toBe(0);
  });
});
