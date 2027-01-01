/** REST routes for patches (mounted at /api/patches). See the doc comment on `patchesRouter` for who may do what. */
import { Router } from 'express';
import { z } from 'zod';
import { PatchInputSchema, validatePatchData } from '@patchwork/shared';
import { requireUser } from '../auth/middleware';
import { HttpError } from '../errors';
import type { Repo } from '../repo';

// Reject malformed ids up front: Postgres would otherwise throw on a non-UUID and return a 500.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ListQuery = z.object({
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

function parseId(raw: unknown): string {
  if (typeof raw !== 'string' || !UUID.test(raw)) {
    throw new HttpError(400, 'invalid_id', 'Patch id must be a UUID');
  }
  return raw;
}

/**
 * Validate a request body in two layers: Zod checks the shape (name length, types), then
 * `validatePatchData` checks the patch itself against the module catalog (known module types,
 * parameters in range, cables between real jacks of matching type, no feedback loops). Together
 * they guarantee that anything stored is a patch the client can load.
 */
function parseBody(body: unknown) {
  const input = PatchInputSchema.parse(body);
  const result = validatePatchData(input.data);
  if (!result.ok) {
    throw new HttpError(400, 'invalid_patch', 'Patch data is not valid', result.errors);
  }
  return { name: input.name, description: input.description, data: result.data };
}

/**
 * Reading is open to everyone for factory presets; a signed-in user also sees
 * their own patches. Writing needs an account, and you can only touch your own.
 * Someone else's patch id answers 404, the same as an id that does not exist.
 */
export function patchesRouter(repo: Repo): Router {
  const router = Router();

  // `no-store` on reads: the result depends on who is signed in, so it must not be cached or shared.
  router.get('/', async (req, res) => {
    const query = ListQuery.parse(req.query);
    res.set('Cache-Control', 'no-store');
    res.json(
      await repo.list({ userId: req.user?.id ?? null, q: query.q || undefined, limit: query.limit, offset: query.offset }),
    );
  });

  router.get('/:id', async (req, res) => {
    const patch = await repo.get(parseId(req.params.id), req.user?.id ?? null);
    if (!patch) throw new HttpError(404, 'not_found', 'Patch not found');
    res.set('Cache-Control', 'no-store').json(patch);
  });

  router.post('/', requireUser, async (req, res) => {
    const created = await repo.create(req.user!.id, parseBody(req.body));
    res.status(201).location(`/api/patches/${created.id}`).json(created);
  });

  router.put('/:id', requireUser, async (req, res) => {
    const id = parseId(req.params.id);
    const updated = await repo.update(id, req.user!.id, parseBody(req.body));
    if (updated === null) throw new HttpError(404, 'not_found', 'Patch not found');
    if (updated === 'forbidden') {
      throw new HttpError(403, 'read_only', 'Factory presets are read-only; save a copy instead');
    }
    res.json(updated);
  });

  router.delete('/:id', requireUser, async (req, res) => {
    const outcome = await repo.remove(parseId(req.params.id), req.user!.id);
    if (outcome === 'missing') throw new HttpError(404, 'not_found', 'Patch not found');
    if (outcome === 'forbidden') {
      throw new HttpError(403, 'read_only', 'Factory presets cannot be deleted');
    }
    res.status(204).end();
  });

  return router;
}
