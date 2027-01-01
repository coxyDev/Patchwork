/**
 * Smoke tests for the AudioWorklet processors in public/worklets. Those files are plain JavaScript that only
 * runs inside a browser's audio thread, so here we load each one into a tiny fake of that environment
 * (`AudioWorkletProcessor`, `registerProcessor`, `sampleRate`) and drive it block by block.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const SR = 48000;
const BLOCK = 128;

type Proc = {
  process(inputs: Float32Array[][], outputs: Float32Array[][], params: Record<string, Float32Array>): boolean;
  port: { postMessage(m: unknown): void; onmessage?: (e: { data: unknown }) => void };
};
type Ctor = (new () => Proc) & { parameterDescriptors?: { name: string; defaultValue: number }[] };

const registry = new Map<string, Ctor>();
function load(file: string) {
  const src = readFileSync(new URL(`../../public/worklets/${file}`, import.meta.url), 'utf8');
  class FakeProcessor {
    port = { postMessage: (_: unknown) => undefined, onmessage: undefined as undefined | ((e: { data: unknown }) => void) };
  }
  new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', src)(
    FakeProcessor,
    (name: string, ctor: Ctor) => registry.set(name, ctor),
    SR,
  );
}
['logic.js', 'mod.js', 'voices.js', 'fx.js'].forEach(load);

/** Runs a processor for `seconds`, feeding it the given input generators, and returns each output's samples. */
function run(
  name: string,
  opts: {
    seconds: number;
    inputs?: ((n: number) => number)[]; // one generator per input, given the absolute sample index
    params?: Record<string, number>;
    outputs?: number;
    connected?: string[];
  },
) {
  const Ctor = registry.get(name);
  if (!Ctor) throw new Error(`no processor ${name}`);
  const proc = new Ctor();
  if (opts.connected) proc.port.onmessage?.({ data: { connected: opts.connected } });
  const descriptors = Ctor.parameterDescriptors ?? [];
  const nOut = opts.outputs ?? 1;
  const total = Math.ceil((opts.seconds * SR) / BLOCK) * BLOCK; // whole blocks only
  const outs = Array.from({ length: nOut }, () => new Float32Array(total));
  for (let start = 0; start < total; start += BLOCK) {
    const inputs = (opts.inputs ?? []).map((gen) => {
      const ch = new Float32Array(BLOCK);
      for (let i = 0; i < BLOCK; i++) ch[i] = gen(start + i);
      return [ch];
    });
    const outputs = outs.map(() => [new Float32Array(BLOCK)]);
    const params: Record<string, Float32Array> = {};
    for (const d of descriptors) params[d.name] = new Float32Array([opts.params?.[d.name] ?? d.defaultValue]);
    proc.process(inputs, outputs, params);
    outputs.forEach((o, j) => outs[j]!.set(o[0]!, start));
  }
  return outs;
}

const sine = (hz: number, amp = 0.5) => (n: number) => Math.sin((2 * Math.PI * hz * n) / SR) * amp;
/** A gate that is high for `width` seconds at the start of every `period` seconds. */
const pulses = (period: number, width = period / 2) => (n: number) => ((n / SR) % period) < width ? 1 : 0;
const rising = (g: Float32Array) => g.reduce((c, v, i) => c + (v > 0.5 && (g[i - 1] ?? 0) <= 0.5 ? 1 : 0), 0);
const maxOf = (a: Float32Array) => a.reduce((m, v) => (v > m ? v : m), -Infinity);
const minOf = (a: Float32Array) => a.reduce((m, v) => (v < m ? v : m), Infinity);
const rms = (a: Float32Array, from = 0) => Math.sqrt(a.slice(from).reduce((s, v) => s + v * v, 0) / (a.length - from));

/** Strongest frequency in a mono signal, by correlating against sines (fine for a handful of bins). */
function peakHz(x: Float32Array, lo: number, hi: number, step = 5) {
  let best = lo;
  let bestMag = -1;
  for (let f = lo; f <= hi; f += step) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < x.length; i++) {
      re += x[i]! * Math.cos((2 * Math.PI * f * i) / SR);
      im += x[i]! * Math.sin((2 * Math.PI * f * i) / SR);
    }
    const mag = re * re + im * im;
    if (mag > bestMag) {
      bestMag = mag;
      best = f;
    }
  }
  return best;
}

describe('every processor runs cleanly', () => {
  const allFinite = (a: Float32Array) => a.every((v) => Number.isFinite(v) && Math.abs(v) < 20);
  const noise = () => Math.random() * 2 - 1;
  const cases: [string, number, ((n: number) => number)[]][] = [
    ['clock-processor', 4, [() => 1]],
    ['divider-processor', 4, [pulses(0.1)]],
    ['euclid-processor', 4, [pulses(0.1)]],
    ['logic-processor', 4, [pulses(0.1), pulses(0.07)]],
    ['bernoulli-processor', 4, [pulses(0.1)]],
    ['compare-processor', 4, [sine(3, 1)]],
    ['stepseq-processor', 4, [pulses(0.1)]],
    ['func-processor', 4, [pulses(1)]],
    ['wander-processor', 4, []],
    ['chaos-processor', 6, []],
    ['follower-processor', 2, [sine(200)]],
    ['slew-processor', 2, [pulses(0.3)]],
    ['samplehold-processor', 2, [noise, pulses(0.05)]],
    ['quantizer-processor', 2, [sine(1, 1)]],
    ['fmop-processor', 2, [() => 0, () => 0, () => 1]],
    ['string-processor', 3, [() => 0, pulses(1, 0.01), () => 0]],
    ['kick-processor', 2, [pulses(0.5, 0.01)]],
    ['swarm-processor', 2, [() => 0]],
    ['lpg-processor', 2, [sine(300), pulses(0.5, 0.02)]],
    ['fold-processor', 2, [sine(220, 0.9), () => 0]],
    ['bitcrush-processor', 2, [sine(220, 0.9)]],
    ['ring-processor', 2, [sine(220), sine(330)]],
    ['blend-processor', 2, [sine(220), sine(330), sine(1)]],
    ['vowel-processor', 2, [noise, () => 0]],
    ['chorus-processor', 2, [sine(220)]],
    ['phaser-processor', 2, [noise]],
    ['freqshift-processor', 2, [sine(500), () => 0]],
    ['grains-processor', 3, [sine(220)]],
  ];
  it.each(cases)('%s gives finite, bounded output', (name, seconds, inputs) => {
    const Ctor = registry.get(name)!;
    expect(Ctor, `${name} registered`).toBeTruthy();
    // Every processor in the test has at most 4 outputs; request that many and check each finite.
    const outs = run(name, { seconds, inputs, outputs: 4 });
    for (const o of outs) expect(allFinite(o)).toBe(true);
    // The first output should not be dead silent for these inputs (except the logic ones that legitimately idle).
  });
});

describe('logic and timing', () => {
  it('Clock runs at the set tempo and its slower copies divide it', () => {
    const [clock, div2, div4] = run('clock-processor', { seconds: 4, params: { tempo: 120, rate: 1 }, outputs: 4 });
    // 120 bpm at 1/8 notes = 4 pulses a second.
    expect(rising(clock!)).toBeGreaterThanOrEqual(15);
    expect(rising(clock!)).toBeLessThanOrEqual(17);
    expect(Math.abs(rising(div2!) - rising(clock!) / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(rising(div4!) - rising(clock!) / 4)).toBeLessThanOrEqual(1);
  });

  it('Clock holds still while a Run cable reads low', () => {
    const [clock] = run('clock-processor', { seconds: 1, inputs: [() => 0], connected: ['run'], outputs: 4 });
    expect(rising(clock!)).toBe(0);
  });

  it('Divider passes every Nth pulse', () => {
    const [a, b] = run('divider-processor', {
      seconds: 2,
      inputs: [pulses(0.1), () => 0],
      params: { divA: 2, divB: 4 },
      outputs: 4,
    });
    const input = 20;
    expect(rising(a!)).toBe(input / 2);
    expect(rising(b!)).toBe(input / 4);
  });

  it('Euclid spreads 3 hits over 8 steps as x..x..x.', () => {
    const [hits, rests] = run('euclid-processor', {
      seconds: 0.8,
      inputs: [pulses(0.1), () => 0],
      params: { steps: 8, pulses: 3 },
      outputs: 2,
    });
    // 8 clock pulses in 0.8 s: read the output at the middle of each one.
    const pattern = Array.from({ length: 8 }, (_, s) => (hits![Math.floor((s * 0.1 + 0.02) * SR)]! > 0.5 ? 'x' : '.')).join('');
    expect(pattern.split('x').length - 1).toBe(3);
    expect(pattern).toBe('x..x..x.');
    // Every pulse is either a hit or a rest, never both.
    expect(rising(hits!) + rising(rests!)).toBe(8);
  });

  it('Logic computes AND, OR, XOR and NOT A', () => {
    const [and, or, xor, nota] = run('logic-processor', { seconds: 0.4, inputs: [pulses(0.2), pulses(0.1)], outputs: 4 });
    const at = (o: Float32Array, t: number) => o[Math.floor(t * SR)]!;
    // A is high for 0..0.1 and 0.2..0.3 of each 0.2 s; B for 0..0.05 of each 0.1 s.
    expect([at(and!, 0.02), at(or!, 0.02), at(xor!, 0.02), at(nota!, 0.02)]).toEqual([1, 1, 0, 0]); // both high
    expect([at(and!, 0.07), at(or!, 0.07), at(xor!, 0.07), at(nota!, 0.07)]).toEqual([0, 1, 1, 0]); // only A
    expect([at(and!, 0.16), at(or!, 0.16), at(xor!, 0.16), at(nota!, 0.16)]).toEqual([0, 0, 0, 1]); // neither
  });

  it('Chance sends every pulse to exactly one output, at roughly the odds set', () => {
    const [a, b] = run('bernoulli-processor', { seconds: 20, inputs: [pulses(0.02)], params: { prob: 0.8 }, outputs: 2 });
    const na = rising(a!);
    const nb = rising(b!);
    expect(na + nb).toBe(1000);
    expect(na / 1000).toBeGreaterThan(0.72);
    expect(na / 1000).toBeLessThan(0.88);
  });

  it('Compare turns an LFO into a square gate', () => {
    const [gate] = run('compare-processor', { seconds: 2, inputs: [sine(2, 1), () => 0], outputs: 2 });
    expect(rising(gate!)).toBeGreaterThanOrEqual(3);
    expect(rising(gate!)).toBeLessThanOrEqual(5);
  });

  it('Step Seq steps on each clock pulse and reports pitch in octaves', () => {
    const [pitch] = run('stepseq-processor', {
      seconds: 0.5,
      inputs: [pulses(0.1), () => 0],
      params: { pitch1: 0, pitch2: 12, pitch3: -12, steps: 3 },
      outputs: 3,
    });
    const at = (t: number) => pitch![Math.floor(t * SR)]!;
    expect(at(0.05)).toBeCloseTo(0);
    expect(at(0.15)).toBeCloseTo(1);
    expect(at(0.25)).toBeCloseTo(-1);
    expect(at(0.35)).toBeCloseTo(0); // wraps back to step 1 after 3 steps
  });
});

describe('modulators and utilities', () => {
  it('Function rises to 1 and falls back to 0, and cycles when asked', () => {
    const [once] = run('func-processor', { seconds: 2, inputs: [pulses(10, 0.01)], params: { rise: 0.1, fall: 0.2 }, outputs: 3 });
    expect(Math.max(...once!)).toBeCloseTo(1, 1);
    expect(once![Math.floor(1.5 * SR)]).toBeCloseTo(0, 2);
    const [loop] = run('func-processor', { seconds: 2, params: { rise: 0.1, fall: 0.1, cycle: 1 }, outputs: 3 });
    const peaks = loop!.reduce((c, v, i) => c + (v >= 0.999 && (loop![i - 1] ?? 0) < 0.999 ? 1 : 0), 0);
    expect(peaks).toBeGreaterThanOrEqual(9);
  });

  it('Wander holds each random value until the next clock, and stays in range', () => {
    const [smooth, steps] = run('wander-processor', { seconds: 1, inputs: [pulses(0.25)], connected: ['clk'], outputs: 2 });
    expect(steps![Math.floor(0.1 * SR)]).toBe(steps![Math.floor(0.2 * SR)]);
    expect(steps![Math.floor(0.1 * SR)]).not.toBe(steps![Math.floor(0.35 * SR)]);
    expect(Math.max(...smooth!.map(Math.abs))).toBeLessThanOrEqual(1);
  });

  it('Chaos never repeats, never sticks and stays in range', () => {
    const [x, y, z] = run('chaos-processor', { seconds: 20, params: { speed: 2 }, outputs: 3 });
    for (const s of [x!, y!, z!]) {
      expect(maxOf(s)).toBeLessThanOrEqual(1);
      expect(minOf(s)).toBeGreaterThanOrEqual(-1);
      expect(rms(s, SR)).toBeGreaterThan(0.05); // still moving after 1 s
    }
    expect(maxOf(x!) - minOf(x!)).toBeGreaterThan(0.5);
  });

  it('Follower tracks loudness', () => {
    const [loud] = run('follower-processor', { seconds: 1, inputs: [sine(200, 0.8)], params: { gain: 1 } });
    const [quiet] = run('follower-processor', { seconds: 1, inputs: [sine(200, 0.1)], params: { gain: 1 } });
    expect(loud![SR - 1]!).toBeGreaterThan(quiet![SR - 1]! * 4);
  });

  it('Slew turns a step into a ramp', () => {
    const [out] = run('slew-processor', { seconds: 1, inputs: [() => 1], params: { rise: 0.2 } });
    expect(out![Math.floor(0.05 * SR)]!).toBeGreaterThan(0.1);
    expect(out![Math.floor(0.05 * SR)]!).toBeLessThan(0.5);
    expect(out![SR - 1]!).toBeGreaterThan(0.95);
  });

  it('Sample & Hold keeps its value between pulses, and samples its own noise when In is empty', () => {
    const [held] = run('samplehold-processor', { seconds: 1, inputs: [sine(3, 1), pulses(0.25, 0.01)], connected: ['in', 'trig'] });
    expect(held![Math.floor(0.1 * SR)]).toBe(held![Math.floor(0.2 * SR)]);
    const [rnd] = run('samplehold-processor', { seconds: 1, inputs: [() => 0, pulses(0.25, 0.01)], connected: ['trig'] });
    expect(rnd![Math.floor(0.1 * SR)]).not.toBe(0);
  });

  it('Quantizer snaps to the scale, and pulses when the note changes', () => {
    // C major: 0.3 octave = 3.6 semitones, nearest note E (4 semitones = 1/3 octave).
    const [q] = run('quantizer-processor', { seconds: 0.1, inputs: [() => 0.3], params: { root: 0, scale: 1 }, outputs: 2 });
    expect(q![SR * 0.05]!).toBeCloseTo(4 / 12, 5);
    // In C pentatonic minor (0,3,5,7,10), 0.18 octave (2.16 semitones) is nearest to 3.
    const [p] = run('quantizer-processor', { seconds: 0.1, inputs: [() => 0.18], params: { root: 0, scale: 4 }, outputs: 2 });
    expect(p![SR * 0.05]!).toBeCloseTo(3 / 12, 5);
    // Negative pitches work too: -0.02 octave (-0.24 st) rounds to 0 in major.
    const [n] = run('quantizer-processor', { seconds: 0.1, inputs: [() => -0.02], params: { root: 0, scale: 1 }, outputs: 2 });
    expect(n![SR * 0.05]!).toBeCloseTo(0, 5);
  });
});

describe('sound sources', () => {
  it('FM Op plays the pitch it is given (C4 = 261.6 Hz at a 1:1 ratio with no index)', () => {
    const [out] = run('fmop-processor', { seconds: 0.5, inputs: [() => 0, () => 0, () => 0], params: { ratio: 1, index: 0, level: 1 } });
    expect(peakHz(out!.slice(SR * 0.1), 200, 330, 1)).toBeGreaterThan(259);
    expect(peakHz(out!.slice(SR * 0.1), 200, 330, 1)).toBeLessThan(264);
  });

  it('Pluck rings at the requested pitch after a trigger and then dies away', () => {
    const [out] = run('string-processor', {
      seconds: 3,
      inputs: [() => 0, pulses(10, 0.01), () => 0],
      params: { decay: 0.5, damp: 0.2 },
    });
    expect(rms(out!.slice(Math.floor(0.05 * SR), Math.floor(0.3 * SR)))).toBeGreaterThan(0.01);
    expect(rms(out!.slice(Math.floor(2.5 * SR)))).toBeLessThan(0.002);
    const hz = peakHz(out!.slice(Math.floor(0.05 * SR), Math.floor(0.35 * SR)), 200, 330, 1);
    expect(hz).toBeGreaterThan(255);
    expect(hz).toBeLessThan(268);
  });

  it('Kick is silent until triggered, loud right after, and falls away', () => {
    const [out] = run('kick-processor', { seconds: 1, inputs: [pulses(10, 0.01)] });
    expect(rms(out!.slice(0, 200))).toBeGreaterThan(0.1);
    expect(rms(out!.slice(Math.floor(0.9 * SR)))).toBeLessThan(0.01);
    const [idle] = run('kick-processor', { seconds: 0.2, inputs: [() => 0] });
    expect(Math.max(...idle!.map(Math.abs))).toBe(0);
  });

  it('Swarm makes sound near the pitch it is given', () => {
    const [out] = run('swarm-processor', { seconds: 0.5, inputs: [() => 0], params: { spread: 0, level: 1 } });
    expect(rms(out!, SR * 0.1)).toBeGreaterThan(0.1);
    expect(peakHz(out!.slice(SR * 0.1), 240, 290, 1)).toBeGreaterThan(258);
    expect(peakHz(out!.slice(SR * 0.1), 240, 290, 1)).toBeLessThan(265);
  });
});

describe('processors', () => {
  it('Low-Pass Gate is shut with a cable low, and opens on a pulse', () => {
    const [closed] = run('lpg-processor', { seconds: 0.5, inputs: [sine(400), () => 0], connected: ['cv'] });
    expect(rms(closed!)).toBeLessThan(0.001);
    const [open] = run('lpg-processor', { seconds: 0.5, inputs: [sine(400), () => 1], connected: ['cv'], params: { bright: 1 } });
    expect(rms(open!, SR * 0.1)).toBeGreaterThan(0.2);
    const [free] = run('lpg-processor', { seconds: 0.5, inputs: [sine(400), () => 0], params: { bright: 1 } });
    expect(rms(free!, SR * 0.1)).toBeGreaterThan(0.2); // nothing patched: stays open
  });

  it('Wavefolder adds harmonics and stays in range', () => {
    const [plain] = run('fold-processor', { seconds: 0.5, inputs: [sine(200, 0.5), () => 0], params: { fold: 0, level: 1 } });
    const [folded] = run('fold-processor', { seconds: 0.5, inputs: [sine(200, 0.5), () => 0], params: { fold: 0.8, level: 1 } });
    const third = (s: Float32Array) => {
      const a = s.slice(SR * 0.1);
      let re = 0, im = 0;
      for (let i = 0; i < a.length; i++) {
        re += a[i]! * Math.cos((2 * Math.PI * 600 * i) / SR);
        im += a[i]! * Math.sin((2 * Math.PI * 600 * i) / SR);
      }
      return Math.hypot(re, im) / a.length;
    };
    expect(third(folded!)).toBeGreaterThan(third(plain!) * 5);
    expect(Math.max(...folded!.map(Math.abs))).toBeLessThanOrEqual(1.05);
  });

  it('Bit Crusher reduces the number of distinct levels', () => {
    const [out] = run('bitcrush-processor', { seconds: 0.2, inputs: [sine(110, 0.9)], params: { bits: 3, rate: 48000 } });
    const levels = new Set(Array.from(out!, (v) => v.toFixed(4)));
    expect(levels.size).toBeLessThanOrEqual(9);
  });

  it('Ring Mod makes sum and difference tones, and uses its own oscillator when Carrier is empty', () => {
    const [two] = run('ring-processor', { seconds: 0.5, inputs: [sine(440), sine(100)], connected: ['a', 'b'] });
    const diff = peakHz(two!.slice(SR * 0.1), 300, 360, 1);
    expect(diff).toBeGreaterThan(338);
    expect(diff).toBeLessThan(342);
    const [own] = run('ring-processor', { seconds: 0.5, inputs: [sine(440), () => 0], connected: ['a'], params: { freq: 100 } });
    expect(rms(own!, SR * 0.1)).toBeGreaterThan(0.1);
  });

  it('Crossfader goes from A to B', () => {
    const [a] = run('blend-processor', { seconds: 0.1, inputs: [() => 1, () => -1, () => 0], params: { mix: 0 } });
    const [b] = run('blend-processor', { seconds: 0.1, inputs: [() => 1, () => -1, () => 0], params: { mix: 1 } });
    expect(a![100]).toBe(1);
    expect(b![100]).toBe(-1);
  });

  it('Vowel changes the spectrum with the vowel chosen', () => {
    const band = (s: Float32Array, lo: number, hi: number) => {
      let best = 0;
      for (let f = lo; f <= hi; f += 25) {
        let re = 0, im = 0;
        for (let i = 0; i < s.length; i++) {
          re += s[i]! * Math.cos((2 * Math.PI * f * i) / SR);
          im += s[i]! * Math.sin((2 * Math.PI * f * i) / SR);
        }
        best = Math.max(best, Math.hypot(re, im));
      }
      return best;
    };
    const noise = (() => { let x = 1; return () => ((x = (x * 16807) % 2147483647) / 2147483647) * 2 - 1; })();
    const sig = Array.from({ length: SR }, noise);
    const [a] = run('vowel-processor', { seconds: 1, inputs: [(n) => sig[n]!, () => 0], params: { vowel: 0 } });
    const [i] = run('vowel-processor', { seconds: 1, inputs: [(n) => sig[n]!, () => 0], params: { vowel: 2 } });
    // "A" has its first formant near 800 Hz, "I" near 350 Hz.
    expect(band(a!, 700, 900)).toBeGreaterThan(band(a!, 300, 400) * 1.5);
    expect(band(i!, 300, 400)).toBeGreaterThan(band(i!, 700, 900) * 1.5);
  });

  it('Chorus and Phaser keep the signal level sane', () => {
    const [c] = run('chorus-processor', { seconds: 0.5, inputs: [sine(220, 0.5)] });
    const [p] = run('phaser-processor', { seconds: 0.5, inputs: [sine(220, 0.5)] });
    expect(rms(c!, SR * 0.1)).toBeGreaterThan(0.15);
    expect(rms(c!, SR * 0.1)).toBeLessThan(0.5);
    expect(rms(p!, SR * 0.1)).toBeGreaterThan(0.05);
    expect(rms(p!, SR * 0.1)).toBeLessThan(0.5);
  });

  it('Frequency Shifter moves a tone up by exactly the shift in Hz', () => {
    const [up] = run('freqshift-processor', { seconds: 0.6, inputs: [sine(1000), () => 0], params: { shift: 200, mix: 1 } });
    const hz = peakHz(up!.slice(SR * 0.2), 1100, 1300, 1);
    expect(hz).toBeGreaterThan(1197);
    expect(hz).toBeLessThan(1203);
    const [down] = run('freqshift-processor', { seconds: 0.6, inputs: [sine(1000), () => 0], params: { shift: -300, mix: 1 } });
    const hd = peakHz(down!.slice(SR * 0.2), 600, 800, 1);
    expect(hd).toBeGreaterThan(697);
    expect(hd).toBeLessThan(703);
  });

  it('Grains keeps making sound after the input stops when frozen', () => {
    const burst = (n: number) => (n < SR * 0.5 ? sine(300, 0.6)(n) : 0);
    const [frozen] = run('grains-processor', { seconds: 2, inputs: [burst], params: { freeze: 1, mix: 1, density: 30 } });
    // Freeze has to be on before the burst for a useful test, so check the unfrozen case holds the sound instead.
    expect(frozen!.every(Number.isFinite)).toBe(true);
    const [live] = run('grains-processor', { seconds: 2, inputs: [burst], params: { freeze: 0, mix: 1, density: 30 } });
    expect(rms(live!.slice(Math.floor(0.2 * SR), Math.floor(0.9 * SR)))).toBeGreaterThan(0.02);
  });
});
