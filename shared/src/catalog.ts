/**
 * Module catalog: the single source of truth for what modules exist, which
 * ports they expose and which parameters they carry. The client implements the
 * audio behaviour for each type; the server uses the same catalog to validate
 * patches before they reach the database.
 *
 * Signal conventions (like a real modular):
 *  - audio: ±1 signal
 *  - cv:    control voltage; pitch is 1 unit = 1 octave, 0 = C4
 *  - gate:  0 or 1
 * Every cable carries a plain signal, kinds are only a hint for colour/UX.
 */

export type PortKind = 'audio' | 'cv' | 'gate';

export interface PortDef {
  id: string;
  label: string;
  kind: PortKind;
}

export interface ParamDef {
  id: string;
  label: string;
  min: number;
  max: number;
  default: number;
  /** Quantisation step; 1 for integer params. */
  step?: number;
  curve?: 'linear' | 'log';
  unit?: string;
  /** If present the param is an enum stored as an index into this list. */
  options?: string[];
  /** Hidden params are persisted but not drawn as a generic knob. */
  hidden?: boolean;
}

export type ModuleCategory =
  | 'controller'
  | 'source'
  | 'modulator'
  | 'processor'
  | 'effect'
  | 'io';

export const MODULE_TYPES = [
  'keyboard',
  'sequencer',
  'vco',
  'noise',
  'lfo',
  'adsr',
  'vcf',
  'vca',
  'mixer',
  'attenuverter',
  'delay',
  'reverb',
  'distortion',
  'scope',
  'output',
] as const;

export type ModuleType = (typeof MODULE_TYPES)[number];

export interface ModuleDef {
  type: ModuleType;
  label: string;
  category: ModuleCategory;
  description: string;
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamDef[];
}

export const CATEGORY_LABELS: Record<ModuleCategory, string> = {
  controller: 'Controllers',
  source: 'Sources',
  modulator: 'Modulators',
  processor: 'Processors',
  effect: 'Effects',
  io: 'Utility & Output',
};

export const CATEGORY_ORDER: ModuleCategory[] = [
  'controller',
  'source',
  'modulator',
  'processor',
  'effect',
  'io',
];

/** Shorthand for defining a parameter: `p(id, label, min, max, default, extras)`. */
function p(
  id: string,
  label: string,
  min: number,
  max: number,
  def: number,
  extra: Partial<ParamDef> = {},
): ParamDef {
  return { id, label, min, max, default: def, ...extra };
}

const WAVES = ['Sin', 'Tri', 'Saw', 'Sqr'];

export const SEQ_STEPS = 8;
// Default step pitches in semitones from C4: a C minor 7th arpeggio (C, E-flat, G, B-flat, C, then back
// down), so a fresh sequencer sounds musical straight away.
const SEQ_DEFAULT_PITCHES = [0, 3, 7, 10, 12, 10, 7, 3];

// The sequencer stores each step as two hidden params (pitchN, onN) instead of a nested array, so
// every module keeps the same flat `params` shape and the same range validation as the rest.
const seqParams: ParamDef[] = [];
for (let i = 1; i <= SEQ_STEPS; i++) {
  seqParams.push(
    p(`pitch${i}`, `Pitch ${i}`, -24, 24, SEQ_DEFAULT_PITCHES[i - 1] ?? 0, {
      step: 1,
      unit: 'st',
      hidden: true,
    }),
  );
}
for (let i = 1; i <= SEQ_STEPS; i++) {
  seqParams.push(p(`on${i}`, `Step ${i}`, 0, 1, 1, { step: 1, hidden: true }));
}

const mixerParams: ParamDef[] = [1, 2, 3, 4].map((i) =>
  p(`level${i}`, `Ch ${i}`, 0, 1, 0.7),
);

export const MODULE_DEFS: Record<ModuleType, ModuleDef> = {
  keyboard: {
    type: 'keyboard',
    label: 'Keyboard',
    category: 'controller',
    description: 'Monophonic keyboard. Play with the on-screen keys or A-K / W-U on your computer keyboard.',
    inputs: [],
    outputs: [
      { id: 'pitch', label: 'Pitch', kind: 'cv' },
      { id: 'gate', label: 'Gate', kind: 'gate' },
    ],
    params: [
      p('octave', 'Octave', -3, 3, 0, { step: 1 }),
      p('glide', 'Glide', 0, 1, 0, { unit: 's' }),
    ],
  },
  sequencer: {
    type: 'sequencer',
    label: 'Sequencer',
    category: 'controller',
    description: '8-step pitch and gate sequencer with its own clock.',
    inputs: [],
    outputs: [
      { id: 'pitch', label: 'Pitch', kind: 'cv' },
      { id: 'gate', label: 'Gate', kind: 'gate' },
    ],
    params: [
      p('tempo', 'Tempo', 40, 240, 110, { step: 1, unit: 'bpm' }),
      p('steps', 'Steps', 1, SEQ_STEPS, SEQ_STEPS, { step: 1 }),
      p('gateLen', 'Gate', 0.05, 1, 0.5),
      p('octave', 'Octave', -2, 2, 0, { step: 1 }),
      ...seqParams,
    ],
  },
  vco: {
    type: 'vco',
    label: 'Oscillator',
    category: 'source',
    description: 'Voltage-controlled oscillator with 1V/oct pitch input and linear FM.',
    inputs: [
      { id: 'pitch', label: 'Pitch', kind: 'cv' },
      { id: 'fm', label: 'FM', kind: 'audio' },
    ],
    outputs: [{ id: 'out', label: 'Out', kind: 'audio' }],
    params: [
      p('wave', 'Wave', 0, 3, 2, { step: 1, options: WAVES }),
      p('octave', 'Octave', -3, 3, 0, { step: 1 }),
      p('coarse', 'Coarse', -12, 12, 0, { step: 1, unit: 'st' }),
      p('fine', 'Fine', -100, 100, 0, { step: 1, unit: 'ct' }),
      p('fmAmount', 'FM Amt', 0, 2000, 0, { unit: 'Hz' }),
      p('level', 'Level', 0, 1, 0.5),
    ],
  },
  noise: {
    type: 'noise',
    label: 'Noise',
    category: 'source',
    description: 'White and pink noise generator.',
    inputs: [],
    outputs: [{ id: 'out', label: 'Out', kind: 'audio' }],
    params: [
      p('color', 'Color', 0, 1, 0, { step: 1, options: ['White', 'Pink'] }),
      p('level', 'Level', 0, 1, 0.5),
    ],
  },
  lfo: {
    type: 'lfo',
    label: 'LFO',
    category: 'modulator',
    description: 'Low-frequency oscillator for vibrato, wobble and sweeps.',
    inputs: [],
    outputs: [{ id: 'out', label: 'Out', kind: 'cv' }],
    params: [
      p('wave', 'Wave', 0, 3, 0, { step: 1, options: WAVES }),
      p('rate', 'Rate', 0.05, 30, 2, { curve: 'log', unit: 'Hz' }),
      p('depth', 'Depth', 0, 1, 1),
    ],
  },
  adsr: {
    type: 'adsr',
    label: 'ADSR',
    category: 'modulator',
    description: 'Envelope generator. Patch a gate in; the envelope follows it.',
    inputs: [{ id: 'gate', label: 'Gate', kind: 'gate' }],
    outputs: [{ id: 'out', label: 'Out', kind: 'cv' }],
    params: [
      p('attack', 'Attack', 0.001, 5, 0.01, { curve: 'log', unit: 's' }),
      p('decay', 'Decay', 0.001, 5, 0.2, { curve: 'log', unit: 's' }),
      p('sustain', 'Sustain', 0, 1, 0.6),
      p('release', 'Release', 0.001, 8, 0.3, { curve: 'log', unit: 's' }),
    ],
  },
  vcf: {
    type: 'vcf',
    label: 'Filter',
    category: 'processor',
    description: 'Resonant filter with 1V/oct cutoff modulation.',
    inputs: [
      { id: 'in', label: 'In', kind: 'audio' },
      { id: 'cutoff', label: 'Cutoff', kind: 'cv' },
    ],
    outputs: [{ id: 'out', label: 'Out', kind: 'audio' }],
    params: [
      p('type', 'Mode', 0, 3, 0, { step: 1, options: ['LP', 'HP', 'BP', 'Notch'] }),
      p('cutoff', 'Cutoff', 20, 20000, 1000, { curve: 'log', unit: 'Hz' }),
      p('resonance', 'Reso', 0, 1, 0.2),
      p('cvAmount', 'CV Amt', 0, 4, 1, { unit: 'oct' }),
    ],
  },
  vca: {
    type: 'vca',
    label: 'VCA',
    category: 'processor',
    description: 'Amplifier. With a CV patched in, the CV sets the gain; unpatched it passes at unity.',
    inputs: [
      { id: 'in', label: 'In', kind: 'audio' },
      { id: 'cv', label: 'CV', kind: 'cv' },
    ],
    outputs: [{ id: 'out', label: 'Out', kind: 'audio' }],
    params: [p('level', 'Level', 0, 1.5, 1)],
  },
  mixer: {
    type: 'mixer',
    label: 'Mixer',
    category: 'processor',
    description: 'Four-channel mixer.',
    inputs: [1, 2, 3, 4].map((i) => ({ id: `in${i}`, label: `${i}`, kind: 'audio' as const })),
    outputs: [{ id: 'out', label: 'Out', kind: 'audio' }],
    params: [...mixerParams, p('master', 'Master', 0, 1.5, 1)],
  },
  attenuverter: {
    type: 'attenuverter',
    label: 'Attenuverter',
    category: 'processor',
    description: 'Scales, inverts and offsets any signal. Handy for shaping modulation.',
    inputs: [{ id: 'in', label: 'In', kind: 'cv' }],
    outputs: [{ id: 'out', label: 'Out', kind: 'cv' }],
    params: [
      p('gain', 'Gain', -2, 2, 1),
      p('offset', 'Offset', -1, 1, 0),
    ],
  },
  delay: {
    type: 'delay',
    label: 'Delay',
    category: 'effect',
    description: 'Feedback delay. Cables may loop through a delay without creating a cycle.',
    inputs: [{ id: 'in', label: 'In', kind: 'audio' }],
    outputs: [{ id: 'out', label: 'Out', kind: 'audio' }],
    params: [
      p('time', 'Time', 0.01, 1.5, 0.35, { curve: 'log', unit: 's' }),
      p('feedback', 'Feedback', 0, 0.95, 0.4),
      p('tone', 'Tone', 200, 12000, 4000, { curve: 'log', unit: 'Hz' }),
      p('mix', 'Mix', 0, 1, 0.35),
    ],
  },
  reverb: {
    type: 'reverb',
    label: 'Reverb',
    category: 'effect',
    description: 'Algorithmic-style convolution reverb.',
    inputs: [{ id: 'in', label: 'In', kind: 'audio' }],
    outputs: [{ id: 'out', label: 'Out', kind: 'audio' }],
    params: [
      p('decay', 'Decay', 0.3, 8, 2.5, { curve: 'log', unit: 's' }),
      p('mix', 'Mix', 0, 1, 0.3),
    ],
  },
  distortion: {
    type: 'distortion',
    label: 'Distortion',
    category: 'effect',
    description: 'Soft-clipping waveshaper.',
    inputs: [{ id: 'in', label: 'In', kind: 'audio' }],
    outputs: [{ id: 'out', label: 'Out', kind: 'audio' }],
    params: [
      p('drive', 'Drive', 1, 40, 4, { curve: 'log' }),
      p('level', 'Level', 0, 1, 0.6),
    ],
  },
  scope: {
    type: 'scope',
    label: 'Scope',
    category: 'io',
    description: 'Oscilloscope. Passes its input through so it can sit anywhere in a chain.',
    inputs: [{ id: 'in', label: 'In', kind: 'audio' }],
    outputs: [{ id: 'out', label: 'Thru', kind: 'audio' }],
    params: [p('timebase', 'Time', 2, 80, 20, { curve: 'log', unit: 'ms' })],
  },
  output: {
    type: 'output',
    label: 'Output',
    category: 'io',
    description: 'Sends audio to your speakers through a safety limiter.',
    inputs: [{ id: 'in', label: 'In', kind: 'audio' }],
    outputs: [],
    params: [p('volume', 'Volume', 0, 1, 0.6)],
  },
};

/** Look up a definition by a string that may not be a known type (untrusted data); undefined if it is not. */
export function getModuleDef(type: string): ModuleDef | undefined {
  return (MODULE_DEFS as Record<string, ModuleDef>)[type];
}

/** A fresh module's parameter values: every param at its catalog default. */
export function defaultParams(type: ModuleType): Record<string, number> {
  const out: Record<string, number> = {};
  for (const param of MODULE_DEFS[type].params) out[param.id] = param.default;
  return out;
}
