/** Frequency of C4; a pitch CV of 0 maps here, and +1 is one octave up. */
export const C4_HZ = 261.6255653005986;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Smoothly move an AudioParam to a value (avoids zipper noise on knob moves). */
export function ramp(param: AudioParam, ctx: BaseAudioContext, value: number, timeConstant = 0.012) {
  param.setTargetAtTime(value, ctx.currentTime, timeConstant);
}

export function constantSource(ctx: BaseAudioContext, value: number): ConstantSourceNode {
  const node = ctx.createConstantSource();
  node.offset.value = value;
  node.start();
  return node;
}

export function whiteNoiseBuffer(ctx: BaseAudioContext, seconds = 3): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

/** Paul Kellet's economy pink-noise filter. */
export function pinkNoiseBuffer(ctx: BaseAudioContext, seconds = 3): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < data.length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
  }
  return buffer;
}

/** Stereo exponentially-decaying noise burst with a darkening tail. */
export function reverbImpulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const envelope = Math.pow(1 - t, 3.5);
      // Low-pass coefficient closes over time so highs die first.
      const coef = 0.85 - 0.7 * t;
      lp += (Math.random() * 2 - 1 - lp) * (1 - coef);
      data[i] = lp * envelope * 2.2;
    }
  }
  return buffer;
}

export function softClipCurve(): Float32Array<ArrayBuffer> {
  const n = 2048;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(2 * x);
  }
  return curve;
}

export function safeDisconnect(node: AudioNode, dest?: AudioNode | AudioParam) {
  try {
    if (dest) node.disconnect(dest as AudioNode);
    else node.disconnect();
  } catch {
    /* already disconnected */
  }
}
