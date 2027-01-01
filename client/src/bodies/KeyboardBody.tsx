/**
 * On-screen piano plus computer-keyboard playing (A W S E D F T G Y H U J K ... like a piano's home row; Z and X shift
 * the octave). Notes go straight to the audio engine's keyboard instance, bypassing the patch document, since
 * a key press is a live performance event, not an edit to be saved.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { MODULE_DEFS, type ModuleInstance as PatchModule } from '@patchwork/shared';
import { Knob } from '../components/Knob';
import { getEngine, useSynth } from '../store';

/** Computer-keyboard layout: semitones above C4 (a piano-style home row). */
const KEY_MAP: Record<string, number> = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15,
};

const FIRST_NOTE = 60; // C4
const SPAN = 24; // two octaves, plus the closing C
const IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

const WHITE_NOTES: number[] = [];
for (let s = 0; s <= SPAN; s++) if (!IS_BLACK[s % 12]) WHITE_NOTES.push(s);
const WHITE_W = 100 / WHITE_NOTES.length;

/** True when focus is in a text field, so typing a patch name does not play notes. */
function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}

export function KeyboardBody({ module }: { module: PatchModule }) {
  const def = MODULE_DEFS.keyboard;
  const setParam = useSynth((s) => s.setParam);
  const powerOn = useSynth((s) => s.powerOn);
  const audio = useSynth((s) => s.audio);
  const [down, setDown] = useState<ReadonlySet<number>>(new Set());
  const downRef = useRef(new Set<number>());
  const id = module.id;
  const octave = module.params.octave ?? 0;

  // Held notes live in a ref (so event handlers always see the current set) and are copied into state only to
  // re-render the highlighted keys.
  const sync = () => setDown(new Set(downRef.current));

  const noteOn = useCallback(
    async (note: number) => {
      if (downRef.current.has(note)) return; // ignore key auto-repeat and duplicate presses
      downRef.current.add(note);
      sync();
      // Playing a key is a user gesture, so it is allowed to start audio. Convenient: no need to press power first.
      if (useSynth.getState().audio !== 'on') await powerOn();
      getEngine()?.getInstance(id)?.noteOn?.(note);
    },
    [id, powerOn],
  );

  const noteOff = useCallback(
    (note: number) => {
      if (!downRef.current.delete(note)) return;
      sync();
      getEngine()?.getInstance(id)?.noteOff?.(note);
    },
    [id],
  );

  // Computer keyboard.
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' || key === 'x') {
        const cur = useSynth.getState().patch.modules.find((m) => m.id === id)?.params.octave ?? 0;
        setParam(id, 'octave', Math.min(3, Math.max(-3, cur + (key === 'x' ? 1 : -1))));
        return;
      }
      const semis = KEY_MAP[key];
      if (semis !== undefined) void noteOn(FIRST_NOTE + semis);
    };
    const onUp = (e: KeyboardEvent) => {
      const semis = KEY_MAP[e.key.toLowerCase()];
      if (semis !== undefined) noteOff(FIRST_NOTE + semis);
    };
    const release = () => {
      for (const n of [...downRef.current]) noteOff(n);
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    // Releasing on window blur: if you alt-tab while holding a key the keyup never arrives, leaving a note stuck on.
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', release);
      release();
    };
  }, [id, noteOn, noteOff, setParam]);

  // Audio was switched off or the engine rebuilt: forget stuck notes.
  useEffect(() => {
    if (audio !== 'on') {
      downRef.current.clear();
      sync();
    }
  }, [audio]);

  const keyHandlers = (note: number) => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      void noteOn(note);
    },
    onPointerUp: () => noteOff(note),
    onPointerCancel: () => noteOff(note),
  });

  return (
    <div className="body keyboard">
      <div className="keyboard__top">
        <div className="knobs">
          {def.params.map((p) => (
            <Knob key={p.id} def={p} value={module.params[p.id] ?? p.default} onChange={(v) => setParam(id, p.id, v)} />
          ))}
        </div>
        <div className="keyboard__hint">
          <kbd>A</kbd>–<kbd>P</kbd> play · <kbd>Z</kbd>/<kbd>X</kbd> octave
          <div className="keyboard__octave">Octave {octave > 0 ? `+${octave}` : octave}</div>
        </div>
      </div>
      <div className="piano" role="group" aria-label="On-screen keyboard">
        {WHITE_NOTES.map((s, i) => (
          <div
            key={s}
            className={`piano__white${down.has(FIRST_NOTE + s) ? ' is-down' : ''}`}
            style={{ left: `${i * WHITE_W}%`, width: `${WHITE_W}%` }}
            {...keyHandlers(FIRST_NOTE + s)}
          />
        ))}
        {Array.from({ length: SPAN + 1 }, (_, s) => s)
          .filter((s) => IS_BLACK[s % 12])
          .map((s) => {
            const whitesBefore = WHITE_NOTES.filter((w) => w < s).length;
            const bw = WHITE_W * 0.62;
            return (
              <div
                key={s}
                className={`piano__black${down.has(FIRST_NOTE + s) ? ' is-down' : ''}`}
                style={{ left: `${whitesBefore * WHITE_W - bw / 2}%`, width: `${bw}%` }}
                {...keyHandlers(FIRST_NOTE + s)}
              />
            );
          })}
      </div>
    </div>
  );
}
