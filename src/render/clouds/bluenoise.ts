// Tileable blue-noise threshold map (void-and-cluster, Ulichney 1993), generated once at init.
// Used as the per-pixel raymarch / god-ray jitter; animated per frame with the golden ratio
// (fract(bn + frame * 0.618...)), which keeps the error spectrum blue in space and low-discrepancy in time.

/** Deterministic 32-bit PRNG (mulberry32). */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Ranks 0..size²-1 of a size×size toroidal void-and-cluster pattern (row-major).
 * `sigma` is the Gaussian energy filter radius in pixels (1.5 = classic value).
 */
export function blueNoiseRanks(size = 64, seed = 1, sigma = 1.5): Uint32Array {
  const n = size * size;
  const R = Math.min(Math.floor(size / 2) - 1, Math.ceil(sigma * 4));
  const kw = 2 * R + 1;
  const kernel = new Float64Array(kw * kw);
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) kernel[(y + R) * kw + x + R] = Math.exp(-(x * x + y * y) / (2 * sigma * sigma));

  const bits = new Uint8Array(n);
  const energy = new Float64Array(n);
  const splat = (i: number, sign: number) => {
    const px = i % size, py = (i / size) | 0;
    for (let y = -R; y <= R; y++) {
      const row = ((py + y + size) % size) * size;
      const krow = (y + R) * kw + R;
      for (let x = -R; x <= R; x++) energy[row + ((px + x + size) % size)] += sign * kernel[krow + x];
    }
  };
  // tightest cluster = highest energy among set pixels; largest void = lowest energy among empty pixels
  const tightest = () => {
    let best = -1, bv = -Infinity;
    for (let i = 0; i < n; i++) if (bits[i] && energy[i] > bv) { bv = energy[i]; best = i; }
    return best;
  };
  const largestVoid = () => {
    let best = -1, bv = Infinity;
    for (let i = 0; i < n; i++) if (!bits[i] && energy[i] < bv) { bv = energy[i]; best = i; }
    return best;
  };

  // 1. initial binary pattern: ~10 % random points, relaxed until the tightest cluster IS the largest void
  const rnd = mulberry32(seed);
  const ones = Math.max(1, Math.floor(n / 10));
  let placed = 0;
  while (placed < ones) {
    const i = Math.floor(rnd() * n);
    if (bits[i]) continue;
    bits[i] = 1; splat(i, 1); placed++;
  }
  for (let iter = 0; iter < n * 4; iter++) {
    const c = tightest();
    bits[c] = 0; splat(c, -1);
    const v = largestVoid();
    bits[v] = 1; splat(v, 1);
    if (v === c) break;
  }
  const proto = bits.slice();
  const protoEnergy = energy.slice();
  const ranks = new Uint32Array(n);

  // 2. phase 1: remove tightest clusters from the prototype -> ranks ones-1 .. 0
  for (let r = ones - 1; r >= 0; r--) {
    const c = tightest();
    bits[c] = 0; splat(c, -1);
    ranks[c] = r;
  }
  // 3. phase 2+3: from the prototype, fill largest voids -> ranks ones .. n-1
  bits.set(proto); energy.set(protoEnergy);
  for (let r = ones; r < n; r++) {
    const v = largestVoid();
    bits[v] = 1; splat(v, 1);
    ranks[v] = r;
  }
  return ranks;
}

/** R8 texture data (0..255) of the blue-noise map: value = floor((rank + 0.5) / n * 256). */
export function blueNoiseR8(size = 64, seed = 1): Uint8Array {
  const ranks = blueNoiseRanks(size, seed);
  const n = size * size;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.min(255, Math.floor(((ranks[i] + 0.5) / n) * 256));
  return out;
}
