/**
 * Module sizes, used to place new modules without overlapping existing ones. This is the one place that
 * knows how wide and tall a module is; the CSS and the cable-drawing code read from here too.
 */
import { MODULE_DEFS, type ModuleType } from '@patchwork/shared';

const WIDTHS: Partial<Record<ModuleType, number>> = {
  keyboard: 500,
  sequencer: 560,
  stepseq: 560,
  grains: 250,
  fmop: 250,
  kick: 250,
  mixer: 270,
  scope: 270,
  vco: 250,
  delay: 250,
};
export const DEFAULT_MODULE_WIDTH = 230;

export const moduleWidth = (type: string): number => WIDTHS[type as ModuleType] ?? DEFAULT_MODULE_WIDTH;

const HEIGHTS: Partial<Record<ModuleType, number>> = { keyboard: 290, sequencer: 350, stepseq: 330, scope: 250 };

/** Approximate rendered height, good enough for placing new modules clear of old ones. */
export function moduleHeight(type: string): number {
  const known = HEIGHTS[type as ModuleType];
  if (known) return known;
  const def = MODULE_DEFS[type as ModuleType];
  if (!def) return 240;
  const visible = def.params.filter((p) => !p.hidden);
  const selectors = visible.filter((p) => p.options).length;
  const knobs = visible.length - selectors;
  const cols = Math.max(1, Math.floor((moduleWidth(type) - 20) / 58));
  const rows = Math.ceil(knobs / cols);
  const hasJacks = def.inputs.length + def.outputs.length > 0;
  return 34 + selectors * 38 + rows * 76 + 14 + (hasJacks ? 62 : 0);
}

interface Placed {
  type: string;
  x: number;
  y: number;
}

const GAP = 20; // minimum breathing room between modules, in pixels

/**
 * First position (scanning rows left to right) inside the visible area where a
 * new module of `type` does not overlap an existing one. Falls back to below
 * everything when the view is full.
 */
export function findFreeSpot(
  existing: Placed[],
  type: string,
  view: { x: number; y: number; width: number; height: number },
): { x: number; y: number } {
  const w = moduleWidth(type);
  const h = moduleHeight(type);
  const boxes = existing.map((m) => ({ x: m.x, y: m.y, w: moduleWidth(m.type), h: moduleHeight(m.type) }));

  // Two rectangles are apart if one lies entirely left of, right of, above or below the other (plus the gap).
  const free = (x: number, y: number) =>
    boxes.every((b) => x + w + GAP <= b.x || b.x + b.w + GAP <= x || y + h + GAP <= b.y || b.y + b.h + GAP <= y);

  const left = Math.max(24, view.x + 24);
  const top = Math.max(24, view.y + 24);
  for (let y = top; y <= top + Math.max(view.height - h, 0); y += 20) {
    for (let x = left; x <= left + Math.max(view.width - w - 24, 0); x += 20) {
      if (free(x, y)) return { x, y };
    }
  }
  // Nowhere free in view: start a new row beneath everything so the module is never placed on top of another.
  const bottom = boxes.reduce((m, b) => Math.max(m, b.y + b.h), 0);
  return { x: left, y: Math.max(top, bottom + GAP * 2) };
}
