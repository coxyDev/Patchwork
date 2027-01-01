/**
 * The saved-patch format: a list of module instances plus the cables between them. The same
 * schema and validator run in the browser (before saving) and on the server (before storing),
 * so the API can never hold a patch the editor cannot open.
 */
import { z } from 'zod';
import { MODULE_DEFS, MODULE_TYPES, defaultParams, getModuleDef, type ModuleType } from './catalog';
import { hasCycle } from './graph';

// Bump PATCH_VERSION when the saved format changes incompatibly, and add a migration for old patches.
export const PATCH_VERSION = 1;
// Generous for real patches, small enough that one save cannot be used to store or compute something huge.
export const MAX_MODULES = 128;
export const MAX_CABLES = 512;

// Ids come from the client but are later used as map keys and in error messages, so keep them plain.
const idSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/, 'ids may only use letters, numbers, - and _');

export const PortRefSchema = z.object({ module: idSchema, port: z.string().min(1).max(32) });

export const ModuleInstanceSchema = z.object({
  id: idSchema,
  type: z.enum(MODULE_TYPES),
  // Canvas position in pixels. Bounded so a bad value cannot push a module out of reach.
  x: z.number().finite().min(-10000).max(10000),
  y: z.number().finite().min(-10000).max(10000),
  // Parameter values by id. Names and ranges are checked against the catalog in validatePatchData.
  params: z.record(z.string(), z.number().finite()),
});

export const CableSchema = z.object({
  id: idSchema,
  from: PortRefSchema,
  to: PortRefSchema,
});

export const PatchDataSchema = z.object({
  version: z.literal(PATCH_VERSION),
  modules: z.array(ModuleInstanceSchema).max(MAX_MODULES),
  cables: z.array(CableSchema).max(MAX_CABLES),
});

export type PortRef = z.infer<typeof PortRefSchema>;
export type ModuleInstance = z.infer<typeof ModuleInstanceSchema>;
export type Cable = z.infer<typeof CableSchema>;
export type PatchData = z.infer<typeof PatchDataSchema>;

/** The body of POST/PUT /api/patches. `data` stays `unknown` here and is checked by `validatePatchData`. */
export const PatchInputSchema = z.object({
  name: z.string().trim().min(1, 'name is required').max(100),
  description: z.string().max(500).default(''),
  data: z.unknown(),
});
export type PatchInput = z.infer<typeof PatchInputSchema>;

/** A blank canvas. */
export function emptyPatch(): PatchData {
  return { version: PATCH_VERSION, modules: [], cables: [] };
}

export type ValidationResult =
  | { ok: true; data: PatchData }
  | { ok: false; errors: string[] };

/**
 * Structural (Zod) and semantic validation of patch data.
 * Structure: right types, sizes and id format. Semantics: modules and params exist in the catalog
 * and are in range, ids are unique, every cable joins a real output to a real input, and there
 * is no delay-free feedback loop. Reports at most 20 problems, so a hostile body cannot make the
 * error response huge.
 */
export function validatePatchData(input: unknown): ValidationResult {
  const parsed = PatchDataSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.') || 'patch'}: ${i.message}`),
    };
  }
  const data = parsed.data;
  const errors: string[] = [];

  const moduleById = new Map<string, ModuleInstance>();
  for (const m of data.modules) {
    if (moduleById.has(m.id)) errors.push(`duplicate module id "${m.id}"`);
    moduleById.set(m.id, m);

    const def = MODULE_DEFS[m.type];
    const known = new Map(def.params.map((pd) => [pd.id, pd]));
    for (const [name, value] of Object.entries(m.params)) {
      const pd = known.get(name);
      if (!pd) {
        errors.push(`module "${m.id}" (${m.type}) has unknown param "${name}"`);
      } else if (value < pd.min - 1e-9 || value > pd.max + 1e-9) {
        errors.push(`module "${m.id}" param "${name}" = ${value} is outside ${pd.min}..${pd.max}`);
      }
    }
  }

  const cableIds = new Set<string>();
  const pairs = new Set<string>();
  for (const c of data.cables) {
    if (cableIds.has(c.id)) errors.push(`duplicate cable id "${c.id}"`);
    cableIds.add(c.id);

    const from = moduleById.get(c.from.module);
    const to = moduleById.get(c.to.module);
    if (!from) errors.push(`cable "${c.id}" starts at missing module "${c.from.module}"`);
    if (!to) errors.push(`cable "${c.id}" ends at missing module "${c.to.module}"`);
    if (from && !getModuleDef(from.type)?.outputs.some((o) => o.id === c.from.port)) {
      errors.push(`cable "${c.id}": "${c.from.port}" is not an output of ${from.type}`);
    }
    if (to && !getModuleDef(to.type)?.inputs.some((i) => i.id === c.to.port)) {
      errors.push(`cable "${c.id}": "${c.to.port}" is not an input of ${to.type}`);
    }
    const key = `${c.from.module}.${c.from.port}>${c.to.module}.${c.to.port}`;
    if (pairs.has(key)) errors.push(`duplicate cable ${key}`);
    pairs.add(key);
  }

  if (errors.length === 0 && hasCycle(data)) {
    errors.push('patch contains a feedback loop; route it through a Delay module');
  }

  return errors.length ? { ok: false, errors: errors.slice(0, 20) } : { ok: true, data };
}

/**
 * Fill in params added to the catalog after a patch was saved, so patches saved by an older
 * version of the app still load with sensible defaults for new knobs.
 */
export function normalizePatch(data: PatchData): PatchData {
  return {
    ...data,
    modules: data.modules.map((m) => ({
      ...m,
      params: { ...defaultParams(m.type as ModuleType), ...m.params },
    })),
  };
}
