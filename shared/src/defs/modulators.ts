/** Modulators: sources of control voltage that move other modules' knobs for you. */
import { audio, cv, gate, p, type ModuleDefBody } from '../catalogTypes';

export const modulatorDefs = {
  func: {
    label: 'Function',
    category: 'modulator',
    description: 'A trigger makes it rise then fall, with a curve you choose. Switch Cycle on and it becomes an LFO with separate rise and fall times. Its end-of-rise and end-of-cycle gates can trigger other things.',
    inputs: [gate('trig', 'Trig')],
    outputs: [cv('out', 'Out'), gate('eor', 'End Rise'), gate('eoc', 'End Cycle')],
    params: [
      p('rise', 'Rise', 0.001, 10, 0.2, { curve: 'log', unit: 's' }),
      p('fall', 'Fall', 0.001, 10, 0.5, { curve: 'log', unit: 's' }),
      p('shape', 'Curve', -1, 1, 0),
      p('cycle', 'Cycle', 0, 1, 0, { step: 1, options: ['Off', 'On'] }),
    ],
  },
  wander: {
    label: 'Wander',
    category: 'modulator',
    description: 'Random control voltage. Smooth gives a drifting line, Steps gives held random values. Patch a clock into it to change value on each pulse.',
    inputs: [gate('clk', 'Clock')],
    outputs: [cv('out', 'Smooth'), cv('steps', 'Steps')],
    params: [
      p('rate', 'Rate', 0.05, 30, 1, { curve: 'log', unit: 'Hz' }),
      p('glide', 'Glide', 0, 1, 0.7),
      p('depth', 'Depth', 0, 1, 1),
    ],
  },
  chaos: {
    label: 'Chaos',
    category: 'modulator',
    description: 'A Lorenz attractor: three smooth signals that never repeat but are never random either. Slow it down for evolving modulation, speed it up for noise.',
    inputs: [],
    outputs: [cv('x', 'X'), cv('y', 'Y'), cv('z', 'Z')],
    params: [
      p('speed', 'Speed', 0.05, 60, 1, { curve: 'log' }),
      p('chaos', 'Chaos', 20, 40, 28, { step: 0.5 }),
      p('depth', 'Depth', 0, 1, 1),
    ],
  },
  follower: {
    label: 'Follower',
    category: 'modulator',
    description: 'Turns the loudness of an audio signal into a control voltage, so a drum loop can wobble a filter or duck a pad.',
    inputs: [audio('in', 'In')],
    outputs: [cv('out', 'Out')],
    params: [
      p('attack', 'Attack', 0.001, 0.5, 0.005, { curve: 'log', unit: 's' }),
      p('release', 'Release', 0.005, 2, 0.15, { curve: 'log', unit: 's' }),
      p('gain', 'Gain', 0, 8, 2),
    ],
  },
} satisfies Record<string, ModuleDefBody>;
