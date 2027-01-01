/** Controllers: where signals come from a person rather than from other modules. */
import { cv, gate, p, type ModuleDefBody } from '../catalogTypes';
import { SEQ_STEPS, seqStepParams } from './seq';

export const controllerDefs = {
  stepseq: {
    label: 'Step Seq',
    category: 'controller',
    description: 'An 8-step sequencer that moves one step on each pulse of a clock you patch in, so it follows a Clock, a Divider or a Euclid. Chance makes steps play only some of the time.',
    inputs: [gate('clock', 'Clock'), gate('reset', 'Reset')],
    outputs: [cv('pitch', 'Pitch'), gate('gate', 'Gate'), cv('pos', 'Pos')],
    params: [
      p('steps', 'Steps', 1, SEQ_STEPS, SEQ_STEPS, { step: 1 }),
      p('octave', 'Octave', -2, 2, 0, { step: 1 }),
      p('chance', 'Chance', 0, 1, 1),
      ...seqStepParams(),
    ],
  },
  knob: {
    label: 'Knob CV',
    category: 'controller',
    description: 'A hand-turned control voltage. Patch it into any CV input to set or shift it by hand.',
    inputs: [],
    outputs: [cv('out', 'Out')],
    params: [p('value', 'Value', -5, 5, 0)],
  },
  gateswitch: {
    label: 'Gate Switch',
    category: 'controller',
    description: 'A manual gate: flip it On to hold an envelope open, or Off to release it.',
    inputs: [],
    outputs: [gate('out', 'Out')],
    params: [p('on', 'Gate', 0, 1, 0, { step: 1, options: ['Off', 'On'] })],
  },
} satisfies Record<string, ModuleDefBody>;
