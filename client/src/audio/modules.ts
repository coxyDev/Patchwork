/**
 * One factory per module type in the catalog (shared/src/catalog.ts). Each builds the Web Audio nodes for a
 * module and returns a `ModuleInstance` (see types.ts): the jacks other modules can plug cables into, plus
 * `setParam` for knobs and `dispose` for cleanup. TypeScript requires every catalog type to have a factory.
 *
 * Signal conventions (match the catalog): pitch CV is 1 unit = 1 octave with 0 = C4, gates are 0 or 1, and a
 * cable is just a connection between nodes, so any output can modulate any input, as on a real modular.
 * Knob changes go through `ramp` (a short exponential glide) so turning a knob never clicks.
 */
import { SEQ_STEPS, type ModuleType } from '@patchwork/shared';
import {
  C4_HZ,
  clamp,
  constantSource,
  pinkNoiseBuffer,
  ramp,
  reverbImpulse,
  safeDisconnect,
  softClipCurve,
  whiteNoiseBuffer,
} from './helpers';
import { EXTRA_FACTORIES } from './extraModules';
import type { FactoryArgs, ModuleFactory, ModuleInstance } from './types';

// The `wave` and `type` params are stored as numbers (indexes into these lists); the order matches the
// option labels in the catalog.
const WAVE_TYPES: OscillatorType[] = ['sine', 'triangle', 'sawtooth', 'square'];
const FILTER_TYPES: BiquadFilterType[] = ['lowpass', 'highpass', 'bandpass', 'notch'];

const waveType = (index: number): OscillatorType => WAVE_TYPES[Math.round(index)] ?? 'sine';

// ---------------------------------------------------------------------------
// Controllers
// ---------------------------------------------------------------------------

// Monophonic keyboard: outputs a pitch CV and a gate. Last-note priority: with several keys held the newest
// wins, and releasing it falls back to the previous one (so the gate only closes when no key is held).
const keyboard: ModuleFactory = ({ ctx, params }) => {
  const p = { ...params };
  const pitch = constantSource(ctx, 0);
  const gate = constantSource(ctx, 0);
  const held: number[] = []; // MIDI-style note numbers in press order; 60 = middle C

  const apply = () => {
    const now = ctx.currentTime;
    const top = held[held.length - 1];
    if (top === undefined) {
      gate.offset.cancelScheduledValues(now);
      gate.offset.setValueAtTime(0, now);
      return;
    }
    const target = (top - 60) / 12 + (p.octave ?? 0); // semitones from middle C -> octaves (1V/oct)
    const glide = p.glide ?? 0;
    pitch.offset.cancelScheduledValues(now);
    if (glide < 0.002) pitch.offset.setValueAtTime(target, now);
    // Exponential approach: after `glide` seconds (3 time constants) the pitch is ~95% of the way there.
    else pitch.offset.setTargetAtTime(target, now, glide / 3);
    gate.offset.cancelScheduledValues(now);
    gate.offset.setValueAtTime(1, now);
  };

  return {
    inputs: {},
    outputs: { pitch, gate },
    setParam(id, value) {
      p[id] = value;
      if (id === 'octave' && held.length) apply();
    },
    noteOn(note) {
      const i = held.indexOf(note);
      if (i >= 0) held.splice(i, 1);
      held.push(note);
      apply();
    },
    noteOff(note) {
      const i = held.indexOf(note);
      if (i >= 0) held.splice(i, 1);
      apply();
    },
    allNotesOff() {
      held.length = 0;
      apply();
    },
    dispose() {
      pitch.stop();
      gate.stop();
      safeDisconnect(pitch);
      safeDisconnect(gate);
    },
  };
};

// 8-step sequencer with its own clock. A JavaScript timer is not accurate enough for music (browsers delay
// and throttle it), so we use the standard Web Audio approach: a coarse timer wakes every 25 ms and schedules
// the next ~200 ms of notes ahead of time on the audio clock, which is sample-accurate. A late timer tick
// then costs nothing as long as it is not later than the lookahead.
const sequencer: ModuleFactory = ({ ctx, params }) => {
  const p = { ...params };
  const pitch = constantSource(ctx, 0);
  const gate = constantSource(ctx, 0);

  const LOOKAHEAD = 0.2;
  const TICK_MS = 25;
  let running = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  let nextTime = 0;
  let nextStep = 0;
  // Recent steps with their scheduled audio-clock times, so the UI can highlight the step being heard now
  // (scheduling runs ahead of what is audible).
  const played: { step: number; time: number }[] = [];

  const tick = () => {
    while (nextTime < ctx.currentTime + LOOKAHEAD) {
      const steps = Math.round(clamp(p.steps ?? SEQ_STEPS, 1, SEQ_STEPS));
      const i = nextStep % steps;
      const stepDur = 60 / (p.tempo ?? 110) / 2; // eighth notes
      const semis = (p.octave ?? 0) * 12 + (p[`pitch${i + 1}`] ?? 0);
      pitch.offset.setValueAtTime(semis / 12, nextTime);
      if ((p[`on${i + 1}`] ?? 1) >= 0.5) {
        gate.offset.setValueAtTime(1, nextTime);
        gate.offset.setValueAtTime(0, nextTime + stepDur * Math.min(p.gateLen ?? 0.5, 0.95));
      } else {
        gate.offset.setValueAtTime(0, nextTime);
      }
      played.push({ step: i, time: nextTime });
      if (played.length > 24) played.shift();
      nextTime += stepDur;
      nextStep = i + 1;
    }
  };

  const stop = () => {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
    running = false;
    const now = ctx.currentTime;
    gate.offset.cancelScheduledValues(now);
    gate.offset.setValueAtTime(0, now);
    played.length = 0;
  };

  return {
    inputs: {},
    outputs: { pitch, gate },
    setParam(id, value) {
      p[id] = value;
    },
    start() {
      if (running) return;
      running = true;
      nextTime = ctx.currentTime + 0.05;
      nextStep = 0;
      tick();
      timer = setInterval(tick, TICK_MS);
    },
    stop,
    isRunning: () => running,
    currentStep() {
      if (!running) return -1;
      let step = -1;
      for (const e of played) if (e.time <= ctx.currentTime) step = e.step;
      return step;
    },
    dispose() {
      stop();
      pitch.stop();
      gate.stop();
      safeDisconnect(pitch);
      safeDisconnect(gate);
    },
  };
};

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

// Oscillator. The pitch input is wired to the oscillator's `detune` (in cents), so 1 CV unit = 1200 cents =
// one octave, exactly tracking the 1V/oct convention. The FM input adds directly to frequency in Hz.
const vco: ModuleFactory = ({ ctx, params }) => {
  const p = { ...params };
  const osc = ctx.createOscillator();
  const pitchIn = ctx.createGain(); // 1 CV unit -> 1200 cents
  const fmIn = ctx.createGain(); // CV/audio -> Hz of frequency deviation
  const out = ctx.createGain();

  osc.type = waveType(p.wave ?? 2);
  osc.frequency.value = C4_HZ * 2 ** (p.octave ?? 0);
  osc.detune.value = (p.coarse ?? 0) * 100 + (p.fine ?? 0);
  pitchIn.gain.value = 1200;
  fmIn.gain.value = p.fmAmount ?? 0;
  out.gain.value = p.level ?? 0.5;

  pitchIn.connect(osc.detune);
  fmIn.connect(osc.frequency);
  osc.connect(out);
  osc.start();

  return {
    inputs: { pitch: pitchIn, fm: fmIn },
    outputs: { out },
    setParam(id, value) {
      p[id] = value;
      switch (id) {
        case 'wave':
          osc.type = waveType(value);
          break;
        case 'octave':
          ramp(osc.frequency, ctx, C4_HZ * 2 ** value, 0.005);
          break;
        case 'coarse':
        case 'fine':
          ramp(osc.detune, ctx, (p.coarse ?? 0) * 100 + (p.fine ?? 0), 0.005);
          break;
        case 'fmAmount':
          ramp(fmIn.gain, ctx, value);
          break;
        case 'level':
          ramp(out.gain, ctx, value);
          break;
      }
    },
    dispose() {
      osc.stop();
      [osc, pitchIn, fmIn, out].forEach((n) => safeDisconnect(n));
    },
  };
};

// Noise. Both colours run all the time and the colour switch crossfades between them, avoiding a click
// from stopping and starting a source.
const noise: ModuleFactory = ({ ctx, params }) => {
  const p = { ...params };
  const white = ctx.createBufferSource();
  const pink = ctx.createBufferSource();
  white.buffer = whiteNoiseBuffer(ctx);
  pink.buffer = pinkNoiseBuffer(ctx);
  white.loop = pink.loop = true;
  const whiteGain = ctx.createGain();
  const pinkGain = ctx.createGain();
  const out = ctx.createGain();
  white.connect(whiteGain).connect(out);
  pink.connect(pinkGain).connect(out);
  white.start();
  pink.start();

  const applyColor = () => {
    const isPink = (p.color ?? 0) >= 0.5;
    ramp(whiteGain.gain, ctx, isPink ? 0 : 1, 0.005);
    ramp(pinkGain.gain, ctx, isPink ? 1 : 0, 0.005);
  };
  out.gain.value = p.level ?? 0.5;
  whiteGain.gain.value = (p.color ?? 0) >= 0.5 ? 0 : 1;
  pinkGain.gain.value = (p.color ?? 0) >= 0.5 ? 1 : 0;

  return {
    inputs: {},
    outputs: { out },
    setParam(id, value) {
      p[id] = value;
      if (id === 'color') applyColor();
      if (id === 'level') ramp(out.gain, ctx, value);
    },
    dispose() {
      white.stop();
      pink.stop();
      [white, pink, whiteGain, pinkGain, out].forEach((n) => safeDisconnect(n));
    },
  };
};

// ---------------------------------------------------------------------------
// Modulators
// ---------------------------------------------------------------------------

const lfo: ModuleFactory = ({ ctx, params }) => {
  const p = { ...params };
  const osc = ctx.createOscillator();
  const out = ctx.createGain();
  osc.type = waveType(p.wave ?? 0);
  osc.frequency.value = p.rate ?? 2;
  out.gain.value = p.depth ?? 1;
  osc.connect(out);
  osc.start();

  return {
    inputs: {},
    outputs: { out },
    setParam(id, value) {
      p[id] = value;
      if (id === 'wave') osc.type = waveType(value);
      if (id === 'rate') ramp(osc.frequency, ctx, value, 0.02);
      if (id === 'depth') ramp(out.gain, ctx, value);
    },
    dispose() {
      osc.stop();
      safeDisconnect(osc);
      safeDisconnect(out);
    },
  };
};

// Envelope generator. Runs as an AudioWorklet (client/public/worklets/processors.js) because it must react
// to the gate signal sample by sample, which the built-in nodes cannot do.
const adsr: ModuleFactory = ({ ctx, params }) => {
  const node = new AudioWorkletNode(ctx, 'adsr-processor', {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
  });
  const setAll = (p: Record<string, number>) => {
    for (const name of ['attack', 'decay', 'sustain', 'release']) {
      const param = node.parameters.get(name);
      if (param && p[name] !== undefined) param.value = p[name]!;
    }
  };
  setAll(params);

  return {
    inputs: { gate: node },
    outputs: { out: node },
    setParam(id, value) {
      const param = node.parameters.get(id);
      if (param) param.setValueAtTime(value, ctx.currentTime);
    },
    dispose() {
      safeDisconnect(node);
    },
  };
};

// ---------------------------------------------------------------------------
// Processors
// ---------------------------------------------------------------------------

// Filter. The cutoff CV drives `detune` (cents), so CV is in octaves, like pitch: +1 doubles the cutoff.
const vcf: ModuleFactory = ({ ctx, params }) => {
  const p = { ...params };
  const filter = ctx.createBiquadFilter();
  const cutoffIn = ctx.createGain(); // CV (octaves) * amount -> cents
  cutoffIn.connect(filter.detune);

  const applyShape = () => {
    const mode = Math.round(p.type ?? 0);
    filter.type = FILTER_TYPES[mode] ?? 'lowpass';
    const res = p.resonance ?? 0.2;
    // LP/HP Q is in dB; BP/Notch Q is linear.
    filter.Q.value = mode < 2 ? res * 18 : 0.5 + res * 14;
  };
  applyShape();
  filter.frequency.value = p.cutoff ?? 1000;
  cutoffIn.gain.value = (p.cvAmount ?? 1) * 1200;

  return {
    inputs: { in: filter, cutoff: cutoffIn },
    outputs: { out: filter },
    setParam(id, value) {
      p[id] = value;
      if (id === 'cutoff') ramp(filter.frequency, ctx, value, 0.01);
      else if (id === 'cvAmount') ramp(cutoffIn.gain, ctx, value * 1200);
      else if (id === 'type' || id === 'resonance') applyShape();
    },
    dispose() {
      safeDisconnect(filter);
      safeDisconnect(cutoffIn);
    },
  };
};

// Amplifier. The gain AudioParam is exposed as the `cv` input, so a connected cable (typically an envelope)
// is added to the base gain; the base is set to 0 while patched so the CV alone controls loudness.
const vca: ModuleFactory = ({ ctx, params }) => {
  const stage = ctx.createGain(); // gain param is the CV input
  const level = ctx.createGain();
  stage.connect(level);
  stage.gain.value = 1;
  level.gain.value = params.level ?? 1;

  return {
    inputs: { in: stage, cv: stage.gain },
    outputs: { out: level },
    // With a CV patched the CV alone sets the gain; unpatched the VCA is open.
    onConnectionsChanged(connected) {
      ramp(stage.gain, ctx, connected.has('cv') ? 0 : 1, 0.005);
    },
    setParam(id, value) {
      if (id === 'level') ramp(level.gain, ctx, value);
    },
    dispose() {
      safeDisconnect(stage);
      safeDisconnect(level);
    },
  };
};

const mixer: ModuleFactory = ({ ctx, params }) => {
  const master = ctx.createGain();
  master.gain.value = params.master ?? 1;
  const channels = [1, 2, 3, 4].map((i) => {
    const g = ctx.createGain();
    g.gain.value = params[`level${i}`] ?? 0.7;
    g.connect(master);
    return g;
  });

  return {
    inputs: Object.fromEntries(channels.map((g, i) => [`in${i + 1}`, g])),
    outputs: { out: master },
    setParam(id, value) {
      if (id === 'master') ramp(master.gain, ctx, value);
      const m = /^level(\d)$/.exec(id);
      if (m) {
        const ch = channels[Number(m[1]) - 1];
        if (ch) ramp(ch.gain, ctx, value);
      }
    },
    dispose() {
      channels.forEach((g) => safeDisconnect(g));
      safeDisconnect(master);
    },
  };
};

// Scale (negative values invert) and offset any signal: out = in * gain + offset.
const attenuverter: ModuleFactory = ({ ctx, params }) => {
  const scale = ctx.createGain();
  const sum = ctx.createGain();
  const offset = constantSource(ctx, params.offset ?? 0);
  scale.gain.value = params.gain ?? 1;
  scale.connect(sum);
  offset.connect(sum);

  return {
    inputs: { in: scale },
    outputs: { out: sum },
    setParam(id, value) {
      if (id === 'gain') ramp(scale.gain, ctx, value);
      if (id === 'offset') ramp(offset.offset, ctx, value);
    },
    dispose() {
      offset.stop();
      [scale, sum, offset].forEach((n) => safeDisconnect(n));
    },
  };
};

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

// Feedback delay: input -> delay line -> tone filter -> back into the line (the feedback loop) and out. The
// tone filter inside the loop darkens each repeat, like tape. This is the one module a cable cycle may pass
// through (see graph.ts), because Web Audio only permits feedback loops that contain a DelayNode.
const delay: ModuleFactory = ({ ctx, params }) => {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const line = ctx.createDelay(2);
  const tone = ctx.createBiquadFilter();
  const feedback = ctx.createGain();

  tone.type = 'lowpass';
  line.delayTime.value = params.time ?? 0.35;
  tone.frequency.value = params.tone ?? 4000;
  feedback.gain.value = params.feedback ?? 0.4;
  const mix = params.mix ?? 0.35;
  dry.gain.value = 1 - mix;
  wet.gain.value = mix;

  input.connect(dry).connect(output);
  input.connect(line);
  line.connect(tone);
  tone.connect(feedback).connect(line);
  tone.connect(wet).connect(output);

  return {
    inputs: { in: input },
    outputs: { out: output },
    setParam(id, value) {
      if (id === 'time') ramp(line.delayTime, ctx, value, 0.06);
      if (id === 'feedback') ramp(feedback.gain, ctx, value);
      if (id === 'tone') ramp(tone.frequency, ctx, value);
      if (id === 'mix') {
        ramp(dry.gain, ctx, 1 - value);
        ramp(wet.gain, ctx, value);
      }
    },
    dispose() {
      [input, output, dry, wet, line, tone, feedback].forEach((n) => safeDisconnect(n));
    },
  };
};

// Convolution reverb using a generated impulse response (see reverbImpulse in helpers.ts).
const reverb: ModuleFactory = ({ ctx, params }) => {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dry = ctx.createGain();
  const wet = ctx.createGain();
  const conv = ctx.createConvolver();
  const mix = params.mix ?? 0.3;
  dry.gain.value = 1 - mix;
  wet.gain.value = mix;
  conv.buffer = reverbImpulse(ctx, params.decay ?? 2.5);

  input.connect(dry).connect(output);
  input.connect(conv).connect(wet).connect(output);

  let rebuild: ReturnType<typeof setTimeout> | undefined;
  return {
    inputs: { in: input },
    outputs: { out: output },
    setParam(id, value) {
      if (id === 'mix') {
        ramp(dry.gain, ctx, 1 - value);
        ramp(wet.gain, ctx, value);
      }
      if (id === 'decay') {
        // Regenerating the impulse is costly, so wait for the knob to settle.
        clearTimeout(rebuild);
        rebuild = setTimeout(() => {
          conv.buffer = reverbImpulse(ctx, value);
        }, 150);
      }
    },
    dispose() {
      clearTimeout(rebuild);
      [input, output, dry, wet, conv].forEach((n) => safeDisconnect(n));
    },
  };
};

// Distortion: boost (drive), soft-clip with tanh, then trim the level. 4x oversampling stops the harsh
// new frequencies created by clipping from folding back down as aliasing.
const distortion: ModuleFactory = ({ ctx, params }) => {
  const pre = ctx.createGain();
  const shaper = ctx.createWaveShaper();
  const post = ctx.createGain();
  shaper.curve = softClipCurve();
  shaper.oversample = '4x';
  pre.gain.value = params.drive ?? 4;
  post.gain.value = params.level ?? 0.6;
  pre.connect(shaper).connect(post);

  return {
    inputs: { in: pre },
    outputs: { out: post },
    setParam(id, value) {
      if (id === 'drive') ramp(pre.gain, ctx, value);
      if (id === 'level') ramp(post.gain, ctx, value);
    },
    dispose() {
      [pre, shaper, post].forEach((n) => safeDisconnect(n));
    },
  };
};

// ---------------------------------------------------------------------------
// Utility & output
// ---------------------------------------------------------------------------

// Oscilloscope. Audio passes straight through (input and output are the same node), so it can sit anywhere in a
// chain; the analyser just listens. Drawing happens in bodies/ScopeBody.tsx, which reads `analyser`.
const scope: ModuleFactory = ({ ctx }) => {
  const input = ctx.createGain();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 4096;
  analyser.smoothingTimeConstant = 0;
  input.connect(analyser);

  return {
    inputs: { in: input },
    outputs: { out: input },
    analyser,
    setParam() {
      /* timebase is purely a display setting, read by the UI */
    },
    dispose() {
      safeDisconnect(input);
      safeDisconnect(analyser);
    },
  };
};

// The only module that reaches the speakers: it feeds the engine's master bus, which goes through the limiter.
// Several Output modules simply sum.
const output: ModuleFactory = ({ ctx, master, params }) => {
  const volume = ctx.createGain();
  volume.gain.value = params.volume ?? 0.6;
  volume.connect(master);

  return {
    inputs: { in: volume },
    outputs: {},
    setParam(id, value) {
      if (id === 'volume') ramp(volume.gain, ctx, value, 0.02);
    },
    dispose() {
      safeDisconnect(volume);
    },
  };
};

export const MODULE_FACTORIES: Record<ModuleType, ModuleFactory> = {
  ...EXTRA_FACTORIES,
  keyboard,
  sequencer,
  vco,
  noise,
  lfo,
  adsr,
  vcf,
  vca,
  mixer,
  attenuverter,
  delay,
  reverb,
  distortion,
  scope,
  output,
};

export function createModule(type: ModuleType, args: FactoryArgs): ModuleInstance {
  return MODULE_FACTORIES[type](args);
}
