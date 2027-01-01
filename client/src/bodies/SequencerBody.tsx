/** Custom panel for the step sequencer: play button, tempo/steps knobs, and a column per step (gate button + pitch bar). */
import { useEffect, useRef, useState } from 'react';
import { MODULE_DEFS, SEQ_STEPS, type ModuleInstance as PatchModule } from '@patchwork/shared';
import { Knob } from '../components/Knob';
import { noteName } from '../lib/params';
import { getEngine, useSynth } from '../store';

const PITCH_MIN = -24;
const PITCH_MAX = 24;

/** Vertical bar you click or drag to set a step's pitch in semitones (-24 to +24, double-click for 0). */
export function PitchBar({ value, onChange, active }: { value: number; onChange: (v: number) => void; active: boolean }) {
  const dragging = useRef(false);

  const setFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const t = 1 - (e.clientY - rect.top) / rect.height;
    onChange(Math.round(Math.min(PITCH_MAX, Math.max(PITCH_MIN, PITCH_MIN + t * (PITCH_MAX - PITCH_MIN)))));
  };

  const fill = ((value - PITCH_MIN) / (PITCH_MAX - PITCH_MIN)) * 100;
  return (
    <div
      className={`pitchbar${active ? ' is-active' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label="Step pitch"
      aria-valuemin={PITCH_MIN}
      aria-valuemax={PITCH_MAX}
      aria-valuenow={value}
      aria-valuetext={noteName(value)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        setFromPointer(e);
      }}
      onPointerMove={(e) => dragging.current && setFromPointer(e)}
      onPointerUp={() => (dragging.current = false)}
      onPointerCancel={() => (dragging.current = false)}
      onDoubleClick={() => onChange(0)}
      onKeyDown={(e) => {
        const delta = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
        if (!delta) return;
        e.preventDefault();
        onChange(Math.min(PITCH_MAX, Math.max(PITCH_MIN, value + delta * (e.shiftKey ? 12 : 1))));
      }}
    >
      <div className="pitchbar__fill" style={{ height: `${fill}%` }} />
      <div className="pitchbar__zero" style={{ bottom: `${(-PITCH_MIN / (PITCH_MAX - PITCH_MIN)) * 100}%` }} />
    </div>
  );
}

export function SequencerBody({ module }: { module: PatchModule }) {
  const def = MODULE_DEFS.sequencer;
  const setParam = useSynth((s) => s.setParam);
  const running = useSynth((s) => s.running[module.id] ?? false);
  const toggle = useSynth((s) => s.toggleSequencer);
  const audio = useSynth((s) => s.audio);
  const [current, setCurrent] = useState(-1);
  const id = module.id;

  // Light the step being heard. The engine schedules slightly ahead, so we poll its audio-clock-based answer on
  // every frame instead of running our own timer, which would drift from the sound.
  useEffect(() => {
    if (!running || audio !== 'on') {
      setCurrent(-1);
      return;
    }
    let raf = 0;
    const loop = () => {
      const step = getEngine()?.getInstance(id)?.currentStep?.() ?? -1;
      setCurrent((prev) => (prev === step ? prev : step));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [running, audio, id]);

  const steps = Math.round(module.params.steps ?? SEQ_STEPS);
  const knobs = def.params.filter((p) => !p.hidden);

  return (
    <div className="body sequencer">
      <div className="sequencer__top">
        <button
          type="button"
          className={`play${running ? ' is-on' : ''}`}
          onClick={() => void toggle(id)}
          aria-pressed={running}
        >
          {running ? '■ Stop' : '▶ Play'}
        </button>
        <div className="knobs">
          {knobs.map((p) => (
            <Knob key={p.id} def={p} value={module.params[p.id] ?? p.default} onChange={(v) => setParam(id, p.id, v)} />
          ))}
        </div>
      </div>
      <div className="steps">
        {Array.from({ length: SEQ_STEPS }, (_, i) => {
          const n = i + 1;
          const on = (module.params[`on${n}`] ?? 1) >= 0.5;
          const pitch = module.params[`pitch${n}`] ?? 0;
          const inRange = n <= steps; // steps beyond the "Steps" knob stay visible but dimmed, as they are not played
          return (
            <div key={n} className={`step${inRange ? '' : ' is-muted'}${current === i ? ' is-current' : ''}`}>
              <button
                type="button"
                className={`step__gate${on ? ' is-on' : ''}`}
                aria-pressed={on}
                aria-label={`Step ${n} gate`}
                onClick={() => setParam(id, `on${n}`, on ? 0 : 1)}
              />
              <PitchBar value={pitch} active={on} onChange={(v) => setParam(id, `pitch${n}`, v)} />
              <div className="step__note">{noteName(pitch)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
