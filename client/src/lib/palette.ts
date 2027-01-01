/** Palette search: which modules match what the user typed. Pure, so it can be tested without the DOM. */
import { CATEGORY_LABELS, MODULE_DEFS, MODULE_TYPES, type ModuleType } from '@patchwork/shared';

/**
 * Every word typed must appear somewhere in the module's name, category or description, so "random gate" finds
 * Chance and "fold" finds the Wavefolder. An empty query matches everything.
 */
export function matchesQuery(type: ModuleType, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const def = MODULE_DEFS[type];
  const haystack = `${def.label} ${type} ${CATEGORY_LABELS[def.category]} ${def.description}`.toLowerCase();
  return words.every((w) => haystack.includes(w));
}

/** Modules that match, in palette order. A name hit ranks above a description-only hit. */
export function searchModules(query: string): ModuleType[] {
  const q = query.trim().toLowerCase();
  const hits = MODULE_TYPES.filter((t) => matchesQuery(t, q));
  if (!q) return hits;
  const nameHit = (t: ModuleType) => MODULE_DEFS[t].label.toLowerCase().includes(q) || t.includes(q);
  return [...hits.filter(nameHit), ...hits.filter((t) => !nameHit(t))];
}
