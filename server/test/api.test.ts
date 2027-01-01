// API tests against a real PostgreSQL (see global-setup.ts) and the real Express app, with no mocks, so the SQL,
// validation and HTTP behaviour are all exercised together. Account behaviour is in auth.test.ts.
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FACTORY_PRESETS, defaultParams, emptyPatch, type PatchData, type PatchRecord } from '@patchwork/shared';
import { migrate } from '../src/db';
import { createRepo } from '../src/repo';
import { makeApp, pool, signedUpAgent, simplePatch } from './helpers';

const app = makeApp();

beforeAll(async () => {
  await migrate(pool);
  await createRepo(pool).seedFactory();
});

afterAll(async () => {
  await pool.end();
});

describe('infrastructure', () => {
  it('reports liveness without touching the database', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('reports database health separately', async () => {
    const res = await request(app).get('/api/health/db');
    expect(res.status).toBe(200);
    expect(res.body.database).toBe('up');
  });

  it('serves the module catalog', async () => {
    const res = await request(app).get('/api/modules');
    expect(res.status).toBe(200);
    expect(res.body.modules.map((m: { type: string }) => m.type)).toContain('vco');
  });

  it('is idempotent to migrate and seed again', async () => {
    expect(await migrate(pool)).toEqual([]);
    await createRepo(pool).seedFactory();
    const res = await request(app).get('/api/patches').query({ limit: 100 });
    expect(res.body.items.filter((p: { isFactory: boolean }) => p.isFactory)).toHaveLength(FACTORY_PRESETS.length);
  });

  it('returns JSON 404 for unknown routes', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('not_found');
  });

  it('sends security headers', async () => {
    const res = await request(app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('patch CRUD (signed in)', () => {
  let created: PatchRecord;
  const ctx = {} as Awaited<ReturnType<typeof signedUpAgent>>;

  beforeAll(async () => {
    Object.assign(ctx, await signedUpAgent(app, 'crud'));
  });

  it('creates a patch owned by the caller', async () => {
    const res = await ctx.agent
      .post('/api/patches')
      .send({ name: '  My Drone  ', description: 'low and slow', data: simplePatch() });
    expect(res.status).toBe(201);
    expect(res.headers.location).toBe(`/api/patches/${res.body.id}`);
    expect(res.body.name).toBe('My Drone');
    expect(res.body.isFactory).toBe(false);
    created = res.body;
  });

  it('reads it back', async () => {
    const res = await ctx.agent.get(`/api/patches/${created.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(created.data);
  });

  it('lists it with a module count, own patches before factory ones', async () => {
    const res = await ctx.agent.get('/api/patches');
    expect(res.body.items[0].id).toBe(created.id);
    expect(res.body.items[0].moduleCount).toBe(2);
    expect(res.body.items[0]).not.toHaveProperty('data');
    expect(res.body.total).toBe(1 + FACTORY_PRESETS.length);
  });

  it('searches by name and treats LIKE wildcards literally', async () => {
    const hit = await ctx.agent.get('/api/patches').query({ q: 'drone' });
    expect(hit.body.items.map((p: { id: string }) => p.id)).toEqual([created.id]);
    const wildcard = await ctx.agent.get('/api/patches').query({ q: '%' });
    expect(wildcard.body.items).toEqual([]);
  });

  it('paginates', async () => {
    const res = await ctx.agent.get('/api/patches').query({ limit: 2, offset: 1 });
    expect(res.body.items).toHaveLength(2);
    expect(res.body.total).toBe(1 + FACTORY_PRESETS.length);
  });

  it('updates it', async () => {
    const data = simplePatch();
    data.modules[0]!.params.level = 0.9;
    const res = await ctx.agent.put(`/api/patches/${created.id}`).send({ name: 'Renamed', description: '', data });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('Renamed');
    expect(res.body.data.modules[0].params.level).toBe(0.9);
  });

  it('deletes it', async () => {
    expect((await ctx.agent.delete(`/api/patches/${created.id}`)).status).toBe(204);
    expect((await ctx.agent.get(`/api/patches/${created.id}`)).status).toBe(404);
    expect((await ctx.agent.delete(`/api/patches/${created.id}`)).status).toBe(404);
  });
});

describe('validation and protection', () => {
  const ctx = {} as Awaited<ReturnType<typeof signedUpAgent>>;
  beforeAll(async () => {
    Object.assign(ctx, await signedUpAgent(app, 'valid'));
  });

  it('rejects invalid patch data with details', async () => {
    const data = simplePatch();
    data.cables[0]!.to.port = 'nope';
    const res = await ctx.agent.post('/api/patches').send({ name: 'bad', data });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_patch');
    expect(res.body.error.details.join(' ')).toContain('nope');
  });

  it('rejects feedback loops', async () => {
    const data: PatchData = {
      ...emptyPatch(),
      modules: [
        { id: 'a', type: 'vcf', x: 0, y: 0, params: defaultParams('vcf') },
        { id: 'b', type: 'vca', x: 0, y: 0, params: defaultParams('vca') },
      ],
      cables: [
        { id: 'c1', from: { module: 'a', port: 'out' }, to: { module: 'b', port: 'in' } },
        { id: 'c2', from: { module: 'b', port: 'out' }, to: { module: 'a', port: 'in' } },
      ],
    };
    expect((await ctx.agent.post('/api/patches').send({ name: 'loop', data })).status).toBe(400);
  });

  it('rejects a missing name, bad JSON and bad ids', async () => {
    expect((await ctx.agent.post('/api/patches').send({ data: simplePatch() })).status).toBe(400);
    const badJson = await ctx.agent.post('/api/patches').set('Content-Type', 'application/json').send('{oops');
    expect(badJson.status).toBe(400);
    expect(badJson.body.error.code).toBe('invalid_json');
    expect((await ctx.agent.get('/api/patches/not-a-uuid')).status).toBe(400);
    expect((await ctx.agent.get('/api/patches/00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('rejects bad list parameters', async () => {
    expect((await ctx.agent.get('/api/patches').query({ limit: 0 })).status).toBe(400);
    expect((await ctx.agent.get('/api/patches').query({ limit: 'x' })).status).toBe(400);
  });

  it('keeps factory presets read-only', async () => {
    const list = await ctx.agent.get('/api/patches').query({ limit: 100 });
    const factory = list.body.items.find((p: { isFactory: boolean }) => p.isFactory);
    const put = await ctx.agent.put(`/api/patches/${factory.id}`).send({ name: 'hacked', data: simplePatch() });
    expect(put.status).toBe(403);
    expect((await ctx.agent.delete(`/api/patches/${factory.id}`)).status).toBe(403);
  });
});
