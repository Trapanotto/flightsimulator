// Procedural, seamlessly tiling detail textures generated at init (no texture files).
// Each texture: R,G = height gradient d/du, d/dv (encoded 0.5 + 0.5*g), B = height 0..1 (mean ~0.5), A = extra mask.
//   rock:   bedding planes + two joint sets + ridged multifractal (A = crack mask, 1 = no crack)
//   ground: soft fBm with tufts/clumps (A = independent fine albedo noise)
import { createTexture2D, type GL } from '../../core/gl';

const SIZE = 256;

function hash(i: number, j: number, seed: number) {
  let h = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Periodic value noise; (u, v) in texture space 0..1, `p` lattice cells per period. */
function vnoise(u: number, v: number, p: number, seed: number) {
  const x = u * p, y = v * p;
  const i = Math.floor(x), j = Math.floor(y);
  const fx = fade(x - i), fy = fade(y - j);
  const m = (a: number) => ((a % p) + p) % p;
  const i0 = m(i), i1 = m(i + 1), j0 = m(j), j1 = m(j + 1);
  const a = hash(i0, j0, seed), b = hash(i1, j0, seed), c = hash(i0, j1, seed), d = hash(i1, j1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Periodic cellular noise: returns [F1, F2] distances in cell units. */
function worley(u: number, v: number, p: number, seed: number): [number, number] {
  const x = u * p, y = v * p;
  const i = Math.floor(x), j = Math.floor(y);
  let f1 = 9, f2 = 9;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const ci = i + di, cj = j + dj;
    const mi = ((ci % p) + p) % p, mj = ((cj % p) + p) % p;
    const px = ci + hash(mi, mj, seed), py = cj + hash(mi, mj, seed + 17);
    const d = Math.hypot(px - x, py - y);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return [f1, f2];
}

function finish(h: Float32Array, extra: Float32Array): Uint8Array {
  // normalise height to 0..1 with mean 0.5
  let mean = 0;
  for (let i = 0; i < h.length; i++) mean += h[i];
  mean /= h.length;
  let dev = 0;
  for (let i = 0; i < h.length; i++) dev = Math.max(dev, Math.abs(h[i] - mean));
  for (let i = 0; i < h.length; i++) h[i] = 0.5 + (0.5 * (h[i] - mean)) / (dev || 1);
  const gx = new Float32Array(h.length), gy = new Float32Array(h.length);
  let gmax = 1e-6;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const xp = (x + 1) % SIZE, xm = (x + SIZE - 1) % SIZE, yp = (y + 1) % SIZE, ym = (y + SIZE - 1) % SIZE;
    const i = y * SIZE + x;
    gx[i] = (h[y * SIZE + xp] - h[y * SIZE + xm]) * 0.5;
    gy[i] = (h[yp * SIZE + x] - h[ym * SIZE + x]) * 0.5;
    gmax = Math.max(gmax, Math.abs(gx[i]), Math.abs(gy[i]));
  }
  // robust scale: 99th percentile-ish via 0.6 * max
  const s = 1 / (gmax * 0.6);
  const out = new Uint8Array(SIZE * SIZE * 4);
  const enc = (g: number) => Math.round(Math.min(1, Math.max(0, 0.5 + 0.5 * g)) * 255);
  for (let i = 0; i < h.length; i++) {
    out[i * 4] = enc(gx[i] * s);
    out[i * 4 + 1] = enc(gy[i] * s);
    out[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, h[i])) * 255);
    out[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, extra[i])) * 255);
  }
  return out;
}

/**
 * Layered rock (no cellular/Voronoi pattern): bedding planes (benches of varying thickness, slightly tilted and
 * wavy; texture v = world height on the wall projections), two joint sets (straight, but broken up and
 * discontinuous), and ridged multifractal roughness on top. Everything is periodic over the tile (integer
 * frequencies), A = crack mask (1 = intact, low in joints and bedding gaps).
 */
export function generateRockData(): Uint8Array {
  const h = new Float32Array(SIZE * SIZE), crack = new Float32Array(SIZE * SIZE);
  const fbm = (u: number, v: number, p0: number, oct: number, seed: number) => {
    let a = 0.5, sum = 0, norm = 0;
    for (let o = 0, p = p0; o < oct; o++, p *= 2) { sum += vnoise(u, v, p, seed + o) * a; norm += a; a *= 0.5; }
    return sum / norm;
  };
  const TAU = Math.PI * 2;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = (x + 0.5) / SIZE, v = (y + 0.5) / SIZE;
    // ridged multifractal roughness
    let amp = 0.5, rough = 0, weight = 1;
    for (let o = 0, p = 4; o < 6; o++, p *= 2) {
      let n = 1 - Math.abs(vnoise(u, v, p, 11 + o) * 2 - 1);
      n *= n * weight;
      weight = Math.min(1, n * 2);
      rough += n * amp;
      amp *= 0.5;
    }
    // bedding: 7 banks per tile; tilt (1 cycle in u) + waviness + thickness variation through a monotone warp of v
    const warpV = v + 0.035 * Math.sin(TAU * u) + 0.05 * (fbm(u, v, 3, 3, 101) - 0.5)
      + 0.025 * Math.sin(TAU * 3 * v + 1.3) + 0.015 * Math.sin(TAU * 5 * v + 0.4);
    const fb = (((warpV * 7) % 1) + 1) % 1;
    const bench = Math.pow(fb, 0.55);                        // gentle rise, sharp ledge step at the top
    const gap = 1 - Math.min(1, Math.min(fb, 1 - fb) * 28);  // bedding-plane joint
    // two joint sets (~steep, crossing at ~60 deg), discontinuous: gated by noise, positions jittered by noise
    // (irregular spacing and short, interrupted traces: regular, continuous near-vertical joints read as
    // "organ pipes" on a wall)
    const jw = 0.45 * (fbm(u, v, 4, 3, 131) - 0.5);
    const s1 = Math.abs(Math.sin(Math.PI * (4 * u + 1 * v + jw)));
    const s2 = Math.abs(Math.sin(Math.PI * (-2 * u + 4 * v + 0.37 + jw * 0.8)));
    const ss = (e0: number, e1: number, t: number) => { const k = Math.min(1, Math.max(0, (t - e0) / (e1 - e0))); return k * k * (3 - 2 * k); };
    const g1 = ss(0.55, 0.65, fbm(u, v, 8, 3, 151)), g2 = ss(0.5, 0.6, fbm(u, v, 8, 3, 171));
    const j1 = (1 - Math.min(1, s1 * 22)) * g1, j2 = (1 - Math.min(1, s2 * 26)) * g2;
    const joints = Math.max(j1, j2 * 0.85);
    // blocks between the joints stand out slightly (joint-bounded relief without cell shapes)
    const relief = 1 - 0.5 * (j1 + j2);
    h[y * SIZE + x] = rough * 0.5 + bench * 0.22 + relief * 0.12 + fbm(u, v, 16, 3, 191) * 0.12
      - joints * 0.2 - gap * 0.12;
    crack[y * SIZE + x] = 1 - 0.5 * Math.max(joints, gap * 0.8);
  }
  return finish(h, crack);
}

export function generateGroundData(): Uint8Array {
  const h = new Float32Array(SIZE * SIZE), alb = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = (x + 0.5) / SIZE, v = (y + 0.5) / SIZE;
    let amp = 0.5, sum = 0;
    for (let o = 0, p = 8; o < 5; o++, p *= 2) { sum += vnoise(u, v, p, 41 + o) * amp; amp *= 0.5; }
    const [f1] = worley(u, v, 32, 9); // tufts
    const tuft = Math.max(0, 1 - f1 * 1.6);
    h[y * SIZE + x] = sum * 0.7 + tuft * tuft * 0.3;
    let a = 0; amp = 0.5;
    for (let o = 0, p = 16; o < 4; o++, p *= 2) { a += vnoise(u, v, p, 77 + o) * amp; amp *= 0.5; }
    alb[y * SIZE + x] = a / 0.9375;
  }
  return finish(h, alb);
}

export function createDetailTextures(gl: GL) {
  const opts = { width: SIZE, height: SIZE, internalFormat: gl.RGBA8, filter: 'mipmap' as const, wrap: 'repeat' as const, anisotropy: 8 };
  return {
    rock: createTexture2D(gl, { ...opts, data: generateRockData() }),
    ground: createTexture2D(gl, { ...opts, data: generateGroundData() }),
  };
}
