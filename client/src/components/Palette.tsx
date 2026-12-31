import { CATEGORY_LABELS, CATEGORY_ORDER, MODULE_DEFS, MODULE_TYPES, type ModuleType } from '@patchwork/shared';
import { findFreeSpot } from '../lib/layout';
import { useSynth } from '../store';
import { viewport } from './patching';

export function Palette() {
  const addModule = useSynth((s) => s.addModule);

  const place = (type: ModuleType) => {
    const existing = useSynth.getState().patch.modules;
    const spot = findFreeSpot(existing, type, viewport);
    addModule(type, spot.x, spot.y);
  };

  return (
    <aside className="palette" aria-label="Module palette">
      <h2 className="palette__heading">Modules</h2>
      {CATEGORY_ORDER.map((cat) => {
        const types = MODULE_TYPES.filter((t) => MODULE_DEFS[t].category === cat);
        return (
          <section key={cat} className="palette__group" data-category={cat}>
            <h3>{CATEGORY_LABELS[cat]}</h3>
            {types.map((t) => (
              <button
                key={t}
                type="button"
                className="palette__item"
                draggable
                title={MODULE_DEFS[t].description}
                onClick={() => place(t)}
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-patchwork-module', t);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
              >
                <span className="module__dot" />
                {MODULE_DEFS[t].label}
              </button>
            ))}
          </section>
        );
      })}
      <p className="palette__tip">Click or drag a module onto the rack.</p>
    </aside>
  );
}
