/**
 * The rack: draws the modules, the cables between them, and handles patching.
 *
 * Cable drawing is a two-way handshake. Each ModuleView measures where its jacks sit (relative to the
 * module) and reports that through `reportJacks`; the Canvas adds the module's position to get absolute
 * jack coordinates and draws the SVG cables over the top. Dragging from a jack starts a "pending" cable
 * that follows the pointer; releasing over another jack asks the store to `connect`, which does all the validation.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MODULE_DEFS, MODULE_TYPES, type ModuleType, type PortKind } from '@patchwork/shared';
import { useSynth } from '../store';
import { moduleHeight, moduleWidth } from '../lib/layout';
import { ModuleView } from './ModuleView';
import { PatchingContext, jackKey, viewport, type JackRef, type PatchingApi } from './patching';

/** Jack positions per module: moduleId -> jackKey -> offset from the module's top-left corner. */
type Offsets = Record<string, Record<string, { x: number; y: number }>>;

interface DragState {
  from: JackRef;
  x: number;
  y: number;
}

/** A cable hangs with a sag, like real patch cable: a cubic curve whose control points sit below both ends. */
function cablePath(x1: number, y1: number, x2: number, y2: number): string {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const sag = Math.min(150, 30 + dist * 0.35);
  return `M ${x1} ${y1} C ${x1} ${y1 + sag}, ${x2} ${y2 + sag}, ${x2} ${y2}`;
}

const KIND_COLOR: Record<PortKind, string> = {
  audio: 'var(--cable-audio)',
  cv: 'var(--cable-cv)',
  gate: 'var(--cable-gate)',
};

export function Canvas() {
  const modules = useSynth((s) => s.patch.modules);
  const cables = useSynth((s) => s.patch.cables);
  const selected = useSynth((s) => s.selectedCable);
  const selectCable = useSynth((s) => s.selectCable);
  const removeCable = useSynth((s) => s.removeCable);
  const connect = useSynth((s) => s.connect);
  const addModule = useSynth((s) => s.addModule);
  const notify = useSynth((s) => s.notify);

  const canvasRef = useRef<HTMLDivElement>(null);
  const [offsets, setOffsets] = useState<Offsets>({});
  const [drag, setDrag] = useState<DragState | null>(null);

  const reportJacks = useCallback<PatchingApi['reportJacks']>((id, next) => {
    setOffsets((prev) => {
      if (next === null) {
        if (!(id in prev)) return prev;
        const { [id]: _gone, ...rest } = prev;
        return rest;
      }
      const old = prev[id];
      if (old && JSON.stringify(old) === JSON.stringify(next)) return prev;
      return { ...prev, [id]: next };
    });
  }, []);

  const toCanvas = useCallback((clientX: number, clientY: number) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  }, []);

  // Pointer events are listened to on `window` (not the jack) so the drag keeps working when the pointer leaves
  // the jack or the canvas, and the listeners are removed again on release or cancel.
  const startDrag = useCallback<PatchingApi['startDrag']>(
    (e, from) => {
      e.preventDefault();
      e.stopPropagation();
      const p = toCanvas(e.clientX, e.clientY);
      setDrag({ from, ...p });

      const onMove = (ev: PointerEvent) => setDrag((d) => (d ? { ...d, ...toCanvas(ev.clientX, ev.clientY) } : d));
      const finish = (ev: PointerEvent | null) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', cancel);
        if (ev) {
          // Find the jack under the pointer by its data attributes (set in ModuleView).
          const target = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-jack]');
          if (target?.dataset.module && target.dataset.port) {
            const result = connect(
              { module: from.module, port: from.port },
              { module: target.dataset.module, port: target.dataset.port },
            );
            if (!result.ok) notify(result.reason, 'error');
          }
        }
        setDrag(null);
      };
      const cancel = () => finish(null);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', cancel);
    },
    [toCanvas, connect, notify],
  );

  const patching = useMemo<PatchingApi>(() => ({ startDrag, reportJacks }), [startDrag, reportJacks]);

  // Delete / Backspace removes the selected cable (ignored while typing in a field such as the patch name).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        e.preventDefault();
        removeCable(selected);
      } else if (e.key === 'Escape') {
        selectCable(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, removeCable, selectCable]);

  // Track the visible area (scroll position and size) so new modules are placed where the user is looking.
  useEffect(() => {
    const el = canvasRef.current?.parentElement;
    if (!el) return;
    const update = () => {
      viewport.x = el.scrollLeft;
      viewport.y = el.scrollTop;
      viewport.width = el.clientWidth;
      viewport.height = el.clientHeight;
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const modulePos = useMemo(() => new Map(modules.map((m) => [m.id, m])), [modules]);

  const resolve = (module: string, port: string, dir: 'in' | 'out') => {
    const m = modulePos.get(module);
    const o = offsets[module]?.[jackKey(module, port, dir)];
    return m && o ? { x: m.x + o.x, y: m.y + o.y } : null;
  };

  // The canvas grows to fit the furthest module (plus slack to keep dragging), so it scrolls instead of clipping.
  const extent = useMemo(() => {
    let w = 1400;
    let h = 900;
    for (const m of modules) {
      w = Math.max(w, m.x + moduleWidth(m.type) + 320);
      h = Math.max(h, m.y + moduleHeight(m.type) + 320);
    }
    return { w, h };
  }, [modules]);

  return (
    <PatchingContext.Provider value={patching}>
      <div
        className="canvas-scroll"
        onScroll={(e) => {
          viewport.x = e.currentTarget.scrollLeft;
          viewport.y = e.currentTarget.scrollTop;
        }}
        // Modules can be dragged in from the palette (HTML drag and drop, as opposed to the pointer-event
        // cable drags above); a custom MIME type means we only react to our own items.
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('application/x-patchwork-module')) e.preventDefault();
        }}
        onDrop={(e) => {
          const type = e.dataTransfer.getData('application/x-patchwork-module');
          if (!(MODULE_TYPES as readonly string[]).includes(type) || !canvasRef.current) return;
          e.preventDefault();
          const p = toCanvas(e.clientX, e.clientY);
          addModule(type as ModuleType, Math.max(0, p.x - 60), Math.max(0, p.y - 14));
        }}
      >
        <div
          ref={canvasRef}
          className="canvas"
          data-dragging={drag?.from.dir ?? ''}
          style={{ width: extent.w, height: extent.h }}
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) selectCable(null);
          }}
        >
          {modules.length === 0 && (
            <div className="canvas__empty">
              <h2>An empty rack</h2>
              <p>Add modules from the left, or open a preset from the library, then drag between jacks to patch them together.</p>
            </div>
          )}

          {modules.map((m) => (
            <ModuleView key={m.id} module={m} />
          ))}

          <svg className="cables" width={extent.w} height={extent.h}>
            {cables.map((c) => {
              const a = resolve(c.from.module, c.from.port, 'out');
              const b = resolve(c.to.module, c.to.port, 'in');
              if (!a || !b) return null;
              const mod = modulePos.get(c.from.module);
              const kind = mod ? MODULE_DEFS[mod.type].outputs.find((p) => p.id === c.from.port)?.kind ?? 'audio' : 'audio';
              const d = cablePath(a.x, a.y, b.x, b.y);
              return (
                <g
                  key={c.id}
                  className={`cable${selected === c.id ? ' is-selected' : ''}`}
                  style={{ color: KIND_COLOR[kind] }}
                >
                  {/* Wide invisible path: a fat click target, since the visible cable is thin. */}
                  <path
                    d={d}
                    className="cable__hit"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      selectCable(c.id);
                    }}
                    onDoubleClick={() => removeCable(c.id)}
                  />
                  <path d={d} className="cable__shadow" />
                  <path d={d} className="cable__line" />
                  <circle cx={a.x} cy={a.y} r={5} className="cable__plug" />
                  <circle cx={b.x} cy={b.y} r={5} className="cable__plug" />
                </g>
              );
            })}
            {drag &&
              (() => {
                const start = resolve(drag.from.module, drag.from.port, drag.from.dir);
                if (!start) return null;
                const [a, b] = drag.from.dir === 'out' ? [start, drag] : [drag, start];
                return (
                  <path
                    d={cablePath(a.x, a.y, b.x, b.y)}
                    className="cable__line cable__line--pending"
                    style={{ color: KIND_COLOR[drag.from.kind] }}
                  />
                );
              })()}
          </svg>
        </div>
      </div>
    </PatchingContext.Provider>
  );
}
