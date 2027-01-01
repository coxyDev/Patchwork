/* Sound-source processors: FM Op, Pluck (Karplus-Strong), Kick and Swarm.
 * Pitch inputs are 1V/oct control signals where 0 is C4. */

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
const C4 = 261.6255653005986;
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Two-operator FM: an internal modulator (plus any audio patched into Mod) bends the carrier's phase. */
class FmOpProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'ratio', defaultValue: 2, minValue: 0.25, maxValue: 12, automationRate: k },
      { name: 'index', defaultValue: 2, minValue: 0, maxValue: 12, automationRate: k },
      { name: 'feedback', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: k },
      { name: 'octave', defaultValue: 0, minValue: -3, maxValue: 3, automationRate: k },
      { name: 'level', defaultValue: 0.5, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.pc = 0;
    this.pm = 0;
    this.prev = 0;
  }
  process(inputs, outputs, parameters) {
    const pitch = inCh(inputs, 0);
    const mod = inCh(inputs, 1);
    const idxCv = inCh(inputs, 2);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const ratio = parameters.ratio[0];
    const index = parameters.index[0];
    const fb = parameters.feedback[0] * 2.5;
    const oct = Math.round(parameters.octave[0]);
    const level = parameters.level[0];
    const cvIndex = this.conn.has('index');
    for (let i = 0; i < out.length; i++) {
      const f = C4 * Math.pow(2, (pitch ? pitch[i] : 0) + oct);
      const idx = index * (cvIndex && idxCv ? clamp(idxCv[i], 0, 2) : 1);
      this.pm += (f * ratio) / sampleRate;
      if (this.pm >= 1) this.pm -= 1;
      const m = Math.sin(TAU * this.pm + fb * this.prev);
      this.prev = m;
      this.pc += f / sampleRate;
      if (this.pc >= 1) this.pc -= 1;
      out[i] = Math.sin(TAU * this.pc + idx * (m + (mod ? mod[i] : 0))) * level;
    }
    return true;
  }
}

/** Karplus-Strong string: a noise burst circulating in a filtered delay loop. */
class StringProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'decay', defaultValue: 2, minValue: 0.05, maxValue: 12, automationRate: k },
      { name: 'damp', defaultValue: 0.4, minValue: 0, maxValue: 1, automationRate: k },
      { name: 'pick', defaultValue: 0.6, minValue: 0, maxValue: 1, automationRate: k },
      { name: 'octave', defaultValue: 0, minValue: -2, maxValue: 2, automationRate: k },
      { name: 'level', defaultValue: 0.6, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.size = Math.ceil(sampleRate / 16) + 4; // lowest pitch about 16 Hz
    this.buf = new Float32Array(this.size);
    this.w = 0;
    this.lp = 0;
    this.noiseLp = 0;
    this.burst = 0;
    this.hi = false;
  }
  process(inputs, outputs, parameters) {
    const pitch = inCh(inputs, 0);
    const trig = inCh(inputs, 1);
    const excite = inCh(inputs, 2);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const oct = Math.round(parameters.octave[0]);
    const damp = parameters.damp[0];
    const a = 1 - damp * 0.92; // loop low-pass coefficient: 1 = bright, lower = duller and shorter-lived
    const pickA = 0.08 + parameters.pick[0] * 0.92;
    const level = parameters.level[0];
    const decay = parameters.decay[0];
    for (let i = 0; i < out.length; i++) {
      const f = clamp(C4 * Math.pow(2, (pitch ? pitch[i] : 0) + oct), 20, sampleRate / 6);
      const period = sampleRate / f;
      // Round trip gain so the string falls 60 dB in `decay` seconds, whatever the pitch.
      const g = Math.exp((Math.log(0.001) * period) / (decay * sampleRate));
      const delay = clamp(period - (1 - a) / a - 1, 2, this.size - 2);
      const t = trig ? trig[i] > 0.5 : false;
      if (t && !this.hi) this.burst = Math.floor(period);
      this.hi = t;
      let r = this.w - delay;
      if (r < 0) r += this.size;
      const i0 = Math.floor(r);
      const fr = r - i0;
      const i1 = i0 + 1 >= this.size ? 0 : i0 + 1;
      const d = this.buf[i0] * (1 - fr) + this.buf[i1] * fr;
      this.lp += (d - this.lp) * a;
      let x = this.lp * g;
      if (this.burst > 0) {
        this.noiseLp += (Math.random() * 2 - 1 - this.noiseLp) * pickA;
        x += this.noiseLp * 0.6;
        this.burst--;
      }
      if (excite) x += excite[i] * 0.5;
      x = clamp(x, -2, 2);
      this.buf[this.w] = x;
      if (++this.w >= this.size) this.w = 0;
      out[i] = d * level;
    }
    return true;
  }
}

/** Kick drum: a sine whose pitch drops quickly after each trigger, with a click and optional drive. */
class KickProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'pitch', defaultValue: 50, minValue: 30, maxValue: 120, automationRate: k },
      { name: 'sweep', defaultValue: 3, minValue: 0, maxValue: 6, automationRate: k },
      { name: 'decay', defaultValue: 0.35, minValue: 0.05, maxValue: 1.5, automationRate: k },
      { name: 'click', defaultValue: 0.3, minValue: 0, maxValue: 1, automationRate: k },
      { name: 'drive', defaultValue: 0.3, minValue: 0, maxValue: 1, automationRate: k },
      { name: 'level', defaultValue: 0.8, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.phase = 0;
    this.amp = 0;
    this.penv = 0;
    this.clickEnv = 0;
    this.hi = false;
  }
  process(inputs, outputs, parameters) {
    const trig = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const base = parameters.pitch[0];
    const sweep = parameters.sweep[0];
    const ampK = Math.exp(-5 / (parameters.decay[0] * sampleRate)); // about -43 dB over `decay` seconds
    const pitchK = Math.exp(-1 / (0.035 * sampleRate));
    const clickK = Math.exp(-1 / (0.0015 * sampleRate));
    const click = parameters.click[0];
    const drive = 1 + parameters.drive[0] * 6;
    const level = parameters.level[0];
    for (let i = 0; i < out.length; i++) {
      const t = trig ? trig[i] > 0.5 : false;
      if (t && !this.hi) {
        this.amp = 1;
        this.penv = 1;
        this.clickEnv = 1;
        this.phase = 0.25; // start near a peak so the hit is punchy
      }
      this.hi = t;
      const f = base * Math.pow(2, sweep * this.penv);
      this.phase += f / sampleRate;
      if (this.phase >= 1) this.phase -= 1;
      let s = Math.sin(TAU * this.phase) * this.amp + (Math.random() * 2 - 1) * this.clickEnv * click * 0.6;
      s = Math.tanh(s * drive) / Math.tanh(drive);
      out[i] = s * level;
      this.amp *= ampK;
      this.penv *= pitchK;
      this.clickEnv *= clickK;
    }
    return true;
  }
}

/** Seven detuned oscillators (band-limited saw, square or triangle) in one voice. */
const SWARM_OFFSETS = [-1, -0.62, -0.25, 0, 0.25, 0.62, 1];
class SwarmProcessor extends Base {
  static get parameterDescriptors() {
    return [
      { name: 'wave', defaultValue: 0, minValue: 0, maxValue: 2, automationRate: k },
      { name: 'octave', defaultValue: 0, minValue: -3, maxValue: 3, automationRate: k },
      { name: 'spread', defaultValue: 25, minValue: 0, maxValue: 100, automationRate: k },
      { name: 'level', defaultValue: 0.35, minValue: 0, maxValue: 1, automationRate: k },
    ];
  }
  constructor() {
    super();
    this.ph = SWARM_OFFSETS.map(() => Math.random()); // random start phases so the voices do not all line up
    this.tri = SWARM_OFFSETS.map(() => 0);
  }
  // PolyBLEP: cancels the aliasing at a saw/square edge, where t is the phase and dt the phase step.
  blep(t, dt) {
    if (t < dt) {
      t /= dt;
      return t + t - t * t - 1;
    }
    if (t > 1 - dt) {
      t = (t - 1) / dt;
      return t * t + t + t + 1;
    }
    return 0;
  }
  process(inputs, outputs, parameters) {
    const pitch = inCh(inputs, 0);
    const out = outCh(outputs, 0);
    if (!out) return true;
    const wave = Math.round(parameters.wave[0]);
    const oct = Math.round(parameters.octave[0]);
    const spread = parameters.spread[0];
    const level = parameters.level[0];
    // Frequencies are worked out once per block: pitch CV at 375 Hz is plenty for this voice.
    const base = C4 * Math.pow(2, (pitch ? pitch[0] : 0) + oct);
    const dts = SWARM_OFFSETS.map((o) => clamp((base * Math.pow(2, (o * spread) / 1200)) / sampleRate, 1e-5, 0.45));
    for (let i = 0; i < out.length; i++) {
      let sum = 0;
      for (let v = 0; v < 7; v++) {
        const dt = dts[v];
        let t = this.ph[v] + dt;
        if (t >= 1) t -= 1;
        this.ph[v] = t;
        if (wave === 0) {
          sum += 2 * t - 1 - this.blep(t, dt);
        } else {
          let sq = (t < 0.5 ? 1 : -1) + this.blep(t, dt) - this.blep((t + 0.5) % 1, dt);
          if (wave === 1) sum += sq;
          else {
            // Triangle: integrate the band-limited square (leaky, so DC cannot build up).
            this.tri[v] = this.tri[v] * (1 - 30 / sampleRate) + sq * dt * 4;
            sum += this.tri[v] * 1.0;
          }
        }
      }
      out[i] = sum * level * 0.5;
    }
    return true;
  }
}

registerProcessor('fmop-processor', FmOpProcessor);
registerProcessor('string-processor', StringProcessor);
registerProcessor('kick-processor', KickProcessor);
registerProcessor('swarm-processor', SwarmProcessor);
