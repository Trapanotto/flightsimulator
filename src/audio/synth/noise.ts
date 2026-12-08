// Procedural noise buffers (cached per context) and looping noise sources.
export type NoiseKind = 'white' | 'pink' | 'brown' | 'crackle';
const cache = new WeakMap<BaseAudioContext, Map<NoiseKind, AudioBuffer>>();

function fill(kind: NoiseKind, n: number): Float32Array {
  const d = new Float32Array(n);
  if (kind === 'white') { for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; }
  else if (kind === 'pink') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
    }
  } else if (kind === 'brown') {
    let l = 0;
    for (let i = 0; i < n; i++) { l = (l + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; }
  } else {
    // crackle: sparse decaying clicks of random polarity
    let env = 0;
    for (let i = 0; i < n; i++) {
      if (Math.random() < 0.0016) env = 0.4 + Math.random() * 0.6;
      env *= 0.985;
      d[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return d;
}

/** Seamless looping buffer (tail crossfaded into the head). */
export function noiseBuffer(ctx: BaseAudioContext, kind: NoiseKind, seconds = 4): AudioBuffer {
  let m = cache.get(ctx);
  if (!m) { m = new Map(); cache.set(ctx, m); }
  const hit = m.get(kind);
  if (hit) return hit;
  const sr = ctx.sampleRate, len = Math.floor(seconds * sr), x = Math.floor(sr * 0.05);
  const src = fill(kind, len + x);
  const buf = ctx.createBuffer(1, len, sr);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = src[i];
  for (let i = 0; i < x; i++) { const t = i / x; d[i] = src[i] * t + src[len + i] * (1 - t); }
  // normalise peaks of brown/pink
  let pk = 0; for (let i = 0; i < len; i++) pk = Math.max(pk, Math.abs(d[i]));
  if (pk > 0 && kind !== 'crackle') { const g = 0.9 / pk; for (let i = 0; i < len; i++) d[i] *= g; }
  m.set(kind, buf);
  return buf;
}

/** Started, looping noise source at a random phase. */
export function loopNoise(ctx: BaseAudioContext, kind: NoiseKind, rate = 1): AudioBufferSourceNode {
  const s = ctx.createBufferSource();
  s.buffer = noiseBuffer(ctx, kind);
  s.loop = true; s.playbackRate.value = rate;
  s.start(0, Math.random() * s.buffer.duration);
  return s;
}
