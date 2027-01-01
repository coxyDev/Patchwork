import { useState } from 'react';
import { CATEGORY_LABELS, CATEGORY_ORDER, MODULE_DEFS, type ModuleType } from '@patchwork/shared';
import { findFreeSpot } from '../lib/layout';
import { searchModules } from '../lib/palette';
import { useSynth } from '../store';
import { viewport } from './patching';

export function Palette() {
  const addModule = useSynth((s) => s.addModule);
  const [query, setQuery] = useState('');
  // Categories the user has folded away. Searching ignores this, so a hit is never hidden.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const searching = query.trim().length > 0;
  const matches = new Set(searchModules(query));

  const place = (type: ModuleType) => {
    const existing = useSynth.getState().patch.modules;
    const spot = findFreeSpot(existing, type, viewport);
    addModule(type, spot.x, spot.y);
  };

  const item = (t: ModuleType) => (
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
  );

  return (
    <aside className="palette" aria-label="Module palette">
      <h2 className="palette__heading">Modules</h2>
      <input
        type="search"
        className="palette__search"
        placeholder="Search modules…"
        aria-label="Search modules"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {CATEGORY_ORDER.map((cat) => {
        const types = Array.from(matches).filter((t) => MODULE_DEFS[t].category === cat);
        if (types.length === 0) return null;
        return (
          <details
            key={cat}
            className="palette__group"
            data-category={cat}
            open={searching || !collapsed.has(cat)}
            onToggle={(e) => {
              if (searching) return; // the toggle fires when search forces a group open; that is not the user's choice
              const isOpen = e.currentTarget.open;
              setCollapsed((prev) => {
                if (isOpen === !prev.has(cat)) return prev;
                const next = new Set(prev);
                if (isOpen) next.delete(cat);
                else next.add(cat);
                return next;
              });
            }}
          >
            <summary>
              {CATEGORY_LABELS[cat]}
              <span className="palette__count">{types.length}</span>
            </summary>
            {types.map(item)}
          </details>
        );
      })}
      {searching && matches.size === 0 && <p className="palette__tip">No module matches “{query.trim()}”.</p>}
      <p className="palette__tip">Click or drag a module onto the rack.</p>
    </aside>
  );
}
