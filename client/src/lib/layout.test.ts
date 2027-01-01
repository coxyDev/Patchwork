// Placement tests: new modules must never land on top of existing ones, whatever the module mix.
import { describe, expect, it } from 'vitest';
import { MODULE_TYPES } from '@patchwork/shared';
import { findFreeSpot, moduleHeight, moduleWidth } from './layout';

const view = { x: 0, y: 0, width: 800, height: 640 };

/** True if the two modules' rectangles intersect. Touching edges do not count as overlap. */
function overlaps(a: { x: number; y: number; type: string }, b: { x: number; y: number; type: string }) {
  return !(
    a.x + moduleWidth(a.type) <= b.x ||
    b.x + moduleWidth(b.type) <= a.x ||
    a.y + moduleHeight(a.type) <= b.y ||
    b.y + moduleHeight(b.type) <= a.y
  );
}

describe('findFreeSpot', () => {
  it('starts at the top-left of the view', () => {
    expect(findFreeSpot([], 'vco', { ...view, x: 100, y: 50 })).toEqual({ x: 124, y: 74 });
  });

  it('never overlaps existing modules, however many are added', () => {
    const placed: { type: string; x: number; y: number }[] = [];
    for (let i = 0; i < 40; i++) {
      const type = MODULE_TYPES[i % MODULE_TYPES.length]!;
      const spot = findFreeSpot(placed, type, view);
      const next = { type, ...spot };
      for (const p of placed) expect(overlaps(next, p)).toBe(false);
      placed.push(next);
    }
  });

  it('has sane size estimates for every module type', () => {
    for (const t of MODULE_TYPES) {
      expect(moduleHeight(t)).toBeGreaterThan(80);
      expect(moduleHeight(t)).toBeLessThan(500);
    }
  });
});
