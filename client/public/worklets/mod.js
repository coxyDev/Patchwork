/* Modulation & utility processors: Function, Wander, Chaos, Follower, Slew, Sample & Hold, Quantizer.
 * (Worklet files cannot share code, so the small helpers at the top are repeated in each file.) */

class Base extends AudioWorkletProcessor {
  constructor() {
    super();
    // Which input jacks have a cable, as reported by the main thread (see client/src/audio/worklet.ts).
    this.conn = new Set();
    this.port.onmessage = (e) => {
      if (e.data && e.data.connected) this.conn = new Set(e.data.connected);
    };
  }
}
const inCh = (inputs, i) => (inputs[i] && inputs[i][0]) || null;
const outCh = (outputs, i) => (outputs[i] && outputs[i][0]) || null;
const k = 'k-rate';
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Function generator: a trigger makes it rise then fall; with Cycle on it loops like an LFO. Output is 0 to 1. */
class FuncProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'rise', defaultValue: 0.2, minValue: 0.001, maxValue: 10, automationRate: k },
      { name: 'fall', defaultValue: 0.5, minValue: 0.001, maxValue: 10, automationRate: k },
      { name: 'shape', defaultValue: 0, minValue: -1, maxValue: 1, automationRate: k },
      { name: 'cycle', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.stage = 0; // 0 idle, 1 rising, 2 falling
    this.ph = 0;
    this.v = 0;
    this.startV = 0;
    this.peak = 1;
    this.hi = false;
    this.eor = 0;
    this.eoc = 0;
  }
  curve(x, c) {
    // c > 0 bends toward an exponential (slow start), c < 0 toward a logarithmic (fast start) shape.
    if (c >= 0) return Math.pow(x, 1 + c * 3);
    return 1 - Math.pow(1 - x, 1 - c * 3);
  }
  process(inputs, outputs, parameters) {
    const trig = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    const eorOut = outCh(outputs, 1);
    const eocOut = outCh(outputs, 2);
    const rise = Math.max(0.001, parameters.rise[0]);
    const fall = Math.max(0.001, parameters.fall[0]);
    const c = parameters.shape[0];
    const cycle = parameters.cycle[0] >= 0.5;
    const pulse = Math.floor(sampleRate * 0.008);
    const n = (out || eorOut || eocOut || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      const t = trig ? trig[i] > 0.5 : false;
      if (t && !this.hi) {
        this.stage = 1;
        this.ph = 0;
        this.startV = this.v;
      }
      this.hi = t;
      if (this.stage === 0 && cycle) {
        this.stage = 1;
        this.ph = 0;
        this.startV = this.v;
      }
      if (this.stage === 1) {
        this.ph += 1 / (rise * sampleRate);
        if (this.ph >= 1) {
          this.v = 1;
          this.peak = 1;
          this.stage = 2;
          this.ph = 0;
          this.eor = pulse;
        } else {
          this.v = this.startV + (1 - this.startV) * this.curve(this.ph, c);
        }
      } else if (this.stage === 2) {
        this.ph += 1 / (fall * sampleRate);
        if (this.ph >= 1) {
          this.v = 0;
          this.stage = 0;
          this.eoc = pulse;
        } else {
          this.v = this.peak * (1 - this.curve(this.ph, c));
        }
      }
      if (out) out[i] = this.v;
      if (eorOut) eorOut[i] = this.eor > 0 ? 1 : 0;
      if (eocOut) eocOut[i] = this.eoc > 0 ? 1 : 0;
      if (this.eor > 0) this.eor--;
      if (this.eoc > 0) this.eoc--;
    }
    return true;
  }
}

/** Random voltage: a new value each clock pulse (or at Rate with nothing patched), with a smoothed copy. */
class WanderProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'rate', defaultValue: 1, minValue: 0.05, maxValue: 30, automationRate: k },
      { name: 'glide', defaultValue: 0.7, minValue: 0, maxValue: 1, automationRate: k },
      { name: 'depth', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.held = 0;
    this.smooth = 0;
    this.timer = 0;
    this.hi = false;
    this.interval = sampleRate; // measured between clock pulses, so Glide scales with the tempo
    this.since = 0;
  }
  process(inputs, outputs, parameters) {
    const clk = inCh(inputs, 0);
    const smoothOut = outCh(outputs, 0);
    const stepOut = outCh(outputs, 1);
    const external = this.conn.has('clk');
    const period = sampleRate / parameters.rate[0];
    const glide = parameters.glide[0];
    const depth = parameters.depth[0];
    const n = (smoothOut || stepOut || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      let fire = false;
      this.since++;
      if (external) {
        const c = clk ? clk[i] > 0.5 : false;
        if (c && !this.hi) {
          fire = true;
          this.interval = Math.max(64, this.since);
          this.since = 0;
        }
        this.hi = c;
      } else {
        this.interval = period;
        if (++this.timer >= period) {
          this.timer = 0;
          fire = true;
        }
      }
      if (fire) this.held = Math.random() * 2 - 1;
      // Time constant of the smoothing: up to about half the time between values at full glide.
      const tc = Math.max(8, glide * this.interval * 0.5);
      this.smooth += (this.held - this.smooth) * (1 - Math.exp(-1 / tc));
      if (smoothOut) smoothOut[i] = this.smooth * depth;
      if (stepOut) stepOut[i] = this.held * depth;
    }
    return true;
  }
}

/** Lorenz attractor: three smooth, never-repeating signals. */
class ChaosProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'speed', defaultValue: 1, minValue: 0.05, maxValue: 60, automationRate: k },
      { name: 'chaos', defaultValue: 28, minValue: 20, maxValue: 40, automationRate: k },
      { name: 'depth', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.x = 1 + Math.random() * 0.1;
    this.y = 1;
    this.z = 20;
  }
  process(inputs, outputs, parameters) {
    const ox = outCh(outputs, 0);
    const oy = outCh(outputs, 1);
    const oz = outCh(outputs, 2);
    const dt = parameters.speed[0] / sampleRate;
    const rho = parameters.chaos[0];
    const depth = parameters.depth[0];
    const sigma = 10;
    const beta = 8 / 3;
    const n = (ox || oy || oz || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      // Midpoint (RK2) integration keeps the orbit stable at high speeds.
      const dx = sigma * (this.y - this.x);
      const dy = this.x * (rho - this.z) - this.y;
      const dz = this.x * this.y - beta * this.z;
      const mx = this.x + dx * dt * 0.5;
      const my = this.y + dy * dt * 0.5;
      const mz = this.z + dz * dt * 0.5;
      this.x += sigma * (my - mx) * dt;
      this.y += (mx * (rho - mz) - my) * dt;
      this.z += (mx * my - beta * mz) * dt;
      if (!(Math.abs(this.x) < 1e3 && Math.abs(this.y) < 1e3 && Math.abs(this.z) < 1e3)) {
        this.x = 1; this.y = 1; this.z = 20; // should never happen, but never stay stuck on a NaN
      }
      if (ox) ox[i] = clamp(this.x / 20, -1, 1) * depth;
      if (oy) oy[i] = clamp(this.y / 25, -1, 1) * depth;
      if (oz) oz[i] = clamp(this.z / 25 - 1, -1, 1) * depth;
    }
    return true;
  }
}

/** Envelope follower: loudness of the input as a control voltage. */
class FollowerProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'attack', defaultValue: 0.005, minValue: 0.001, maxValue: 0.5, automationRate: k },
      { name: 'release', defaultValue: 0.15, minValue: 0.005, maxValue: 2, automationRate: k },
      { name: 'gain', defaultValue: 2, minValue: 0, maxValue: 8, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.env = 0;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const a = 1 - Math.exp(-1 / (parameters.attack[0] * sampleRate));
    const r = 1 - Math.exp(-1 / (parameters.release[0] * sampleRate));
    const gain = parameters.gain[0];
    for (let i = 0; i < out.length; i++) {
      const v = Math.abs(x ? x[i] : 0);
      this.env += (v - this.env) * (v > this.env ? a : r);
      out[i] = this.env * gain;
    }
    return true;
  }
}

/** Slew limiter: smooths a signal with separate rise and fall times. */
class SlewProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'rise', defaultValue: 0.1, minValue: 0.0005, maxValue: 5, automationRate: k },
      { name: 'fall', defaultValue: 0.1, minValue: 0.0005, maxValue: 5, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.y = 0;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const up = 1 - Math.exp(-1 / (parameters.rise[0] * sampleRate));
    const down = 1 - Math.exp(-1 / (parameters.fall[0] * sampleRate));
    for (let i = 0; i < out.length; i++) {
      const v = x ? x[i] : 0;
      this.y += (v - this.y) * (v > this.y ? up : down);
      out[i] = this.y;
    }
    return true;
  }
}

/** Sample & hold. With nothing patched into In it samples its own noise. */
class SampleHoldProcessor extends Base {
  static get parameterDescriptors() {
    return [{ name: 'mode', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: k }];
  }
  constructor() {
    super();
    this.v = 0;
    this.hi = false;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const trig = inCh(inputs, 1);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const track = parameters.mode[0] >= 0.5;
    const noise = !this.conn.has('in');
    for (let i = 0; i < out.length; i++) {
      const t = trig ? trig[i] > 0.5 : false;
      const src = noise ? Math.random() * 2 - 1 : x ? x[i] : 0;
      if ((t && !this.hi) || (track && t)) this.v = src;
      this.hi = t;
      out[i] = this.v;
    }
    return true;
  }
}

/** Pitch quantizer: snaps 1V/oct pitch to the nearest note of a scale. */
const SCALE_NOTES = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], // Chromatic
  [0, 2, 4, 5, 7, 9, 11], // Major
  [0, 2, 3, 5, 7, 8, 10], // Minor
  [0, 2, 4, 7, 9], // Pent Maj
  [0, 3, 5, 7, 10], // Pent Min
  [0, 2, 3, 5, 7, 9, 10], // Dorian
  [0, 1, 3, 5, 7, 8, 10], // Phrygian
  [0, 2, 4, 6, 7, 9, 11], // Lydian
  [0, 2, 4, 6, 8, 10], // Whole Tone
  [0, 3, 5, 6, 7, 10], // Blues
  [0, 2, 3, 5, 7, 8, 11], // Harm Minor
  [0, 2, 3, 7, 8], // Hirajoshi
  [0, 2, 3, 5, 6, 8, 9, 11], // Diminished
];
class QuantizerProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'root', defaultValue: 0, minValue: 0, maxValue: 11, automationRate: k },
      { name: 'scale', defaultValue: 1, minValue: 0, maxValue: SCALE_NOTES.length - 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.last = null;
    this.pulse = 0;
    this.outV = 0;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    const trig = outCh(outputs, 1);
    const root = Math.round(parameters.root[0]);
    const notes = SCALE_NOTES[Math.round(parameters.scale[0])] || SCALE_NOTES[0];
    const pulseLen = Math.floor(sampleRate * 0.006);
    const n = (out || trig || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      const semis = (x ? x[i] : 0) * 12 - root;
      const oct = Math.floor(semis / 12);
      const rel = semis - oct * 12;
      // Candidates: every scale note, the next octave's first note, and the previous octave's last note.
      let best = notes[notes.length - 1] - 12;
      let bestD = Math.abs(rel - best);
      for (let j = 0; j < notes.length; j++) {
        const d = Math.abs(rel - notes[j]);
        if (d < bestD) { bestD = d; best = notes[j]; }
      }
      if (Math.abs(rel - 12) < bestD) best = 12;
      const note = oct * 12 + best + root;
      if (this.last !== null && note !== this.last) this.pulse = pulseLen;
      this.last = note;
      if (out) out[i] = note / 12;
      if (trig) trig[i] = this.pulse > 0 ? 1 : 0;
      if (this.pulse > 0) this.pulse--;
    }
    return true;
  }
}

registerProcessor('func-processor', FuncProcessor);
registerProcessor('wander-processor', WanderProcessor);
registerProcessor('chaos-processor', ChaosProcessor);
registerProcessor('follower-processor', FollowerProcessor);
registerProcessor('slew-processor', SlewProcessor);
registerProcessor('samplehold-processor', SampleHoldProcessor);
registerProcessor('quantizer-processor', QuantizerProcessor);
