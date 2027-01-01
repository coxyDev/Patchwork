/**
 * Logic & timing: modules that make, count, divide and combine gates. Gates are 0/1 signals, so anything that
 * makes a gate can be patched into anything that wants one, which is where most of the fun comes from.
 */
import { cv, gate, p, type ModuleDefBody } from '../catalogTypes';


export const logicDefs = {
  clock: {
    label: 'Clock',
    category: 'logic',
    description: 'A steady pulse at a set tempo, with slower copies (÷2, ÷4, ÷8) for polyrhythms. Patch it into a sequencer or anything that wants a gate.',
    inputs: [gate('run', 'Run')],
    outputs: [gate('clock', 'Clock'), gate('div2', '÷2'), gate('div4', '÷4'), gate('div8', '÷8')],
    params: [
      p('tempo', 'Tempo', 30, 300, 120, { step: 1, unit: 'bpm' }),
      p('rate', 'Rate', 0, 3, 1, { step: 1, options: ['1/4', '1/8', '1/16', '1/32'] }),
      p('width', 'Width', 0.05, 0.95, 0.5),
    ],
  },
  divider: {
    label: 'Divider',
    category: 'logic',
    description: 'Passes every Nth pulse of a clock. Four outputs, each with its own division, make instant polyrhythms.',
    inputs: [gate('in', 'In'), gate('reset', 'Reset')],
    outputs: [gate('a', 'A'), gate('b', 'B'), gate('c', 'C'), gate('d', 'D')],
    params: [
      p('divA', 'Div A', 1, 16, 2, { step: 1 }),
      p('divB', 'Div B', 1, 16, 3, { step: 1 }),
      p('divC', 'Div C', 1, 16, 4, { step: 1 }),
      p('divD', 'Div D', 1, 16, 8, { step: 1 }),
    ],
  },
  euclid: {
    label: 'Euclid',
    category: 'logic',
    description: 'Euclidean rhythm: spreads N hits as evenly as possible over a number of steps. Clock it, then try 3 in 8, 5 in 8 or 7 in 16.',
    inputs: [gate('clock', 'Clock'), gate('reset', 'Reset')],
    outputs: [gate('out', 'Hits'), gate('inv', 'Rests')],
    params: [
      p('steps', 'Steps', 1, 16, 8, { step: 1 }),
      p('pulses', 'Hits', 0, 16, 3, { step: 1 }),
      p('rotate', 'Rotate', 0, 15, 0, { step: 1 }),
    ],
  },
  logic: {
    label: 'Logic',
    category: 'logic',
    description: 'Combines two gates: AND, OR, XOR, and NOT A. XOR of two clocks at different speeds makes rhythms neither has alone.',
    inputs: [gate('a', 'A'), gate('b', 'B')],
    outputs: [gate('and', 'AND'), gate('or', 'OR'), gate('xor', 'XOR'), gate('nota', 'NOT A')],
    params: [],
  },
  bernoulli: {
    label: 'Chance',
    category: 'logic',
    description: 'A coin toss for gates: each incoming pulse is sent at random to output A or output B, at the odds you set. Generative rhythms start here.',
    inputs: [gate('in', 'In')],
    outputs: [gate('a', 'A'), gate('b', 'B')],
    params: [p('prob', 'Odds A', 0, 1, 0.5)],
  },
  compare: {
    label: 'Compare',
    category: 'logic',
    description: 'Turns any signal into a gate: high while the input is above the threshold. Use it to make an LFO or a chaos signal trigger things.',
    inputs: [cv('in', 'In'), cv('thr', 'Thresh')],
    outputs: [gate('gate', 'Gate'), gate('inv', 'Inv')],
    params: [p('threshold', 'Thresh', -1, 1, 0), p('hyst', 'Hyst', 0, 0.5, 0.05)],
  },
} satisfies Record<string, ModuleDefBody>;
