/**
 * Checks, against a stand-in for the browser's audio classes, that every module's factory exposes exactly the
 * jacks the catalog lists (a misspelt jack id would otherwise only show up as a cable that silently does nothing),
 * and that knobs and cleanup run without throwing.
 */
import { describe, expect, it } from 'vitest';
import { MODULE_DEFS, MODULE_TYPES, defaultParams } from '@patchwork/shared';
import { EXTRA_FACTORIES } from './extraModules';
import { createModule } from './modules';

const param = () => ({
  value: 0,
  setTargetAtTime() {},
  setValueAtTime() {},
  cancelScheduledValues() {},
  linearRampToValueAtTime() {},
  exponentialRampToValueAtTime() {},
});
const node = (): Record<string, unknown> => ({
  connect: () => undefined,
  disconnect: () => undefined,
  start: () => undefined,
  stop: () => undefined,
  gain: param(),
  offset: param(),
  frequency: param(),
  detune: param(),
  Q: param(),
  delayTime: param(),
  curve: null,
  buffer: null,
  port: { postMessage: () => undefined, onmessage: null },
});
class FakeWorkletNode {
  parameters = { get: () => param() };
  port = { postMessage: () => undefined, onmessage: null };
  connect() {}
  disconnect() {}
}
const fakeCtx = new Proxy(
  { currentTime: 0, sampleRate: 48000, destination: node() },
  { get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : () => node()) },
) as unknown as AudioContext;
(globalThis as Record<string, unknown>).AudioWorkletNode = FakeWorkletNode;

describe('module factories', () => {
  // Only the newer modules: the original fifteen use real node graphs that this stand-in is too thin to fake.
  it.each(MODULE_TYPES.filter((t) => t in EXTRA_FACTORIES).map((t) => [t]))('%s exposes the jacks the catalog lists', (type) => {
    const def = MODULE_DEFS[type];
    const inst = createModule(type, { ctx: fakeCtx, master: node() as unknown as AudioNode, params: defaultParams(type) });
    expect(Object.keys(inst.inputs).sort()).toEqual(def.inputs.map((i) => i.id).sort());
    expect(Object.keys(inst.outputs).sort()).toEqual(def.outputs.map((o) => o.id).sort());
    for (const p of def.params) inst.setParam(p.id, p.default);
    inst.dispose();
  });
});
