/**
 * Factory presets, installed into the database at startup (see repo.seedFactory) and shown to
 * every user as read-only starting points. Each doubles as an example of a classic patch.
 */
import { defaultParams, type ModuleType } from './catalog';
import { PATCH_VERSION, type PatchData } from './patch';

// Compact tuples keep the preset tables readable: [id, type, x, y, params overrides].
type ModSpec = [id: string, type: ModuleType, x: number, y: number, params?: Record<string, number>];
type CableSpec = [fromModule: string, fromPort: string, toModule: string, toPort: string];

/** Expand the compact tuples into a full patch, filling every unspecified param with its default. */
function build(mods: ModSpec[], cables: CableSpec[]): PatchData {
  return {
    version: PATCH_VERSION,
    modules: mods.map(([id, type, x, y, params]) => ({
      id,
      type,
      x,
      y,
      params: { ...defaultParams(type), ...params },
    })),
    cables: cables.map(([fm, fp, tm, tp], i) => ({
      id: `c${i + 1}`,
      from: { module: fm, port: fp },
      to: { module: tm, port: tp },
    })),
  };
}

export interface FactoryPreset {
  /** Stable identifier. The database upserts on this, so never change a key once shipped. */
  key: string;
  name: string;
  description: string;
  data: PatchData;
}

export const FACTORY_PRESETS: FactoryPreset[] = [
  {
    key: 'init-voice',
    name: 'Init Voice',
    description: 'Classic subtractive voice: keyboard, saw oscillator, filter and amp, shaped by one envelope.',
    data: build(
      [
        ['kb', 'keyboard', 40, 340],
        ['vco1', 'vco', 40, 40, { wave: 2, level: 0.6 }],
        ['vcf', 'vcf', 300, 40, { cutoff: 700, resonance: 0.35, cvAmount: 2.5 }],
        ['vca', 'vca', 560, 40],
        ['env', 'adsr', 560, 340, { attack: 0.01, decay: 0.3, sustain: 0.5, release: 0.4 }],
        ['out', 'output', 800, 40],
      ],
      [
        ['kb', 'pitch', 'vco1', 'pitch'],
        ['kb', 'gate', 'env', 'gate'],
        ['vco1', 'out', 'vcf', 'in'],
        ['vcf', 'out', 'vca', 'in'],
        ['vca', 'out', 'out', 'in'],
        ['env', 'out', 'vca', 'cv'],
        ['env', 'out', 'vcf', 'cutoff'],
      ],
    ),
  },
  {
    key: 'wobble-bass',
    name: 'Wobble Bass',
    description: 'A low saw bass with an LFO sweeping the filter and a little grit.',
    data: build(
      [
        ['kb', 'keyboard', 40, 340, { octave: -1 }],
        ['vco1', 'vco', 40, 40, { wave: 2, octave: -1, level: 0.6 }],
        ['lfo', 'lfo', 300, 340, { wave: 1, rate: 3.2, depth: 0.8 }],
        ['vcf', 'vcf', 300, 40, { cutoff: 260, resonance: 0.55, cvAmount: 2 }],
        ['vca', 'vca', 560, 40],
        ['env', 'adsr', 560, 340, { attack: 0.005, decay: 0.2, sustain: 0.8, release: 0.15 }],
        ['dist', 'distortion', 800, 40, { drive: 6, level: 0.5 }],
        ['out', 'output', 1040, 40],
      ],
      [
        ['kb', 'pitch', 'vco1', 'pitch'],
        ['kb', 'gate', 'env', 'gate'],
        ['vco1', 'out', 'vcf', 'in'],
        ['lfo', 'out', 'vcf', 'cutoff'],
        ['vcf', 'out', 'vca', 'in'],
        ['env', 'out', 'vca', 'cv'],
        ['vca', 'out', 'dist', 'in'],
        ['dist', 'out', 'out', 'in'],
      ],
    ),
  },
  {
    key: 'self-playing-arp',
    name: 'Self-Playing Arp',
    description: 'The sequencer drives a square-wave voice into a delay and reverb. Press play on the sequencer.',
    data: build(
      [
        ['seq', 'sequencer', 40, 340, { tempo: 118, gateLen: 0.45 }],
        ['vco1', 'vco', 40, 40, { wave: 3, octave: 0, level: 0.45 }],
        ['vcf', 'vcf', 300, 40, { cutoff: 900, resonance: 0.4, cvAmount: 2 }],
        ['vca', 'vca', 560, 40],
        ['env', 'adsr', 700, 340, { attack: 0.003, decay: 0.18, sustain: 0.15, release: 0.12 }],
        ['dly', 'delay', 800, 40, { time: 0.38, feedback: 0.45, mix: 0.4 }],
        ['rev', 'reverb', 1040, 40, { decay: 3, mix: 0.3 }],
        ['out', 'output', 1280, 40],
      ],
      [
        ['seq', 'pitch', 'vco1', 'pitch'],
        ['seq', 'gate', 'env', 'gate'],
        ['vco1', 'out', 'vcf', 'in'],
        ['env', 'out', 'vcf', 'cutoff'],
        ['vcf', 'out', 'vca', 'in'],
        ['env', 'out', 'vca', 'cv'],
        ['vca', 'out', 'dly', 'in'],
        ['dly', 'out', 'rev', 'in'],
        ['rev', 'out', 'out', 'in'],
      ],
    ),
  },
  {
    key: 'fm-bell',
    name: 'FM Bell',
    description: 'Two sine oscillators: one frequency-modulates the other. The envelope fades the bell out.',
    data: build(
      [
        ['kb', 'keyboard', 40, 340, { octave: 1 }],
        ['mod', 'vco', 40, 40, { wave: 0, octave: 1, level: 1 }],
        ['car', 'vco', 300, 40, { wave: 0, octave: 0, fmAmount: 700, level: 0.6 }],
        ['vca', 'vca', 560, 40],
        ['env', 'adsr', 560, 340, { attack: 0.002, decay: 1.4, sustain: 0, release: 1.2 }],
        ['rev', 'reverb', 800, 40, { decay: 3.5, mix: 0.35 }],
        ['out', 'output', 1040, 40],
      ],
      [
        ['kb', 'pitch', 'mod', 'pitch'],
        ['kb', 'pitch', 'car', 'pitch'],
        ['kb', 'gate', 'env', 'gate'],
        ['mod', 'out', 'car', 'fm'],
        ['car', 'out', 'vca', 'in'],
        ['env', 'out', 'vca', 'cv'],
        ['vca', 'out', 'rev', 'in'],
        ['rev', 'out', 'out', 'in'],
      ],
    ),
  },
];
