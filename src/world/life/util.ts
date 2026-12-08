// Small deterministic helpers shared by the life sub-modules (no GL, no engine).

/** 32-bit integer hash of up to four integers (well mixed, deterministic). */
export function hashInts(a: number, b = 0, c = 0, d = 0): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1) ^ Math.imul(d | 0, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
}
/** Hash → [0,1). */
export const hash01 = (a: number, b = 0, c = 0, d = 0) => hashInts(a, b, c, d) / 4294967296;

/** Small deterministic PRNG (mulberry32) as a class so it can be re-seeded without allocation. */
export class Rng {
  s: number;
  constructor(seed = 1) { this.s = seed | 0; }
  seed(s: number) { this.s = s | 0; return this; }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(n: number) { return Math.floor(this.next() * n); }
  pick<T>(arr: readonly T[]): T { return arr[Math.floor(this.next() * arr.length)]; }
}

/** Weighted choice from [weight, value] pairs with u in [0,1). */
export function weighted<T>(table: readonly (readonly [number, T])[], u: number): T {
  let tot = 0;
  for (const e of table) tot += e[0];
  let x = u * tot;
  for (const e of table) { x -= e[0]; if (x < 0) return e[1]; }
  return table[table.length - 1][1];
}

/** Heading (0 = north, clockwise) of the world x/z direction. */
export const headingOf = (dx: number, dz: number) => Math.atan2(dx, -dz);

/** Quaternion (x,y,z,w) for heading (0=N, cw), pitch (nose up +) and roll (right wing down +), written into out[o..o+3]. Same convention as core/math qfromHPR. */
export function quatHPR(out: Float32Array | Float64Array | number[], o: number, heading: number, pitch: number, roll: number) {
  // q = Ry(-heading) * Rx(pitch) * Rz(-roll)
  const hy = -heading * 0.5, hx = pitch * 0.5, hz = -roll * 0.5;
  const cy = Math.cos(hy), sy = Math.sin(hy), cx = Math.cos(hx), sx = Math.sin(hx), cz = Math.cos(hz), sz = Math.sin(hz);
  // a = Ry * Rx
  const ax = cy * sx, ay = sy * cx, az = -sy * sx, aw = cy * cx;
  // a * Rz
  out[o] = ax * cz + ay * sz;
  out[o + 1] = ay * cz - ax * sz;
  out[o + 2] = aw * sz + az * cz;
  out[o + 3] = aw * cz - az * sz;
  return out;
}

/** Smoothstep (edge0 may be > edge1). */
export function sstep(e0: number, e1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/** Positive modulo. */
export const pmod = (a: number, n: number) => ((a % n) + n) % n;
