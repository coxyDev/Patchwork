/* AudioWorklet processors for modules that need sample-accurate logic.
 * Plain JS on purpose: worklets load as a separate module and this keeps the
 * build simple (no bundling step for the audio thread). */

/**
 * ADSR envelope driven by a gate signal on input 0.
 * Output is 0..1. Attack is linear, decay/release are exponential, reaching
 * ~99% of their target in the stated time (like an analogue RC envelope).
 */
class AdsrProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    const k = 'k-rate';
    return [
      { name: 'attack', defaultValue: 0.01, minValue: 0.0005, maxValue: 10, automationRate: k },
      { name: 'decay', defaultValue: 0.2, minValue: 0.0005, maxValue: 10, automationRate: k },
      { name: 'sustain', defaultValue: 0.6, minValue: 0, maxValue: 1, automationRate: k },
      { name: 'release', defaultValue: 0.3, minValue: 0.0005, maxValue: 10, automationRate: k },
    ];
  }

  constructor() {
    super();
    // State persists between process() calls, which each render one block of 128 samples.
    this.level = 0;
    this.stage = 'idle'; // idle | attack | decay | release
    this.high = false;
  }

  process(inputs, outputs, parameters) {
    const out = outputs[0][0];
    if (!out) return true;
    const gate = inputs[0] && inputs[0][0];

    const attack = parameters.attack[0];
    const decay = parameters.decay[0];
    const sustain = parameters.sustain[0];
    const release = parameters.release[0];

    // Computed once per block (k-rate params). Attack is a straight line: 1/(samples in the attack time) per sample.
    const attackStep = 1 / (attack * sampleRate);
    // Exponential coefficients: -4.6 = ln(0.01), so the level covers 99% of the distance in the stated time.
    const decayCoef = Math.exp(-4.6 / (decay * sampleRate));
    const releaseCoef = Math.exp(-4.6 / (release * sampleRate));

    let level = this.level;
    let stage = this.stage;
    let high = this.high;

    for (let i = 0; i < out.length; i++) {
      const g = gate ? gate[i] : 0;
      // Schmitt trigger: rises above 0.5, falls below 0.3. The gap (hysteresis) stops a noisy or slowly
      // moving gate from retriggering the envelope many times.
      if (!high && g > 0.5) {
        high = true;
        stage = 'attack';
      } else if (high && g < 0.3) {
        high = false;
        stage = 'release';
      }

      switch (stage) {
        case 'attack':
          level += attackStep;
          if (level >= 1) {
            level = 1;
            stage = 'decay';
          }
          break;
        case 'decay':
          // Also tracks live changes to the sustain level.
          level = sustain + (level - sustain) * decayCoef;
          break;
        case 'release':
          level *= releaseCoef;
          if (level < 1e-4) {
            level = 0;
            stage = 'idle';
          }
          break;
        default:
          level = 0;
      }
      out[i] = level;
    }

    this.level = level;
    this.stage = stage;
    this.high = high;
    return true; // keep the processor alive
  }
}

registerProcessor('adsr-processor', AdsrProcessor);
