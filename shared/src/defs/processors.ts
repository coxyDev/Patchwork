/** Processors: modules that change a signal passing through them. */
import { audio, cv, gate, p, type ModuleDefBody } from '../catalogTypes';

export const SCALES = [
  'Chromatic',
  'Major',
  'Minor',
  'Pent Maj',
  'Pent Min',
  'Dorian',
  'Phrygian',
  'Lydian',
  'Whole Tone',
  'Blues',
  'Harm Minor',
  'Hirajoshi',
  'Diminished',
];
export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const processorDefs = {
  slew: {
    label: 'Slew',
    category: 'processor',
    description: 'Smooths a signal, with separate rise and fall times. Use it for glide between notes, or to round off stepped random values.',
    inputs: [cv('in', 'In')],
    outputs: [cv('out', 'Out')],
    params: [
      p('rise', 'Rise', 0.0005, 5, 0.1, { curve: 'log', unit: 's' }),
      p('fall', 'Fall', 0.0005, 5, 0.1, { curve: 'log', unit: 's' }),
    ],
  },
  samplehold: {
    label: 'Sample & Hold',
    category: 'processor',
    description: 'Grabs the input\'s value each time a pulse arrives and holds it. With nothing patched into In it samples its own noise, which gives random notes on every clock.',
    inputs: [cv('in', 'In'), gate('trig', 'Trig')],
    outputs: [cv('out', 'Out')],
    params: [p('mode', 'Mode', 0, 1, 0, { step: 1, options: ['Sample', 'Track'] })],
  },
  quantizer: {
    label: 'Quantizer',
    category: 'processor',
    description: 'Snaps any pitch signal to the nearest note of a scale. Random, chaos or LFO signals become melodies that are always in key. Trig pulses whenever the note changes.',
    inputs: [cv('in', 'In')],
    outputs: [cv('out', 'Out'), gate('trig', 'Trig')],
    params: [
      p('root', 'Root', 0, 11, 0, { step: 1, options: NOTE_NAMES }),
      p('scale', 'Scale', 0, SCALES.length - 1, 1, { step: 1, options: SCALES }),
    ],
  },
  lpg: {
    label: 'Low-Pass Gate',
    category: 'processor',
    description: 'A filter and amplifier in one that opens and closes together, with the springy decay of a vactrol. Patch a trigger or envelope into CV and it plucks and bongs.',
    inputs: [audio('in', 'In'), cv('cv', 'CV')],
    outputs: [audio('out', 'Out')],
    params: [
      p('decay', 'Decay', 0.02, 3, 0.25, { curve: 'log', unit: 's' }),
      p('mode', 'Mode', 0, 2, 0, { step: 1, options: ['Both', 'VCA', 'Filter'] }),
      p('bright', 'Bright', 0, 1, 0.7),
    ],
  },
  fold: {
    label: 'Wavefolder',
    category: 'processor',
    description: 'Instead of clipping a loud signal, folds it back on itself, adding bright, metallic harmonics. Sweep Fold (or patch an LFO into Fold) on a plain sine.',
    inputs: [audio('in', 'In'), cv('fold', 'Fold')],
    outputs: [audio('out', 'Out')],
    params: [p('fold', 'Fold', 0, 1, 0.4), p('sym', 'Sym', -1, 1, 0), p('level', 'Level', 0, 1, 0.8)],
  },
  bitcrush: {
    label: 'Bit Crusher',
    category: 'processor',
    description: 'Lo-fi: throws away bit depth and sample rate for crunchy, aliased, old-sampler tones.',
    inputs: [audio('in', 'In')],
    outputs: [audio('out', 'Out')],
    params: [
      p('bits', 'Bits', 1, 16, 6, { step: 0.5 }),
      p('rate', 'Rate', 200, 48000, 8000, { curve: 'log', unit: 'Hz' }),
      p('mix', 'Mix', 0, 1, 1),
    ],
  },
  ringmod: {
    label: 'Ring Mod',
    category: 'processor',
    description: 'Multiplies two audio signals, giving clangorous inharmonic sidebands. Leave Carrier empty to use the built-in oscillator.',
    inputs: [audio('a', 'In'), audio('b', 'Carrier')],
    outputs: [audio('out', 'Out')],
    params: [p('freq', 'Freq', 20, 4000, 220, { curve: 'log', unit: 'Hz' }), p('mix', 'Mix', 0, 1, 1)],
  },
  blend: {
    label: 'Crossfader',
    category: 'processor',
    description: 'Fades between two signals, audio or CV. Patch an LFO or envelope into CV to sweep between them.',
    inputs: [audio('a', 'A'), audio('b', 'B'), cv('cv', 'CV')],
    outputs: [audio('out', 'Out')],
    params: [p('mix', 'A ↔ B', 0, 1, 0.5)],
  },
  vowel: {
    label: 'Vowel',
    category: 'processor',
    description: 'A formant filter that makes any sound talk. Sweep Vowel through A, E, I, O, U, or patch a CV into Shift to slide the whole voice up and down.',
    inputs: [audio('in', 'In'), cv('shift', 'Shift')],
    outputs: [audio('out', 'Out')],
    params: [
      p('vowel', 'Vowel', 0, 4, 0),
      p('focus', 'Focus', 0, 1, 0.5),
      p('cvAmount', 'CV Amt', 0, 2, 1, { unit: 'oct' }),
      p('level', 'Level', 0, 2, 1),
    ],
  },
} satisfies Record<string, ModuleDefBody>;
