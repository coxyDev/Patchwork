/* Audio-shaping processors: Low-Pass Gate, Wavefolder, Bit Crusher, Ring Mod, Crossfader, Vowel, Chorus,
 * Phaser, Freq Shift and Grains. */

class Base extends AudioWorkletProcessor {
  constructor() {
    super();
    this.conn = new Set(); // input jacks with a cable (see client/src/audio/worklet.ts)
    this.port.onmessage = (e) => {
      if (e.data && e.data.connected) this.conn = new Set(e.data.connected);
    };
  }
}
const inCh = (inputs, i) => (inputs[i] && inputs[i][0]) || null;
const outCh = (outputs, i) => (outputs[i] && outputs[i][0]) || null;
const k = 'k-rate';
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const par = (name, def, min, max) => ({ name, defaultValue: def, minValue: min, maxValue: max, automationRate: k });

/** Low-pass gate: a filter and an amplifier that open together, following a slow "vactrol" envelope. */
class LpgProcessor extends Base {
  static get parameterDescriptors() {
    return [par('decay', 0.25, 0.02, 3), par('mode', 0, 0, 2), par('bright', 0.7, 0, 1)];
  }
  constructor() {
    super();
    this.v = 0;
    this.s1 = 0;
    this.s2 = 0;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const cv = inCh(inputs, 1);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const mode = Math.round(parameters.mode[0]);
    const top = 1000 * Math.pow(20, parameters.bright[0]);
    const atk = 1 - Math.exp(-1 / (0.002 * sampleRate));
    const rel = 1 - Math.exp(-1 / ((parameters.decay[0] / 3) * sampleRate));
    const patched = this.conn.has('cv'); // with no cable the gate stays open, like a plain filter
    for (let i = 0; i < out.length; i++) {
      const target = patched ? clamp(cv ? cv[i] : 0, 0, 1) : 1;
      this.v += (target - this.v) * (target > this.v ? atk : rel);
      const v = this.v;
      let y = x ? x[i] : 0;
      if (mode !== 1) {
        const fc = 40 * Math.pow(top / 40, v);
        const a = 1 - Math.exp((-TAU * fc) / sampleRate);
        this.s1 += (y - this.s1) * a;
        this.s2 += (this.s1 - this.s2) * a;
        y = this.s2;
      }
      out[i] = mode === 2 ? y : y * v;
    }
    return true;
  }
}

/** Wavefolder: drives the signal into a triangle-shaped fold so peaks bounce back instead of clipping. */
class FoldProcessor extends Base {
  static get parameterDescriptors() {
    return [par('fold', 0.4, 0, 1), par('sym', 0, -1, 1), par('level', 0.8, 0, 1)];
  }
  constructor() {
    super();
    this.dcX = 0;
    this.dcY = 0;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const cv = inCh(inputs, 1);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const base = parameters.fold[0];
    const sym = parameters.sym[0] * 0.6;
    const level = parameters.level[0];
    const patched = this.conn.has('fold');
    const hp = 1 - 20 / sampleRate; // removes the DC that an asymmetric fold creates
    for (let i = 0; i < out.length; i++) {
      const f = clamp(base + (patched && cv ? cv[i] * 0.5 : 0), 0, 1);
      const g = 1 + f * f * 14;
      const v = (x ? x[i] : 0) * g + sym;
      const t = 0.25 * v + 0.25;
      let y = 4 * Math.abs(t - Math.round(t)) - 1; // triangle wave: folds anything into -1..1
      const hpOut = y - this.dcX + hp * this.dcY;
      this.dcX = y;
      this.dcY = hpOut;
      out[i] = hpOut * level;
    }
    return true;
  }
}

/** Bit crusher: quantises the level and holds samples for a while to lower the sample rate. */
class BitcrushProcessor extends Base {
  static get parameterDescriptors() {
    return [par('bits', 6, 1, 16), par('rate', 8000, 200, 48000), par('mix', 1, 0, 1)];
  }
  constructor() {
    super();
    this.acc = 1;
    this.held = 0;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const half = Math.pow(2, parameters.bits[0]) / 2;
    const step = Math.min(1, parameters.rate[0] / sampleRate);
    const mix = parameters.mix[0];
    for (let i = 0; i < out.length; i++) {
      const v = x ? x[i] : 0;
      this.acc += step;
      if (this.acc >= 1) {
        this.acc -= 1;
        this.held = Math.round(clamp(v, -1, 1) * half) / half;
      }
      out[i] = v * (1 - mix) + this.held * mix;
    }
    return true;
  }
}

/** Ring modulator. With nothing patched into Carrier it uses a built-in sine oscillator. */
class RingProcessor extends Base {
  static get parameterDescriptors() {
    return [par('freq', 220, 20, 4000), par('mix', 1, 0, 1)];
  }
  constructor() {
    super();
    this.ph = 0;
  }
  process(inputs, outputs, parameters) {
    const a = inCh(inputs, 0);
    const b = inCh(inputs, 1);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const inc = parameters.freq[0] / sampleRate;
    const mix = parameters.mix[0];
    const external = this.conn.has('b');
    for (let i = 0; i < out.length; i++) {
      this.ph += inc;
      if (this.ph >= 1) this.ph -= 1;
      const carrier = external ? (b ? b[i] : 0) : Math.sin(TAU * this.ph);
      const v = a ? a[i] : 0;
      out[i] = v * (1 - mix) + v * carrier * mix;
    }
    return true;
  }
}

/** Crossfader between two signals, with CV control of the position. */
class BlendProcessor extends Base {
  static get parameterDescriptors() {
    return [par('mix', 0.5, 0, 1)];
  }
  process(inputs, outputs, parameters) {
    const a = inCh(inputs, 0);
    const b = inCh(inputs, 1);
    const cv = inCh(inputs, 2);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const base = parameters.mix[0];
    const patched = this.conn.has('cv');
    for (let i = 0; i < out.length; i++) {
      const m = clamp(base + (patched && cv ? cv[i] * 0.5 : 0), 0, 1);
      out[i] = (a ? a[i] : 0) * (1 - m) + (b ? b[i] : 0) * m;
    }
    return true;
  }
}

/** Formant filter: three band-pass filters placed at a vowel's formant frequencies. */
const FORMANTS = [
  [800, 1150, 2900], // A
  [400, 1600, 2700], // E
  [350, 1700, 2700], // I
  [450, 800, 2830], // O
  [325, 700, 2530], // U
];
const FORMANT_BW = [80, 90, 120];
const FORMANT_GAIN = [1, 0.7, 0.45];
class VowelProcessor extends Base {
  static get parameterDescriptors() {
    return [par('vowel', 0, 0, 4), par('focus', 0.5, 0, 1), par('cvAmount', 1, 0, 2), par('level', 1, 0, 2)];
  }
  constructor() {
    super();
    this.z1 = [0, 0, 0];
    this.z2 = [0, 0, 0];
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const cv = inCh(inputs, 1);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const v = clamp(parameters.vowel[0], 0, 4);
    const lo = Math.floor(v);
    const hi = Math.min(4, lo + 1);
    const frac = v - lo;
    const shift = Math.pow(2, (this.conn.has('shift') && cv ? cv[0] : 0) * parameters.cvAmount[0]);
    const qScale = 0.5 + parameters.focus[0] * 3;
    const level = parameters.level[0] * 2.4;
    const co = [];
    for (let f = 0; f < 3; f++) {
      // Glide between vowels in the log-frequency domain, which is how pitch is heard.
      const freq = clamp(FORMANTS[lo][f] * Math.pow(FORMANTS[hi][f] / FORMANTS[lo][f], frac) * shift, 60, sampleRate * 0.45);
      const q = (freq / FORMANT_BW[f]) * qScale * 0.5;
      const w = (TAU * freq) / sampleRate;
      const alpha = Math.sin(w) / (2 * q);
      const a0 = 1 + alpha;
      co.push({ b0: alpha / a0, a1: (-2 * Math.cos(w)) / a0, a2: (1 - alpha) / a0 });
    }
    for (let i = 0; i < out.length; i++) {
      const s = x ? x[i] : 0;
      let sum = 0;
      for (let f = 0; f < 3; f++) {
        const c = co[f];
        // Transposed direct form II band-pass (b1 = 0, b2 = -b0).
        const y = c.b0 * s + this.z1[f];
        this.z1[f] = this.z2[f] - c.a1 * y;
        this.z2[f] = -c.b0 * s - c.a2 * y;
        sum += y * FORMANT_GAIN[f];
      }
      out[i] = sum * level;
    }
    return true;
  }
}

/** Chorus / flanger: two modulated delay taps mixed with the dry signal. */
class ChorusProcessor extends Base {
  static get parameterDescriptors() {
    return [par('rate', 0.8, 0.05, 10), par('depth', 3, 0, 10), par('delay', 12, 1, 30), par('feedback', 0, -0.9, 0.9), par('mix', 0.5, 0, 1)];
  }
  constructor() {
    super();
    this.size = Math.ceil(sampleRate * 0.08);
    this.buf = new Float32Array(this.size);
    this.w = 0;
    this.ph = 0;
  }
  tap(ms) {
    let r = this.w - (ms * sampleRate) / 1000;
    while (r < 0) r += this.size;
    const i0 = Math.floor(r);
    const f = r - i0;
    return this.buf[i0] * (1 - f) + this.buf[i0 + 1 >= this.size ? 0 : i0 + 1] * f;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const inc = parameters.rate[0] / sampleRate;
    const depth = parameters.depth[0];
    const delay = parameters.delay[0];
    const fb = parameters.feedback[0];
    const mix = parameters.mix[0];
    for (let i = 0; i < out.length; i++) {
      this.ph += inc;
      if (this.ph >= 1) this.ph -= 1;
      const t1 = Math.max(0.5, delay + depth * Math.sin(TAU * this.ph));
      const t2 = Math.max(0.5, delay + depth * Math.sin(TAU * (this.ph + 0.5)));
      const w1 = this.tap(t1);
      const w2 = this.tap(t2);
      const dry = x ? x[i] : 0;
      this.buf[this.w] = clamp(dry + fb * w1, -4, 4);
      if (++this.w >= this.size) this.w = 0;
      out[i] = dry * (1 - mix * 0.5) + (w1 + w2) * 0.5 * mix;
    }
    return true;
  }
}

/** Phaser: six all-pass stages swept by an LFO. */
class PhaserProcessor extends Base {
  static get parameterDescriptors() {
    return [par('rate', 0.4, 0.05, 8), par('depth', 0.7, 0, 1), par('center', 800, 100, 4000), par('mix', 0.5, 0, 1)];
  }
  constructor() {
    super();
    this.z = new Float32Array(6);
    this.ph = 0;
    this.fbk = 0;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const inc = parameters.rate[0] / sampleRate;
    const depth = parameters.depth[0];
    const center = parameters.center[0];
    const mix = parameters.mix[0];
    for (let i = 0; i < out.length; i++) {
      this.ph += inc;
      if (this.ph >= 1) this.ph -= 1;
      const f = clamp(center * Math.pow(2, Math.sin(TAU * this.ph) * depth * 2), 20, sampleRate * 0.4);
      const tn = Math.tan((Math.PI * f) / sampleRate);
      const a = (tn - 1) / (tn + 1);
      const dry = x ? x[i] : 0;
      let s = dry + this.fbk * 0.45;
      for (let st = 0; st < 6; st++) {
        const y = a * s + this.z[st];
        this.z[st] = s - a * y;
        s = y;
      }
      this.fbk = clamp(s, -4, 4);
      out[i] = dry * (1 - mix) + s * mix;
    }
    return true;
  }
}

/** Frequency shifter: a Hilbert-transform single-sideband modulator. Moves every partial by the same Hz. */
const HILBERT_HALF = 63;
const HILBERT = (() => {
  const n = HILBERT_HALF * 2 + 1;
  const h = new Float32Array(n);
  for (let j = 0; j < n; j++) {
    const m = j - HILBERT_HALF;
    if (m % 2 !== 0) {
      const win = 0.42 - 0.5 * Math.cos((TAU * j) / (n - 1)) + 0.08 * Math.cos((2 * TAU * j) / (n - 1));
      h[j] = (2 / (Math.PI * m)) * win;
    }
  }
  return h;
})();
class FreqShiftProcessor extends Base {
  static get parameterDescriptors() {
    return [par('shift', 40, -1000, 1000), par('cvAmount', 200, 0, 1000), par('mix', 1, 0, 1)];
  }
  constructor() {
    super();
    this.n = HILBERT.length;
    this.buf = new Float32Array(this.n);
    this.w = 0;
    this.ph = 0;
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const cv = inCh(inputs, 1);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const base = parameters.shift[0];
    const amt = this.conn.has('shift') ? parameters.cvAmount[0] : 0;
    const mix = parameters.mix[0];
    const n = this.n;
    for (let i = 0; i < out.length; i++) {
      this.buf[this.w] = x ? x[i] : 0;
      // The quadrature (90 degree shifted) copy. Tap j reads the sample j behind the write head, and the filter's
      // centre sits HILBERT_HALF back, so its non-zero taps (odd distance from the centre) are the even j.
      let im = 0;
      for (let j = 0; j < n; j += 2) {
        let idx = this.w - j;
        if (idx < 0) idx += n;
        im += HILBERT[j] * this.buf[idx];
      }
      // The in-phase copy is the same signal, delayed by the same HILBERT_HALF samples so the two line up.
      let ci = this.w - HILBERT_HALF;
      if (ci < 0) ci += n;
      const re = this.buf[ci];
      const f = base + amt * (cv ? cv[i] : 0);
      this.ph += f / sampleRate;
      this.ph -= Math.floor(this.ph);
      const wet = re * Math.cos(TAU * this.ph) - im * Math.sin(TAU * this.ph);
      if (++this.w >= n) this.w = 0;
      out[i] = re * (1 - mix) + wet * mix;
    }
    return true;
  }
}

/** Granular cloud: scatters short windowed grains read from the last couple of seconds of input. */
const MAX_GRAINS = 40;
class GrainsProcessor extends Base {
  static get parameterDescriptors() {
    return [
      par('size', 0.12, 0.01, 0.5),
      par('density', 12, 1, 80),
      par('pitch', 0, -24, 24),
      par('scatter', 0.3, 0, 1),
      par('spread', 0, 0, 1),
      par('freeze', 0, 0, 1),
      par('mix', 0.6, 0, 1),
    ];
  }
  constructor() {
    super();
    this.size = Math.floor(sampleRate * 2);
    this.buf = new Float32Array(this.size);
    this.w = 0;
    this.grains = [];
  }
  process(inputs, outputs, parameters) {
    const x = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const size = Math.floor(parameters.size[0] * sampleRate);
    const density = parameters.density[0];
    const semis = parameters.pitch[0];
    const scatter = parameters.scatter[0];
    const spread = parameters.spread[0];
    const frozen = parameters.freeze[0] >= 0.5;
    const mix = parameters.mix[0];
    const norm = 1 / Math.sqrt(Math.max(1, (density * size) / sampleRate));
    const p = density / sampleRate;
    for (let i = 0; i < out.length; i++) {
      const dry = x ? x[i] : 0;
      if (!frozen) {
        this.buf[this.w] = dry;
        if (++this.w >= this.size) this.w = 0;
      }
      if (this.grains.length < MAX_GRAINS && Math.random() < p) {
        const rate = Math.pow(2, (semis + (Math.random() * 2 - 1) * spread * 12) / 12);
        // Start far enough back that a grain reading faster than the write head cannot overtake it.
        const back = size * Math.max(1, rate) + Math.random() * scatter * sampleRate * 0.8 + 2;
        let start = this.w - back;
        while (start < 0) start += this.size;
        this.grains.push({ pos: start, age: 0, len: size, rate });
      }
      let sum = 0;
      for (let g = this.grains.length - 1; g >= 0; g--) {
        const gr = this.grains[g];
        const i0 = Math.floor(gr.pos) % this.size;
        const f = gr.pos - Math.floor(gr.pos);
        const s = this.buf[i0] * (1 - f) + this.buf[(i0 + 1) % this.size] * f;
        const win = 0.5 - 0.5 * Math.cos((TAU * gr.age) / gr.len);
        sum += s * win;
        gr.pos += gr.rate;
        if (gr.pos >= this.size) gr.pos -= this.size;
        if (++gr.age >= gr.len) this.grains.splice(g, 1);
      }
      out[i] = dry * (1 - mix) + sum * norm * mix;
    }
    return true;
  }
}

registerProcessor('lpg-processor', LpgProcessor);
registerProcessor('fold-processor', FoldProcessor);
registerProcessor('bitcrush-processor', BitcrushProcessor);
registerProcessor('ring-processor', RingProcessor);
registerProcessor('blend-processor', BlendProcessor);
registerProcessor('vowel-processor', VowelProcessor);
registerProcessor('chorus-processor', ChorusProcessor);
registerProcessor('phaser-processor', PhaserProcessor);
registerProcessor('freqshift-processor', FreqShiftProcessor);
registerProcessor('grains-processor', GrainsProcessor);
