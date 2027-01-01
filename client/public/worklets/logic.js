/* Logic & timing processors: clock, divider, Euclid, gate logic, Chance, Compare, and the clocked Step Seq.
 *
 * Gates are 0/1 signals. A "rising edge" is the sample where a gate passes above 0.5, which is how every module
 * here counts pulses. Each file in this folder is self-contained (worklet files cannot share code), so the small
 * helpers below are repeated at the top of each. */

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

/** Steady pulse with slower copies. Output 0 is the clock; 1 to 3 are every 2nd, 4th and 8th pulse. */
class ClockProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'tempo', defaultValue: 120, minValue: 30, maxValue: 300, automationRate: k },
      { name: 'rate', defaultValue: 1, minValue: 0, maxValue: 3, automationRate: k },
      { name: 'width', defaultValue: 0.5, minValue: 0.05, maxValue: 0.95, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.phase = 0;
    this.count = 0;
    this.wasRunning = false;
  }
  process(inputs, outputs, parameters) {
    const perBeat = [1, 2, 4, 8][Math.round(parameters.rate[0])] || 2;
    const inc = ((parameters.tempo[0] / 60) * perBeat) / sampleRate;
    const width = parameters.width[0];
    const run = inCh(inputs, 0);
    const gated = this.conn.has('run'); // with nothing patched into Run, the clock just runs
    const o = [0, 1, 2, 3].map((j) => outCh(outputs, j));
    const n = (o[0] || o[1] || o[2] || o[3] || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      const running = !gated || (run && run[i] > 0.5);
      if (!running) {
        if (this.wasRunning) {
          this.phase = 0;
          this.count = 0;
        }
        this.wasRunning = false;
        for (let j = 0; j < 4; j++) if (o[j]) o[j][i] = 0;
        continue;
      }
      this.wasRunning = true;
      const hi = this.phase < width ? 1 : 0;
      if (o[0]) o[0][i] = hi;
      if (o[1]) o[1][i] = this.count % 2 === 0 ? hi : 0;
      if (o[2]) o[2][i] = this.count % 4 === 0 ? hi : 0;
      if (o[3]) o[3][i] = this.count % 8 === 0 ? hi : 0;
      this.phase += inc;
      if (this.phase >= 1) {
        this.phase -= 1;
        this.count = (this.count + 1) % 8; // 2, 4 and 8 all divide 8, so the copies stay in step
      }
    }
    return true;
  }
}

/** Passes every Nth pulse, with a separate division for each of four outputs. */
class DividerProcessor extends Base {
  static get parameterDescriptors() {
    return ['divA', 'divB', 'divC', 'divD'].map((name, i) => ({
      name,
      defaultValue: [2, 3, 4, 8][i],
      minValue: 1,
      maxValue: 16,
      automationRate: k,
    }));
  }
  constructor() {
    super();
    this.count = 0;
    this.hi = false;
    this.rst = false;
    this.pass = [true, true, true, true];
  }
  process(inputs, outputs, parameters) {
    const g = inCh(inputs, 0);
    const r = inCh(inputs, 1);
    const divs = ['divA', 'divB', 'divC', 'divD'].map((name) => Math.max(1, Math.round(parameters[name][0])));
    const o = [0, 1, 2, 3].map((j) => outCh(outputs, j));
    const n = (o[0] || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      const rv = r ? r[i] > 0.5 : false;
      if (rv && !this.rst) this.count = 0;
      this.rst = rv;
      const gv = g ? g[i] > 0.5 : false;
      if (gv && !this.hi) {
        this.hi = true;
        // Decide which outputs let this pulse through, before counting it, so the first pulse always passes.
        for (let j = 0; j < 4; j++) this.pass[j] = this.count % divs[j] === 0;
        this.count = (this.count + 1) % 720720; // 720720 is divisible by every number from 1 to 16
      } else if (!gv) {
        this.hi = false;
      }
      for (let j = 0; j < 4; j++) if (o[j]) o[j][i] = this.hi && this.pass[j] ? 1 : 0;
    }
    return true;
  }
}

/** Euclidean rhythm: `pulses` hits spread as evenly as possible over `steps`, stepping on each clock pulse. */
class EuclidProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'steps', defaultValue: 8, minValue: 1, maxValue: 16, automationRate: k },
      { name: 'pulses', defaultValue: 3, minValue: 0, maxValue: 16, automationRate: k },
      { name: 'rotate', defaultValue: 0, minValue: 0, maxValue: 15, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.step = -1; // the first clock pulse plays step 0
    this.hi = false;
    this.rst = false;
    this.active = false;
  }
  process(inputs, outputs, parameters) {
    const clk = inCh(inputs, 0);
    const rst = inCh(inputs, 1);
    const steps = Math.max(1, Math.round(parameters.steps[0]));
    const pulses = Math.min(steps, Math.max(0, Math.round(parameters.pulses[0])));
    const rotate = Math.round(parameters.rotate[0]) % steps;
    const out = outCh(outputs, 0);
    const inv = outCh(outputs, 1);
    const n = (out || inv || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      const rv = rst ? rst[i] > 0.5 : false;
      if (rv && !this.rst) this.step = -1;
      this.rst = rv;
      const cv = clk ? clk[i] > 0.5 : false;
      if (cv && !this.hi) {
        this.hi = true;
        this.step = (this.step + 1) % steps;
        const idx = (this.step + rotate) % steps;
        // (idx * pulses) mod steps < pulses lands the hits as evenly as possible: 3 in 8 gives x..x..x.
        this.active = pulses > 0 && (idx * pulses) % steps < pulses;
      } else if (!cv) {
        this.hi = false;
      }
      if (out) out[i] = this.hi && this.active ? 1 : 0;
      if (inv) inv[i] = this.hi && !this.active ? 1 : 0;
    }
    return true;
  }
}

/** AND, OR, XOR of two gates, and NOT A. */
class LogicProcessor extends Base {
  process(inputs, outputs) {
    const a = inCh(inputs, 0);
    const b = inCh(inputs, 1);
    const o = [0, 1, 2, 3].map((j) => outCh(outputs, j));
    const n = (o[0] || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      const av = a ? a[i] > 0.5 : false;
      const bv = b ? b[i] > 0.5 : false;
      if (o[0]) o[0][i] = av && bv ? 1 : 0;
      if (o[1]) o[1][i] = av || bv ? 1 : 0;
      if (o[2]) o[2][i] = av !== bv ? 1 : 0;
      if (o[3]) o[3][i] = av ? 0 : 1;
    }
    return true;
  }
}

/** Sends each incoming pulse to output A or B by chance. */
class BernoulliProcessor extends Base {
  static get parameterDescriptors() {
    return [{ name: 'prob', defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: k }];
  }
  constructor() {
    super();
    this.hi = false;
    this.toA = true;
  }
  process(inputs, outputs, parameters) {
    const g = inCh(inputs, 0);
    const prob = parameters.prob[0];
    const a = outCh(outputs, 0);
    const b = outCh(outputs, 1);
    const n = (a || b || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      const gv = g ? g[i] > 0.5 : false;
      if (gv && !this.hi) {
        this.hi = true;
        this.toA = Math.random() < prob;
      } else if (!gv) {
        this.hi = false;
      }
      if (a) a[i] = this.hi && this.toA ? 1 : 0;
      if (b) b[i] = this.hi && !this.toA ? 1 : 0;
    }
    return true;
  }
}

/** Schmitt trigger: gate is high while the input is above the threshold, with a dead band to stop chatter. */
class CompareProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'threshold', defaultValue: 0, minValue: -1, maxValue: 1, automationRate: k },
      { name: 'hyst', defaultValue: 0.05, minValue: 0, maxValue: 0.5, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.state = false;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const t = inCh(inputs, 1);
    const base = parameters.threshold[0];
    const half = parameters.hyst[0] / 2;
    const g = outCh(outputs, 0);
    const inv = outCh(outputs, 1);
    const n = (g || inv || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      const thr = base + (t ? t[i] : 0);
      const v = x ? x[i] : 0;
      if (!this.state && v > thr + half) this.state = true;
      else if (this.state && v < thr - half) this.state = false;
      if (g) g[i] = this.state ? 1 : 0;
      if (inv) inv[i] = this.state ? 0 : 1;
    }
    return true;
  }
}

/** Eight-step sequencer that advances on each clock pulse. Outputs pitch (1V/oct), gate and position (0 to 1). */
const DEFAULT_PITCHES = [0, 3, 7, 10, 12, 10, 7, 3];
class StepSeqProcessor extends Base {
  static get parameterDescriptors() {
    const d = [
      { name: 'steps', defaultValue: 8, minValue: 1, maxValue: 8, automationRate: k },
      { name: 'octave', defaultValue: 0, minValue: -2, maxValue: 2, automationRate: k },
      { name: 'chance', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: k },
    ];
    for (let s = 1; s <= 8; s++) d.push({ name: 'pitch' + s, defaultValue: DEFAULT_PITCHES[s - 1], minValue: -24, maxValue: 24, automationRate: k });
    for (let s = 1; s <= 8; s++) d.push({ name: 'on' + s, defaultValue: 1, minValue: 0, maxValue: 1, automationRate: k });
    return d;
  }
  constructor() {
    super();
    this.step = -1;
    this.hi = false;
    this.rst = false;
    this.active = false;
    this.pitch = 0;
    this.pos = 0;
  }
  process(inputs, outputs, parameters) {
    const clk = inCh(inputs, 0);
    const rst = inCh(inputs, 1);
    const steps = Math.max(1, Math.round(parameters.steps[0]));
    const oct = Math.round(parameters.octave[0]);
    const chance = parameters.chance[0];
    const pitchOut = outCh(outputs, 0);
    const gateOut = outCh(outputs, 1);
    const posOut = outCh(outputs, 2);
    const n = (pitchOut || gateOut || posOut || { length: 0 }).length;
    for (let i = 0; i < n; i++) {
      const rv = rst ? rst[i] > 0.5 : false;
      if (rv && !this.rst) this.step = -1;
      this.rst = rv;
      const cv = clk ? clk[i] > 0.5 : false;
      if (cv && !this.hi) {
        this.hi = true;
        this.step = (this.step + 1) % steps;
        const s = this.step + 1;
        this.pitch = (oct * 12 + parameters['pitch' + s][0]) / 12;
        this.active = parameters['on' + s][0] >= 0.5 && Math.random() <= chance;
        this.pos = steps > 1 ? this.step / (steps - 1) : 0;
        this.port.postMessage({ step: this.step }); // lets the panel light the step being played
      } else if (!cv) {
        this.hi = false;
      }
      if (pitchOut) pitchOut[i] = this.pitch;
      if (gateOut) gateOut[i] = this.hi && this.active ? 1 : 0;
      if (posOut) posOut[i] = this.pos;
    }
    return true;
  }
}

registerProcessor('clock-processor', ClockProcessor);
registerProcessor('divider-processor', DividerProcessor);
registerProcessor('euclid-processor', EuclidProcessor);
registerProcessor('logic-processor', LogicProcessor);
registerProcessor('bernoulli-processor', BernoulliProcessor);
registerProcessor('compare-processor', CompareProcessor);
registerProcessor('stepseq-processor', StepSeqProcessor);
