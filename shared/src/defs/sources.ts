/** Sources: things that make sound from nothing (or from a trigger). */
import { audio, cv, gate, p, type ModuleDefBody } from '../catalogTypes';

export const sourceDefs = {
  fmop: {
    label: 'FM Op',
    category: 'source',
    description: 'Two-operator FM voice: a modulator bends the carrier\'s pitch. Whole-number ratios sound like bells and keys, odd ones like gongs. Patch an envelope into Index to make it pluck.',
    inputs: [cv('pitch', 'Pitch'), audio('mod', 'Mod'), cv('index', 'Index')],
    outputs: [audio('out', 'Out')],
    params: [
      p('ratio', 'Ratio', 0.25, 12, 2, { step: 0.25 }),
      p('index', 'Index', 0, 12, 2),
      p('feedback', 'Feedback', 0, 1, 0),
      p('octave', 'Octave', -3, 3, 0, { step: 1 }),
      p('level', 'Level', 0, 1, 0.5),
    ],
  },
  string: {
    label: 'Pluck',
    category: 'source',
    description: 'A plucked string (Karplus-Strong). A pulse on Pluck strikes it; pitch follows 1V/oct. Feed any audio into Excite and the string rings along with it.',
    inputs: [cv('pitch', 'Pitch'), gate('trig', 'Pluck'), audio('in', 'Excite')],
    outputs: [audio('out', 'Out')],
    params: [
      p('decay', 'Decay', 0.05, 12, 2, { curve: 'log', unit: 's' }),
      p('damp', 'Damp', 0, 1, 0.4),
      p('pick', 'Pick', 0, 1, 0.6),
      p('octave', 'Octave', -2, 2, 0, { step: 1 }),
      p('level', 'Level', 0, 1, 0.6),
    ],
  },
  kick: {
    label: 'Kick',
    category: 'source',
    description: 'A kick drum: a sine that sweeps down in pitch when triggered. Patch any gate into Trig.',
    inputs: [gate('trig', 'Trig')],
    outputs: [audio('out', 'Out')],
    params: [
      p('pitch', 'Pitch', 30, 120, 50, { curve: 'log', unit: 'Hz' }),
      p('sweep', 'Sweep', 0, 6, 3),
      p('decay', 'Decay', 0.05, 1.5, 0.35, { curve: 'log', unit: 's' }),
      p('click', 'Click', 0, 1, 0.3),
      p('drive', 'Drive', 0, 1, 0.3),
      p('level', 'Level', 0, 1, 0.8),
    ],
  },
  swarm: {
    label: 'Swarm',
    category: 'source',
    description: 'Seven detuned oscillators in one: instantly fat. Spread widens the detune.',
    inputs: [cv('pitch', 'Pitch')],
    outputs: [audio('out', 'Out')],
    params: [
      p('wave', 'Wave', 0, 2, 0, { step: 1, options: ['Saw', 'Sqr', 'Tri'] }),
      p('octave', 'Octave', -3, 3, 0, { step: 1 }),
      p('spread', 'Spread', 0, 100, 25, { unit: 'ct' }),
      p('level', 'Level', 0, 1, 0.35),
    ],
  },
} satisfies Record<string, ModuleDefBody>;
