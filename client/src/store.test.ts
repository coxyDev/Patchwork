// Editor store tests: patch editing rules (cables, cycles, dirty tracking) and parameter mapping. They run without a
// browser or audio: the store only creates the audio engine when the user powers on, which these tests never do.
import { beforeEach, describe, expect, it } from 'vitest';
import { validatePatchData } from '@patchwork/shared';
import { useSynth } from './store';
import { formatValue, fromUnit, noteName, toUnit } from './lib/params';
import { MODULE_DEFS } from '@patchwork/shared';

// Shorthand for the current store state; call it fresh each time, as state objects are replaced on every change.
const s = () => useSynth.getState();

beforeEach(() => {
  s().newPatch();
});

describe('patch editing', () => {
  it('adds modules with default params and marks the patch dirty', () => {
    const id = s().addModule('vco', 10, 20);
    const mod = s().patch.modules.find((m) => m.id === id)!;
    expect(mod.type).toBe('vco');
    expect(mod.params.level).toBe(0.5);
    expect(s().dirty).toBe(true);
  });

  it('connects in either drag direction and normalises to output -> input', () => {
    const osc = s().addModule('vco', 0, 0);
    const out = s().addModule('output', 300, 0);
    expect(s().connect({ module: out, port: 'in' }, { module: osc, port: 'out' }).ok).toBe(true);
    expect(s().patch.cables[0]).toMatchObject({ from: { module: osc, port: 'out' }, to: { module: out, port: 'in' } });
    expect(validatePatchData(s().patch).ok).toBe(true);
  });

  it('refuses output->output, input->input and duplicate cables', () => {
    const a = s().addModule('vco', 0, 0);
    const b = s().addModule('vco', 0, 200);
    const f = s().addModule('vcf', 300, 0);
    expect(s().connect({ module: a, port: 'out' }, { module: b, port: 'out' }).ok).toBe(false);
    expect(s().connect({ module: f, port: 'in' }, { module: f, port: 'cutoff' }).ok).toBe(false);
    expect(s().connect({ module: a, port: 'out' }, { module: f, port: 'in' }).ok).toBe(true);
    const dup = s().connect({ module: a, port: 'out' }, { module: f, port: 'in' });
    expect(dup.ok).toBe(false);
    expect(s().patch.cables).toHaveLength(1);
  });

  it('refuses feedback loops but allows them through a delay', () => {
    const f = s().addModule('vcf', 0, 0);
    const v = s().addModule('vca', 300, 0);
    expect(s().connect({ module: f, port: 'out' }, { module: v, port: 'in' }).ok).toBe(true);
    const loop = s().connect({ module: v, port: 'out' }, { module: f, port: 'in' });
    expect(loop.ok).toBe(false);

    const d = s().addModule('delay', 600, 0);
    expect(s().connect({ module: v, port: 'out' }, { module: d, port: 'in' }).ok).toBe(true);
    expect(s().connect({ module: d, port: 'out' }, { module: f, port: 'in' }).ok).toBe(true);
    expect(validatePatchData(s().patch).ok).toBe(true);
  });

  it('removing a module removes its cables', () => {
    const a = s().addModule('vco', 0, 0);
    const b = s().addModule('output', 300, 0);
    s().connect({ module: a, port: 'out' }, { module: b, port: 'in' });
    s().removeModule(a);
    expect(s().patch.modules).toHaveLength(1);
    expect(s().patch.cables).toHaveLength(0);
  });

  it('unplugs every cable at a port', () => {
    const a = s().addModule('vco', 0, 0);
    const o1 = s().addModule('output', 300, 0);
    const o2 = s().addModule('output', 300, 200);
    s().connect({ module: a, port: 'out' }, { module: o1, port: 'in' });
    s().connect({ module: a, port: 'out' }, { module: o2, port: 'in' });
    s().removeCablesAtPort(a, 'out');
    expect(s().patch.cables).toHaveLength(0);
  });

  it('loadPatch normalises missing params and resets dirty/running state', () => {
    s().loadPatch({
      id: 'x',
      name: 'Old',
      isFactory: false,
      data: { version: 1, modules: [{ id: 'f', type: 'vcf', x: 0, y: 0, params: { cutoff: 500 } }], cables: [] },
    });
    const f = s().patch.modules[0]!;
    expect(f.params.cutoff).toBe(500);
    expect(f.params.resonance).toBeDefined();
    expect(s().dirty).toBe(false);
    expect(s().patchName).toBe('Old');
  });

  it('keeps untouched module objects referentially stable on param change', () => {
    const a = s().addModule('vco', 0, 0);
    const b = s().addModule('lfo', 200, 0);
    const before = s().patch.modules.find((m) => m.id === b);
    s().setParam(a, 'level', 0.9);
    expect(s().patch.modules.find((m) => m.id === b)).toBe(before);
  });
});

describe('param mapping', () => {
  const cutoff = MODULE_DEFS.vcf.params.find((p) => p.id === 'cutoff')!;
  const octave = MODULE_DEFS.vco.params.find((p) => p.id === 'octave')!;

  it('round-trips log and linear params', () => {
    for (const v of [20, 440, 1000, 20000]) expect(fromUnit(cutoff, toUnit(cutoff, v))).toBeCloseTo(v, 3);
    expect(toUnit(cutoff, 20)).toBe(0);
    expect(toUnit(cutoff, 20000)).toBe(1);
  });

  it('quantises stepped params and clamps', () => {
    expect(fromUnit(octave, 0.5)).toBe(0);
    expect(fromUnit(octave, 1.5)).toBe(3);
    expect(fromUnit(octave, -1)).toBe(-3);
  });

  it('formats values and note names', () => {
    expect(formatValue(cutoff, 1000)).toBe('1k');
    expect(formatValue(cutoff, 440)).toBe('440');
    expect(noteName(0)).toBe('C4');
    expect(noteName(-1)).toBe('B3');
    expect(noteName(15)).toBe('D#5');
  });
});
