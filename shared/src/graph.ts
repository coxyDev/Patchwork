/** Feedback-loop detection for patch cables (see CYCLE_BREAKERS for the one allowed exception). */
import type { PatchData } from './patch';

/**
 * Web Audio mutes any feedback cycle that does not pass through a DelayNode,
 * so we only allow cycles that contain a delay module. Equivalent trick: drop
 * every edge that leaves a delay and look for cycles in what remains.
 */
const CYCLE_BREAKERS = new Set(['delay']);

interface Edge {
  from: string;
  to: string;
}

/** Module-level graph (who feeds whom), without the edges that leave a delay. */
function buildAdjacency(
  modules: { id: string; type: string }[],
  edges: Edge[],
): Map<string, string[]> {
  const typeOf = new Map(modules.map((m) => [m.id, m.type]));
  const adj = new Map<string, string[]>();
  for (const m of modules) adj.set(m.id, []);
  for (const e of edges) {
    if (CYCLE_BREAKERS.has(typeOf.get(e.from) ?? '')) continue;
    adj.get(e.from)?.push(e.to);
  }
  return adj;
}

/** Depth-first search: is there a path from `start` to `target`? */
function reachable(adj: Map<string, string[]>, start: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [start];
  while (stack.length) {
    const node = stack.pop()!;
    if (node === target) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    for (const next of adj.get(node) ?? []) stack.push(next);
  }
  return false;
}

/** Would adding a cable from module `from` to module `to` create a silent feedback loop? */
export function wouldCreateCycle(patch: PatchData, from: string, to: string): boolean {
  const typeOf = new Map(patch.modules.map((m) => [m.id, m.type]));
  if (CYCLE_BREAKERS.has(typeOf.get(from) ?? '')) return false;
  if (from === to) return true;
  const edges = patch.cables.map((c) => ({ from: c.from.module, to: c.to.module }));
  const adj = buildAdjacency(patch.modules, edges);
  // A cycle appears iff `to` can already reach `from` without crossing a delay.
  return reachable(adj, to, from);
}

/**
 * True if the patch already contains a delay-free feedback loop (used when validating a stored patch;
 * `wouldCreateCycle` is the cheaper check while dragging a single cable).
 */
export function hasCycle(patch: PatchData): boolean {
  const edges = patch.cables.map((c) => ({ from: c.from.module, to: c.to.module }));
  const adj = buildAdjacency(patch.modules, edges);
  // Classic three-colour depth-first search: reaching a GREY node (one still on the current path)
  // means we have walked in a circle.
  const WHITE = 0, GREY = 1, BLACK = 2;
  const colour = new Map<string, number>();
  for (const id of adj.keys()) colour.set(id, WHITE);

  const visit = (id: string): boolean => {
    colour.set(id, GREY);
    for (const next of adj.get(id) ?? []) {
      const c = colour.get(next);
      if (c === GREY) return true;
      if (c === WHITE && visit(next)) return true;
    }
    colour.set(id, BLACK);
    return false;
  };

  for (const id of adj.keys()) {
    if (colour.get(id) === WHITE && visit(id)) return true;
  }
  return false;
}
