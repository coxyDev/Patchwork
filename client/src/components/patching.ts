/**
 * Shared plumbing for dragging cables between jacks. The Canvas owns the drag; each module reports where its
 * jacks are and starts a drag through this context, so modules do not need to know about cables at all.
 */
import { createContext, useContext } from 'react';
import type { PortKind } from '@patchwork/shared';

export interface JackRef {
  module: string;
  port: string;
  dir: 'in' | 'out';
  kind: PortKind;
}

export interface PatchingApi {
  /** Begin dragging a new cable from a jack. */
  startDrag(e: React.PointerEvent, jack: JackRef): void;
  /** Report where this module's jacks sit, relative to the module's top-left. */
  reportJacks(moduleId: string, offsets: Record<string, { x: number; y: number }> | null): void;
}

export const PatchingContext = createContext<PatchingApi | null>(null);

export function usePatching(): PatchingApi {
  const ctx = useContext(PatchingContext);
  if (!ctx) throw new Error('usePatching must be used inside <Canvas>');
  return ctx;
}

/** Unique key for a jack, used to look up its position when drawing a cable end. */
export const jackKey = (module: string, port: string, dir: 'in' | 'out') => `${module}:${dir}:${port}`;

/** The visible part of the canvas (scroll offset and size), so new modules appear in view. */
export const viewport = { x: 0, y: 0, width: 900, height: 640 };
