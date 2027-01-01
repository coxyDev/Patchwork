/**
 * Maps between a parameter's real value (e.g. 440 Hz) and a knob's position (0 to 1), and formats values
 * for display. Frequencies and times use a logarithmic curve because we hear in ratios: the move from 100 Hz
 * to 200 Hz should feel the same as 1 kHz to 2 kHz.
 */
import type { ParamDef } from '@patchwork/shared';

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** Param value -> 0..1 position on the control. */
export function toUnit(def: ParamDef, value: number): number {
  if (def.max === def.min) return 0;
  if (def.curve === 'log') {
    return clamp01(Math.log(Math.max(value, def.min) / def.min) / Math.log(def.max / def.min));
  }
  return clamp01((value - def.min) / (def.max - def.min));
}

/** 0..1 control position -> param value (quantised to `step`). */
export function fromUnit(def: ParamDef, t: number): number {
  const u = clamp01(t);
  let value =
    def.curve === 'log' ? def.min * Math.pow(def.max / def.min, u) : def.min + u * (def.max - def.min);
  if (def.step) value = def.min + Math.round((value - def.min) / def.step) * def.step;
  return Math.min(def.max, Math.max(def.min, value));
}

function trimNumber(n: number, digits: number): string {
  return Number(n.toFixed(digits)).toString();
}

/** Human-readable value for a knob label, with units scaled sensibly (1500 Hz -> "1.5k", 0.25 s -> "250ms"). */
export function formatValue(def: ParamDef, value: number): string {
  if (def.options) return def.options[Math.round(value)] ?? String(value);
  const abs = Math.abs(value);
  switch (def.unit) {
    case 'Hz':
      if (abs >= 10000) return `${trimNumber(value / 1000, 1)}k`;
      if (abs >= 1000) return `${trimNumber(value / 1000, 2)}k`;
      if (abs >= 100) return `${Math.round(value)}`;
      return `${trimNumber(value, abs >= 10 ? 1 : 2)}`;
    case 's':
      return abs < 1 ? `${Math.round(value * 1000)}ms` : `${trimNumber(value, 2)}s`;
    case 'ms':
      return `${trimNumber(value, abs >= 10 ? 0 : 1)}ms`;
    case 'bpm':
      return `${Math.round(value)}`;
    case 'st':
    case 'ct':
    case 'oct':
      return `${value > 0 ? '+' : ''}${trimNumber(value, 1)}`;
    default:
      if (def.step === 1) return `${value > 0 && def.min < 0 ? '+' : ''}${Math.round(value)}`;
      return trimNumber(value, abs >= 10 ? 1 : 2);
  }
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** Semitone offset from C4 -> "C4", "D#5", ... */
export function noteName(semitonesFromC4: number): string {
  const n = Math.round(semitonesFromC4);
  const idx = ((n % 12) + 12) % 12;
  const octave = 4 + Math.floor(n / 12);
  return `${NOTE_NAMES[idx]}${octave}`;
}
