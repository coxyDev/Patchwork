/**
 * The shapes that describe a module, plus the `p` shorthand for writing parameters. They live in their own
 * file so the definition files in defs/ can use them without importing catalog.ts (which imports them).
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
  | 'logic'
  | 'processor'
  | 'effect'
  | 'io';

/** A module definition without its type name, which is the key it is stored under in a defs file. */
export interface ModuleDefBody {
  label: string;
  category: ModuleCategory;
  description: string;
  inputs: PortDef[];
  outputs: PortDef[];
  params: ParamDef[];
}

/** Shorthand for defining a parameter: `p(id, label, min, max, default, extras)`. */
export function p(
  id: string,
  label: string,
  min: number,
  max: number,
  def: number,
  extra: Partial<ParamDef> = {},
): ParamDef {
  return { id, label, min, max, default: def, ...extra };
}

/** Shorthand for ports: `audio('in', 'In')`, `cv(...)`, `gate(...)`. */
export const audio = (id: string, label: string): PortDef => ({ id, label, kind: 'audio' });
export const cv = (id: string, label: string): PortDef => ({ id, label, kind: 'cv' });
export const gate = (id: string, label: string): PortDef => ({ id, label, kind: 'gate' });
