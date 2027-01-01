// Tests for the shared package: the module catalog, patch validation and cycle detection, which both the server
// and the client rely on, so a mistake here would show up on both sides.
import { describe, expect, it } from 'vitest';
import {
  FACTORY_PRESETS,
  MODULE_DEFS,
  MODULE_TYPES,
  defaultParams,
  emptyPatch,
  hasCycle,
  normalizePatch,
  validatePatchData,
  wouldCreateCycle,
  type PatchData,
} from './index';

function mod(id: string, type: (typeof MODULE_TYPES)[number]) {
  return { id, type, x: 0, y: 0, params: defaultParams(type) };
}
function cable(id: string, fm: string, fp: string, tm: string, tp: string) {
  return { id, from: { module: fm, port: fp }, to: { module: tm, port: tp } };
}

describe('catalog', () => {
  it('has a definition for every module type with unique port and param ids', () => {
    for (const type of MODULE_TYPES) {
      const def = MODULE_DEFS[type];
      expect(def.type).toBe(type);
      const ports = [...def.inputs, ...def.outputs].map((p) => p.id);
      expect(new Set(ports).size).toBe(ports.length);
      expect(new Set(def.params.map((p) => p.id)).size).toBe(def.params.length);
      for (const p of def.params) {
        expect(p.default).toBeGreaterThanOrEqual(p.min);
        expect(p.default).toBeLessThanOrEqual(p.max);
        if (p.curve === 'log') expect(p.min).toBeGreaterThan(0);
      }
    }
  });
});

describe('factory presets', () => {
  it.each(FACTORY_PRESETS.map((p) => [p.key, p] as const))('%s validates', (_key, preset) => {
    const result = validatePatchData(preset.data);
    expect(result.ok ? [] : result.errors).toEqual([]);
  });
});

describe('validatePatchData', () => {
  it('accepts an empty patch', () => {
    expect(validatePatchData(emptyPatch()).ok).toBe(true);
  });

  it('rejects garbage', () => {
    expect(validatePatchData({ nope: true }).ok).toBe(false);
    expect(validatePatchData(null).ok).toBe(false);
  });

  it('rejects out-of-range and unknown params', () => {
    const patch: PatchData = { ...emptyPatch(), modules: [mod('a', 'vco')] };
    patch.modules[0]!.params.level = 5;
    patch.modules[0]!.params.bogus = 1;
    const r = validatePatchData(patch);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.join('\n')).toContain('outside');
      expect(r.errors.join('\n')).toContain('unknown param');
    }
  });

  it('rejects cables to ports that do not exist or point the wrong way', () => {
    const patch: PatchData = {
      ...emptyPatch(),
      modules: [mod('a', 'vco'), mod('b', 'vcf')],
      cables: [cable('c1', 'a', 'pitch', 'b', 'in'), cable('c2', 'a', 'out', 'ghost', 'in')],
    };
    const r = validatePatchData(patch);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects duplicate cables and duplicate ids', () => {
    const patch: PatchData = {
      ...emptyPatch(),
      modules: [mod('a', 'vco'), mod('a', 'vcf')],
    };
    expect(validatePatchData(patch).ok).toBe(false);

    const dup: PatchData = {
      ...emptyPatch(),
      modules: [mod('a', 'vco'), mod('b', 'vcf')],
      cables: [cable('c1', 'a', 'out', 'b', 'in'), cable('c2', 'a', 'out', 'b', 'in')],
    };
    expect(validatePatchData(dup).ok).toBe(false);
  });

  it('rejects delay-free feedback loops', () => {
    const patch: PatchData = {
      ...emptyPatch(),
      modules: [mod('f', 'vcf'), mod('g', 'vca')],
      cables: [cable('c1', 'f', 'out', 'g', 'in'), cable('c2', 'g', 'out', 'f', 'in')],
    };
    const r = validatePatchData(patch);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(' ')).toContain('feedback');
  });
});

describe('cycle detection', () => {
  const base: PatchData = {
    ...emptyPatch(),
    modules: [mod('a', 'vcf'), mod('b', 'vca'), mod('d', 'delay')],
    cables: [cable('c1', 'a', 'out', 'b', 'in')],
  };

  it('flags a direct loop and self loop', () => {
    expect(wouldCreateCycle(base, 'b', 'a')).toBe(true);
    expect(wouldCreateCycle(base, 'a', 'a')).toBe(true);
    expect(wouldCreateCycle(base, 'a', 'b')).toBe(false);
  });

  it('allows loops that run through a delay', () => {
    const withDelay: PatchData = {
      ...base,
      cables: [cable('c1', 'a', 'out', 'b', 'in'), cable('c2', 'b', 'out', 'd', 'in')],
    };
    // d -> a closes the loop but the delay breaks it
    expect(wouldCreateCycle(withDelay, 'd', 'a')).toBe(false);
    expect(wouldCreateCycle(withDelay, 'd', 'd')).toBe(false);
    const closed = { ...withDelay, cables: [...withDelay.cables, cable('c3', 'd', 'out', 'a', 'in')] };
    expect(hasCycle(closed)).toBe(false);
    expect(validatePatchData(closed).ok).toBe(true);
  });
});

describe('normalizePatch', () => {
  it('fills missing params with defaults', () => {
    const patch: PatchData = {
      ...emptyPatch(),
      modules: [{ id: 'a', type: 'vcf', x: 0, y: 0, params: { cutoff: 500 } }],
    };
    const n = normalizePatch(patch);
    expect(n.modules[0]!.params.cutoff).toBe(500);
    expect(n.modules[0]!.params.resonance).toBe(MODULE_DEFS.vcf.params.find((p) => p.id === 'resonance')!.default);
  });
});
