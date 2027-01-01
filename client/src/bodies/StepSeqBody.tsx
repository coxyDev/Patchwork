/** Panel for the clocked Step Seq: the same step grid as the Sequencer, but it follows a patched clock instead of its own tempo. */
import { useEffect, useState } from 'react';
import { MODULE_DEFS, SEQ_STEPS, type ModuleInstance as PatchModule } from '@patchwork/shared';
import { Knob } from '../components/Knob';
import { noteName } from '../lib/params';
import { getEngine, useSynth } from '../store';
import { PitchBar } from './SequencerBody';

export function StepSeqBody({ module }: { module: PatchModule }) {
  const def = MODULE_DEFS.stepseq;
  const setParam = useSynth((s) => s.setParam);
  const audio = useSynth((s) => s.audio);
  const [current, setCurrent] = useState(-1);
  const id = module.id;

  // Light the step being played. The processor reports each step on the audio thread; we just read the latest.
  useEffect(() => {
    if (audio !== 'on') {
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
  }, [audio, id]);

  const steps = Math.round(module.params.steps ?? SEQ_STEPS);
  const knobs = def.params.filter((p) => !p.hidden);
  const octave = Math.round(module.params.octave ?? 0);

  return (
    <div className="body sequencer">
      <div className="sequencer__top">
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
          const inRange = n <= steps;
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
              <div className="step__note">{noteName(pitch + octave * 12)}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
