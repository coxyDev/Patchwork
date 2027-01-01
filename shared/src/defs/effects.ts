/** Effects: time- and spectrum-based processing of audio. */
import { audio, cv, p, type ModuleDefBody } from '../catalogTypes';

export const effectDefs = {
  chorus: {
    label: 'Chorus',
    category: 'effect',
    description: 'Thickens a sound with two slowly wobbling copies. Shorten Delay and raise Feedback for a jet-plane flanger.',
    inputs: [audio('in', 'In')],
    outputs: [audio('out', 'Out')],
    params: [
      p('rate', 'Rate', 0.05, 10, 0.8, { curve: 'log', unit: 'Hz' }),
      p('depth', 'Depth', 0, 10, 3, { unit: 'ms' }),
      p('delay', 'Delay', 1, 30, 12, { unit: 'ms' }),
      p('feedback', 'Feedback', -0.9, 0.9, 0),
      p('mix', 'Mix', 0, 1, 0.5),
    ],
  },
  phaser: {
    label: 'Phaser',
    category: 'effect',
    description: 'Six all-pass stages swept by an LFO, carving moving notches into the sound.',
    inputs: [audio('in', 'In')],
    outputs: [audio('out', 'Out')],
    params: [
      p('rate', 'Rate', 0.05, 8, 0.4, { curve: 'log', unit: 'Hz' }),
      p('depth', 'Depth', 0, 1, 0.7),
      p('center', 'Center', 100, 4000, 800, { curve: 'log', unit: 'Hz' }),
      p('mix', 'Mix', 0, 1, 0.5),
    ],
  },
  freqshift: {
    label: 'Freq Shift',
    category: 'effect',
    description: 'Moves every frequency up or down by the same number of Hz, which breaks the harmonic relationships: voices turn robotic, bells turn to clanging. Small shifts sound like phasing.',
    inputs: [audio('in', 'In'), cv('shift', 'Shift')],
    outputs: [audio('out', 'Out')],
    params: [
      p('shift', 'Shift', -1000, 1000, 40, { unit: 'Hz' }),
      p('cvAmount', 'CV Amt', 0, 1000, 200, { unit: 'Hz' }),
      p('mix', 'Mix', 0, 1, 1),
    ],
  },
  grains: {
    label: 'Grains',
    category: 'effect',
    description: 'Granular cloud: chops what it hears into tiny grains and scatters them. Turn Freeze on to hold the moment and play it as a drifting texture.',
    inputs: [audio('in', 'In')],
    outputs: [audio('out', 'Out')],
    params: [
      p('size', 'Size', 0.01, 0.5, 0.12, { curve: 'log', unit: 's' }),
      p('density', 'Density', 1, 80, 12, { curve: 'log', unit: 'Hz' }),
      p('pitch', 'Pitch', -24, 24, 0, { unit: 'st' }),
      p('scatter', 'Scatter', 0, 1, 0.3),
      p('spread', 'Detune', 0, 1, 0),
      p('freeze', 'Freeze', 0, 1, 0, { step: 1, options: ['Off', 'On'] }),
      p('mix', 'Mix', 0, 1, 0.6),
    ],
  },
} satisfies Record<string, ModuleDefBody>;
