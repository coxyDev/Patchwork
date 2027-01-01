/** Modal list of patches (factory presets, plus your own when signed in) with search, open and delete. */
import { useEffect, useRef, useState } from 'react';
import type { PatchSummary } from '@patchwork/shared';
import { api } from '../api';
import { useAuth } from '../authStore';
import { describeError, openPatch, removePatch } from '../patchActions';
import { useSynth } from '../store';

const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function Library({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<PatchSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const dirty = useSynth((s) => s.dirty);
  const currentId = useSynth((s) => s.patchId);
  const user = useAuth((s) => s.user);
  const openDialog = useAuth((s) => s.openDialog);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => inputRef.current?.focus(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Debounced search: wait 200 ms after the last keystroke before asking the server (no wait for the initial
  // load). `cancelled` discards a slow response that arrives after a newer search, so results cannot go out of
  // order. It reloads on sign-in/out (user id), since the visible patches differ, and after a delete (`reload`).
  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .listPatches(query)
        .then((res) => {
          if (cancelled) return;
          setItems(res.items);
          setError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setItems([]);
          setError(describeError(err));
        });
    }, query ? 200 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, reload, user?.id]);

  const open = async (p: PatchSummary) => {
    if (dirty && !window.confirm('You have unsaved changes. Discard them and open this patch?')) return;
    if (await openPatch(p.id)) onClose();
  };

  const remove = async (p: PatchSummary) => {
    if (!window.confirm(`Delete "${p.name}"? This cannot be undone.`)) return;
    if (await removePatch(p.id)) setReload((n) => n + 1);
  };

  return (
    <div className="scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label="Patch library">
        <div className="dialog__head">
          <h2>Patch library</h2>
          <button type="button" className="btn btn--ghost btn--icon" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <input
          ref={inputRef}
          className="dialog__search"
          type="search"
          placeholder="Search patches…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {!user && (
          <p className="dialog__note">
            Showing factory presets.{' '}
            <button type="button" className="link" onClick={() => openDialog('login', { reason: 'Sign in to see your saved patches.' })}>
              Sign in
            </button>{' '}
            to see your own patches.
          </p>
        )}
        <div className="dialog__list">
          {error && <p className="dialog__error">{error}</p>}
          {items === null && !error && <p className="dialog__muted">Loading…</p>}
          {items?.length === 0 && !error && <p className="dialog__muted">No patches found.</p>}
          {items?.map((p) => (
            <div key={p.id} className={`row${p.id === currentId ? ' is-current' : ''}`}>
              <button type="button" className="row__main" onClick={() => void open(p)}>
                <span className="row__name">
                  {p.name}
                  {p.isFactory && <span className="badge">Factory</span>}
                </span>
                {p.description && <span className="row__desc">{p.description}</span>}
                <span className="row__meta">
                  {p.moduleCount} modules · {dateFmt.format(new Date(p.updatedAt))}
                </span>
              </button>
              {!p.isFactory && (
                <button type="button" className="btn btn--ghost btn--danger" onClick={() => void remove(p)} aria-label={`Delete ${p.name}`}>
                  Delete
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
