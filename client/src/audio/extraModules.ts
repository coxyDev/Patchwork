/**
 * Factories for the modules added after the first fifteen (the ones defined in shared/src/defs). Nearly all of
 * them are AudioWorklet processors (public/worklets/*.js) wrapped by `workletModule`; the two hand controls
 * are plain Web Audio constant sources.
 *
 * The jack ids listed for each module must match the catalog, in the same order as the processor's inputs and
 * outputs. The test in shared/src/shared.test.ts and the typechecker keep the two lists honest.
 */
import type { ExtraModuleType } from '@patchwork/shared';
import { constantSource, ramp, safeDisconnect } from './helpers';
import type { ModuleFactory } from './types';
import { workletModule } from './worklet';

/** A module whose whole sound is one worklet processor. */
const processor =
  (type: ExtraModuleType, name: string, inputs: string[], outputs: string[] = ['out']): ModuleFactory =>
  (args) =>
    workletModule(args, { type, processor: name, inputs, outputs });

const knob: ModuleFactory = ({ ctx, params }) => {
  const src = constantSource(ctx, params.value ?? 0);
  return {
    inputs: {},
    outputs: { out: src },
    setParam(id, value) {
      if (id === 'value') ramp(src.offset, ctx, value, 0.01);
    },
    dispose() {
      src.stop();
      safeDisconnect(src);
    },
  };
};

const gateswitch: ModuleFactory = ({ ctx, params }) => {
  const src = constantSource(ctx, (params.on ?? 0) >= 0.5 ? 1 : 0);
  return {
    inputs: {},
    outputs: { out: src },
    setParam(id, value) {
      if (id === 'on') src.offset.setValueAtTime(value >= 0.5 ? 1 : 0, ctx.currentTime);
    },
    dispose() {
      src.stop();
      safeDisconnect(src);
    },
  };
};

export const EXTRA_FACTORIES: Record<ExtraModuleType, ModuleFactory> = {
  // Controllers
  stepseq: processor('stepseq', 'stepseq-processor', ['clock', 'reset'], ['pitch', 'gate', 'pos']),
  knob,
  gateswitch,
  // Logic & timing
  clock: processor('clock', 'clock-processor', ['run'], ['clock', 'div2', 'div4', 'div8']),
  divider: processor('divider', 'divider-processor', ['in', 'reset'], ['a', 'b', 'c', 'd']),
  euclid: processor('euclid', 'euclid-processor', ['clock', 'reset'], ['out', 'inv']),
  logic: processor('logic', 'logic-processor', ['a', 'b'], ['and', 'or', 'xor', 'nota']),
  bernoulli: processor('bernoulli', 'bernoulli-processor', ['in'], ['a', 'b']),
  compare: processor('compare', 'compare-processor', ['in', 'thr'], ['gate', 'inv']),
  // Modulators
  func: processor('func', 'func-processor', ['trig'], ['out', 'eor', 'eoc']),
  wander: processor('wander', 'wander-processor', ['clk'], ['out', 'steps']),
  chaos: processor('chaos', 'chaos-processor', [], ['x', 'y', 'z']),
  follower: processor('follower', 'follower-processor', ['in']),
  // Sources
  fmop: processor('fmop', 'fmop-processor', ['pitch', 'mod', 'index']),
  string: processor('string', 'string-processor', ['pitch', 'trig', 'in']),
  kick: processor('kick', 'kick-processor', ['trig']),
  swarm: processor('swarm', 'swarm-processor', ['pitch']),
  // Processors
  slew: processor('slew', 'slew-processor', ['in']),
  samplehold: processor('samplehold', 'samplehold-processor', ['in', 'trig']),
  quantizer: processor('quantizer', 'quantizer-processor', ['in'], ['out', 'trig']),
  lpg: processor('lpg', 'lpg-processor', ['in', 'cv']),
  fold: processor('fold', 'fold-processor', ['in', 'fold']),
  bitcrush: processor('bitcrush', 'bitcrush-processor', ['in']),
  ringmod: processor('ringmod', 'ring-processor', ['a', 'b']),
  blend: processor('blend', 'blend-processor', ['a', 'b', 'cv']),
  vowel: processor('vowel', 'vowel-processor', ['in', 'shift']),
  // Effects
  chorus: processor('chorus', 'chorus-processor', ['in']),
  phaser: processor('phaser', 'phaser-processor', ['in']),
  freqshift: processor('freqshift', 'freqshift-processor', ['in', 'shift']),
  grains: processor('grains', 'grains-processor', ['in']),
};
