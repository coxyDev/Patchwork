import { memo, useLayoutEffect, useRef } from 'react';
import { MODULE_DEFS, type ModuleInstance as PatchModule, type PortDef } from '@patchwork/shared';
import { moduleWidth } from '../lib/layout';
import { useSynth } from '../store';
import { Knob, Selector } from './Knob';
import { jackKey, usePatching } from './patching';
import { KeyboardBody } from '../bodies/KeyboardBody';
import { SequencerBody } from '../bodies/SequencerBody';
import { ScopeBody } from '../bodies/ScopeBody';

function Jack({ moduleId, port, dir }: { moduleId: string; port: PortDef; dir: 'in' | 'out' }) {
  const patching = usePatching();
  const removeCablesAtPort = useSynth((s) => s.removeCablesAtPort);
  return (
    <div className="jack-slot">
      <div
        className="jack"
        data-jack={jackKey(moduleId, port.id, dir)}
        data-module={moduleId}
        data-port={port.id}
        data-dir={dir}
        data-kind={port.kind}
        title={`${port.label} (${port.kind}, ${dir === 'in' ? 'input' : 'output'})\nDrag to patch · Right-click to unplug`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          patching.startDrag(e, { module: moduleId, port: port.id, dir, kind: port.kind });
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          removeCablesAtPort(moduleId, port.id);
        }}
      />
      <span className="jack-label">{port.label}</span>
    </div>
  );
}

function GenericBody({ module }: { module: PatchModule }) {
  const setParam = useSynth((s) => s.setParam);
  const def = MODULE_DEFS[module.type];
  const params = def.params.filter((p) => !p.hidden);
  const selectors = params.filter((p) => p.options);
  const knobs = params.filter((p) => !p.options);
  return (
    <div className="body">
      {selectors.map((p) => (
        <Selector key={p.id} def={p} value={module.params[p.id] ?? p.default} onChange={(v) => setParam(module.id, p.id, v)} />
      ))}
      {knobs.length > 0 && (
        <div className="knobs">
          {knobs.map((p) => (
            <Knob key={p.id} def={p} value={module.params[p.id] ?? p.default} onChange={(v) => setParam(module.id, p.id, v)} />
          ))}
        </div>
      )}
    </div>
  );
}

function Body({ module }: { module: PatchModule }) {
  switch (module.type) {
    case 'keyboard':
      return <KeyboardBody module={module} />;
    case 'sequencer':
      return <SequencerBody module={module} />;
    case 'scope':
      return (
        <>
          <ScopeBody module={module} />
          <GenericBody module={module} />
        </>
      );
    default:
      return <GenericBody module={module} />;
  }
}

function ModuleViewImpl({ module }: { module: PatchModule }) {
  const def = MODULE_DEFS[module.type];
  const patching = usePatching();
  const moveModule = useSynth((s) => s.moveModule);
  const removeModule = useSynth((s) => s.removeModule);
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ px: number; py: number; x: number; y: number } | null>(null);

  // Measure jack centres once so the cable layer can route to them.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const measure = () => {
      const box = root.getBoundingClientRect();
      const offsets: Record<string, { x: number; y: number }> = {};
      root.querySelectorAll<HTMLElement>('[data-jack]').forEach((el) => {
        const r = el.getBoundingClientRect();
        offsets[el.dataset.jack!] = { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top };
      });
      patching.reportJacks(module.id, offsets);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(root);
    return () => {
      ro.disconnect();
      patching.reportJacks(module.id, null);
    };
  }, [module.id, patching]);

  return (
    <div
      ref={rootRef}
      className="module"
      data-category={def.category}
      data-type={module.type}
      style={{ left: module.x, top: module.y, width: moduleWidth(module.type) }}
    >
      <div
        className="module__header"
        title={def.description}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { px: e.clientX, py: e.clientY, x: module.x, y: module.y };
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (d) moveModule(module.id, d.x + e.clientX - d.px, d.y + e.clientY - d.py);
        }}
        onPointerUp={() => (dragRef.current = null)}
        onPointerCancel={() => (dragRef.current = null)}
      >
        <span className="module__dot" />
        <span className="module__title">{def.label}</span>
        <button type="button" className="module__close" aria-label={`Remove ${def.label}`} title="Remove module" onClick={() => removeModule(module.id)}>
          ×
        </button>
      </div>
      <Body module={module} />
      {(def.inputs.length > 0 || def.outputs.length > 0) && (
        <div className="module__jacks">
          <div className="jack-group">
            {def.inputs.map((p) => (
              <Jack key={p.id} moduleId={module.id} port={p} dir="in" />
            ))}
          </div>
          <div className="jack-group jack-group--out">
            {def.outputs.map((p) => (
              <Jack key={p.id} moduleId={module.id} port={p} dir="out" />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export const ModuleView = memo(ModuleViewImpl);
