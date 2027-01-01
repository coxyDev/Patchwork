/** Step-sequencer parameters shared by the free-running Sequencer and the clocked Step Seq. */
import { p, type ParamDef } from '../catalogTypes';

export const SEQ_STEPS = 8;
// Default step pitches in semitones from C4: a C minor 7th arpeggio (C, E-flat, G, B-flat, C, then back
// down), so a fresh sequencer sounds musical straight away.
const SEQ_DEFAULT_PITCHES = [0, 3, 7, 10, 12, 10, 7, 3];

/**
 * Each step is stored as two hidden params (pitchN, onN) instead of a nested array, so every module keeps the
 * same flat `params` shape and the same range validation as the rest.
 */
export function seqStepParams(): ParamDef[] {
  const out: ParamDef[] = [];
  for (let i = 1; i <= SEQ_STEPS; i++) {
    out.push(p(`pitch${i}`, `Pitch ${i}`, -24, 24, SEQ_DEFAULT_PITCHES[i - 1] ?? 0, { step: 1, unit: 'st', hidden: true }));
  }
  for (let i = 1; i <= SEQ_STEPS; i++) {
    out.push(p(`on${i}`, `Step ${i}`, 0, 1, 1, { step: 1, hidden: true }));
  }
  return out;
}
