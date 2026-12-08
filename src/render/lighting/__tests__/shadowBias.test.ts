// CPU reproduction of the cascaded terrain shadow pipeline: fitCascade/cascadeViewProj (the exact
// matrices the GPU uses), a depth-only "shadow pass" (first surface hit along −L per texel centre,
// i.e. what LESS-depth rasterisation stores, without polygon offset = conservative), the receiver
// lookup (shadowLookup = shadowCoord() in <shadows>) and the 12-tap Poisson PCF with 2×2 bilinear
// depth compare and per-tap receiver-plane depth.
import { describe, expect, it } from 'vitest';
import {
  SHADOW_BIAS, cascadeDepthRange, cascadeViewProj, createCascadeState, fitCascade, shadowLookup,
  type CascadeState, type ShadowLookup,
} from '../cascades';
import { SHADOWS_CHUNK } from '../chunks';
import { LIGHTING_FS } from '../shaders';

const deg = Math.PI / 180;
const SIZE = 2048;
const SPLITS = [80, 1000, 10000, 80000];
const POISSON = [
  [-0.326, -0.406], [-0.840, -0.074], [-0.696, 0.457], [-0.203, 0.621],
  [0.962, -0.195], [0.473, -0.480], [0.519, 0.767], [0.185, -0.893],
  [0.507, 0.064], [0.896, 0.412], [-0.322, -0.933], [-0.792, -0.598],
];

type Vec = [number, number, number];
const norm = (a: number[]): Vec => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };

/** A height field terrain: height (triangle-interpolated mesh) + face normal + upper bound. */
interface Terrain { h(x: number, z: number): number; n(x: number, z: number): Vec; hmax: number }

/** Regular grid mesh (2 triangles per cell) over an analytic height function – like a terrain tile. */
function meshTerrain(H: (x: number, z: number) => number, cell: number, hmax: number): Terrain {
  const corners = (x: number, z: number) => {
    const i = Math.floor(x / cell), j = Math.floor(z / cell);
    return { fx: x / cell - i, fz: z / cell - j, h00: H(i * cell, j * cell), h10: H((i + 1) * cell, j * cell), h01: H(i * cell, (j + 1) * cell), h11: H((i + 1) * cell, (j + 1) * cell) };
  };
  return {
    hmax,
    h(x, z) {
      const c = corners(x, z);
      return c.fx + c.fz <= 1 ? c.h00 + (c.h10 - c.h00) * c.fx + (c.h01 - c.h00) * c.fz
        : c.h11 + (c.h01 - c.h11) * (1 - c.fx) + (c.h10 - c.h11) * (1 - c.fz);
    },
    n(x, z) {
      const c = corners(x, z);
      const dx = c.fx + c.fz <= 1 ? (c.h10 - c.h00) / cell : (c.h11 - c.h01) / cell;
      const dz = c.fx + c.fz <= 1 ? (c.h01 - c.h00) / cell : (c.h11 - c.h10) / cell;
      return norm([-dx, 1, -dz]);
    },
  };
}

/** Plane through height h0 at the origin, rising with `slope` (rad) towards azimuth `az` (x→east, z→south). */
function planeTerrain(h0: number, slope: number, az: number): Terrain {
  const g = Math.tan(slope), gx = Math.sin(az) * g, gz = -Math.cos(az) * g;
  return { hmax: Infinity, h: (x, z) => h0 + gx * x + gz * z, n: () => norm([-gx, 1, -gz]) };
}

/** First hit of o + t·d with the terrain (t ≥ 0), or −1. Marches then bisects. */
function rayHit(T: Terrain, o: Vec, d: Vec, tMax: number, step0 = 0.25): number {
  let t = 0;
  if (Number.isFinite(T.hmax) && o[1] > T.hmax) { if (d[1] >= 0) return -1; t = (o[1] - T.hmax) / -d[1]; }
  const below = (s: number) => o[1] + d[1] * s < T.h(o[0] + d[0] * s, o[2] + d[2] * s);
  if (below(t)) return t;
  let prev = t;
  while (t < tMax) {
    t = Math.min(tMax, t + Math.max(step0, t * 0.002));
    if (below(t)) {
      let a = prev, b = t;
      for (let k = 0; k < 48; k++) { const m = (a + b) / 2; if (below(m)) b = m; else a = m; }
      return (a + b) / 2;
    }
    if (Number.isFinite(T.hmax) && d[1] > 0 && o[1] + d[1] * t > T.hmax) return -1;
    prev = t;
  }
  return -1;
}

class ShadowRig {
  states: CascadeState[] = [];
  mats: Float32Array[] = [];
  private maps: Map<number, number>[] = [];
  constructor(public T: Terrain, public cam: Vec, fwd: Vec, public L: Vec, private step = 0.25) {
    const tanY = Math.tan(30 * deg), tanX = tanY * 16 / 9;
    for (let i = 0; i < 4; i++) {
      const s = createCascadeState(SIZE);
      fitCascade(s, { camPos: cam, forward: fwd, tanHalfX: tanX, tanHalfY: tanY, near: i === 0 ? 0 : SPLITS[i - 1] * 0.8, far: SPLITS[i], lightDir: L });
      this.states.push(s);
      this.mats.push(cascadeViewProj(new Float32Array(16), s, cam));
      this.maps.push(new Map());
    }
  }
  /** Stored depth (0..1, 1 = cleared) of texel (tx, ty) in cascade i. */
  stored(i: number, tx: number, ty: number): number {
    const key = tx * 8192 + ty, m = this.maps[i];
    const hit = m.get(key);
    if (hit !== undefined) return hit;
    const s = this.states[i], R = s.radius;
    const x = ((tx + 0.5) / SIZE * 2 - 1) * R, y = ((ty + 0.5) / SIZE * 2 - 1) * R;
    const o: Vec = [0, 0, 0];
    for (let k = 0; k < 3; k++) o[k] = s.center[k] + s.right[k] * x + s.up[k] * y + s.light[k] * s.extTowardsLight;
    const range = cascadeDepthRange(s);
    const t = rayHit(this.T, o, [-s.light[0], -s.light[1], -s.light[2]], range, this.step);
    const v = t < 0 ? 1 : t / range;
    m.set(key, v);
    return v;
  }
  /** sampler2DArrayShadow, LEQUAL, linear: 2×2 bilinear-weighted depth compare. */
  compare(i: number, u: number, v: number, ref: number): number {
    const fx = u * SIZE - 0.5, fy = v * SIZE - 0.5;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
    const t = (x: number, y: number) => (ref <= this.stored(i, x, y) ? 1 : 0);
    return (t(x0, y0) * (1 - ax) + t(x0 + 1, y0) * ax) * (1 - ay) + (t(x0, y0 + 1) * (1 - ax) + t(x0 + 1, y0 + 1) * ax) * ay;
  }
  /** sampleShadowTaps() without cascade blending: [shadow 0..1, cascade] for a WORLD point. */
  sample(P: Vec, n: Vec, noise = 0.37): [number, number] {
    const rel: Vec = [P[0] - this.cam[0], P[1] - this.cam[1], P[2] - this.cam[2]];
    const lk: ShadowLookup = { u: 0, v: 0, z: 0, dzdu: 0, dzdv: 0 };
    for (let i = 0; i < 4; i++) {
      shadowLookup(lk, this.mats[i], this.states[i], rel, n, this.L);
      const e = Math.max(Math.abs(lk.u * 2 - 1), Math.abs(lk.v * 2 - 1), lk.z > 1 ? 2 : 0);
      if (e > 0.98) continue;
      const rot = noise * 2 * Math.PI, c = Math.cos(rot), s = Math.sin(rot), r = SHADOW_BIAS.pcfRadius / SIZE;
      let sum = 0;
      for (const p of POISSON) {
        const ou = (c * p[0] - s * p[1]) * r, ov = (s * p[0] + c * p[1]) * r;
        sum += this.compare(i, lk.u + ou, lk.v + ov, lk.z + lk.dzdu * ou + lk.dzdv * ov);
      }
      return [sum / POISSON.length, i];
    }
    return [1, -1];
  }
  /** Ground truth: is the world point lit (nothing along the ray to the light)? */
  lit(P: Vec, clearance = 0.05): boolean {
    const o: Vec = [P[0] + this.L[0] * clearance, P[1] + this.L[1] * clearance, P[2] + this.L[2] * clearance];
    return rayHit(this.T, o, this.L, 30000, this.step) < 0;
  }
}

/** Sun at elevation `el`, azimuth `az` (from north, clockwise; x east, z south). */
const sunDir = (el: number, az: number): Vec => norm([Math.cos(el) * Math.sin(az), Math.sin(el), -Math.cos(el) * Math.cos(az)]);
/** Browser test case (Üetliberg, 13 h): sunDir [-0.126, 0.912, 0.390], 66° elevation. */
const SUN_66 = norm([-0.126, 0.912, 0.39]);
const camFwd = (yaw: number, pitch: number): Vec => [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)];

/** Receivers on the terrain at the given distances / bearings ahead of the camera. */
function receivers(T: Terrain, cam: Vec, yaw: number, dists: number[], bearings: number[]): Vec[] {
  const out: Vec[] = [];
  for (const d of dists) for (const b of bearings) {
    const x = cam[0] + Math.sin(yaw + b) * d, z = cam[2] - Math.cos(yaw + b) * d;
    out.push([x, T.h(x, z), z]);
  }
  return out;
}

const DISTS = [5, 20, 45, 70, 150, 400, 800, 1500, 4000, 8000, 15000, 40000, 70000];
const BEARINGS = [-0.5, -0.2, 0, 0.25, 0.55];

describe('terrain self-shadowing (CSM receiver bias)', () => {
  it('flat terrain at high sun (66°) is fully lit in every cascade', () => {
    const T = planeTerrain(500, 0, 0);
    for (const yaw of [0, 1.3, 2.9, -2.2]) {
      const cam: Vec = [83000, 620, -47500];
      const rig = new ShadowRig(T, cam, camFwd(yaw, -6 * deg), SUN_66, 50);
      const seen = new Set<number>();
      for (const P of receivers(T, cam, yaw, DISTS, BEARINGS)) {
        const [s, c] = rig.sample(P, T.n(P[0], P[2]));
        if (c < 0) continue;
        seen.add(c);
        expect(s, `cascade ${c} at ${P.map(Math.round)}`).toBeGreaterThan(0.999);
      }
      expect(seen.size).toBe(4);
    }
  });

  it('30° slopes at high sun are fully lit, whichever way they face (unless they face away > 90°)', () => {
    for (const az of [0, 45, 90, 135, 180, 225, 270, 315]) {
      const T = planeTerrain(500, 30 * deg, az * deg);
      const yaw = 0.4;
      const cam: Vec = [0, 0, 0];
      cam[1] = T.h(0, 0) + 150;
      const rig = new ShadowRig(T, cam, camFwd(yaw, -8 * deg), SUN_66, 50);
      const n = T.n(0, 0);
      expect(n[0] * SUN_66[0] + n[1] * SUN_66[1] + n[2] * SUN_66[2]).toBeGreaterThan(0.3); // 30° slope, 66° sun: always front-lit
      for (const P of receivers(T, cam, yaw, DISTS.slice(0, 10), BEARINGS)) {
        const [s, c] = rig.sample(P, n);
        if (c < 0) continue;
        expect(s, `slope az ${az}, cascade ${c}`).toBeGreaterThan(0.999);
      }
    }
  });

  it('steep slopes nearly edge-on to a low sun stay acne-free (up to the tan clamp)', () => {
    // 20° sun, 55° slope facing 90° away from the sun azimuth → angle normal/light ≈ 72°
    const L = sunDir(20 * deg, 200 * deg);
    const T = planeTerrain(800, 55 * deg, 290 * deg);
    const cam: Vec = [0, 0, 0];
    cam[1] = T.h(0, 0) + 200;
    const rig = new ShadowRig(T, cam, camFwd(0.2, -10 * deg), L, 50);
    const n = T.n(0, 0);
    const ndl = n[0] * L[0] + n[1] * L[1] + n[2] * L[2];
    expect(ndl).toBeGreaterThan(0.15);
    expect(ndl).toBeLessThan(0.45);
    for (const P of receivers(T, cam, 0.2, DISTS.slice(0, 9), BEARINGS)) {
      const [s, c] = rig.sample(P, n);
      if (c < 0) continue;
      expect(s, `cascade ${c}`).toBeGreaterThan(0.99);
    }
  });

  it('flat terrain under a grazing low sun (5°–12°) is acne-free', () => {
    const T = planeTerrain(500, 0, 0);
    for (const el of [5, 8, 12]) {
      const L = sunDir(el * deg, 250 * deg);
      for (const yaw of [0, 1.9, -2.6]) {
        const cam: Vec = [1000, 650, 2000];
        const rig = new ShadowRig(T, cam, camFwd(yaw, -6 * deg), L, 50);
        for (const P of receivers(T, cam, yaw, DISTS, BEARINGS)) {
          const [s, c] = rig.sample(P, T.n(P[0], P[2]));
          if (c < 0) continue;
          expect(s, `sun ${el}°, yaw ${yaw}, cascade ${c}`).toBeGreaterThan(0.99);
        }
      }
    }
  });

  it('hilly mesh terrain at the browser test position: every truly sunlit receiver reads ≈ 1', () => {
    const H = (x: number, z: number) => 600 + 250 * Math.sin(x / 900) * Math.cos(z / 1100)
      + 60 * Math.sin(x / 170 + 1) * Math.sin(z / 230) + 8 * Math.sin(x / 31) * Math.cos(z / 27);
    const T = meshTerrain(H, 16, 920);
    for (const [alt, pitch] of [[120, 8], [400, 3], [1500, 5]]) {
      const yaw = 0.3;
      const cam: Vec = [83000, 0, -47500];
      cam[1] = T.h(cam[0], cam[2]) + alt;
      const fwd = camFwd(yaw, -pitch * deg);
      const rig = new ShadowRig(T, cam, fwd, SUN_66);
      const right = norm([Math.cos(yaw), 0, Math.sin(yaw)]);
      const up = norm([right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]]);
      const tanY = Math.tan(30 * deg), tanX = tanY * 16 / 9;
      let n = 0, sum = 0, min = 1;
      for (let sy = 0; sy < 30; sy++) for (let sx = 0; sx < 10; sx++) {
        const u = (sx + 0.5) / 10 * 2 - 1, v = 0.14 - Math.pow((sy + 0.5) / 30, 3);
        const d = norm([0, 1, 2].map((k) => fwd[k] + right[k] * u * tanX + up[k] * v * tanY));
        const t = rayHit(T, cam, d, 80000, 0.5);
        if (t < 0) continue;
        const P: Vec = [cam[0] + d[0] * t, cam[1] + d[1] * t, cam[2] + d[2] * t];
        if (!rig.lit(P, 0.5)) continue;
        const [s, c] = rig.sample(P, T.n(P[0], P[2]), ((sx * 7 + sy * 13) % 17) / 17);
        if (c < 0) continue;
        n++; sum += s; min = Math.min(min, s);
      }
      expect(n).toBeGreaterThan(150);
      expect(sum / n, `alt ${alt}`).toBeGreaterThan(0.995);
      expect(min, `alt ${alt}`).toBeGreaterThan(0.9);
    }
  });

  it('real mountain shadows at low sun are preserved (umbra dark, lit side bright)', () => {
    // 400 m ridge (Gaussian cross-section, σ 600 m) running north–south, sun 8° from the west.
    const ridge = (x: number) => 450 + 400 * Math.exp(-0.5 * (x / 600) ** 2);
    const T = meshTerrain((x) => ridge(x), 25, 851);
    const L = sunDir(8 * deg, 270 * deg);
    const cam: Vec = [-500, 0, 6000];
    cam[1] = ridge(cam[0]) + 900;
    const rig = new ShadowRig(T, cam, camFwd(0.25, -8 * deg), L, 2);
    let dark = 0, bright = 0;
    // shadow length on the plain ≈ 400 m / tan 8° ≈ 2.8 km east of the crest
    for (const x of [1200, 1600, 2000, 2400, 2650]) for (const z of [-1500, 0, 1500]) {
      const P: Vec = [x, T.h(x, z), z];
      expect(rig.lit(P)).toBe(false);
      const [s, c] = rig.sample(P, T.n(x, z));
      expect(c).toBeGreaterThanOrEqual(1);
      // 200 m before the tip the (physically ~190 m wide, sun disc 0.53° at 8°) penumbra begins
      expect(s, `umbra at x=${x}, cascade ${c}`).toBeLessThan(x > 2500 ? 0.3 : 0.02);
      dark++;
    }
    // west (sunlit) flank and the plain far beyond the shadow tip
    for (const x of [-3000, -1500, -700, 4200, 5500]) for (const z of [-1500, 0, 1500]) {
      const P: Vec = [x, T.h(x, z), z];
      expect(rig.lit(P)).toBe(true);
      const [s, c] = rig.sample(P, T.n(x, z));
      if (c < 0) continue;
      expect(s, `lit at x=${x}, cascade ${c}`).toBeGreaterThan(0.98);
      bright++;
    }
    expect(dark).toBe(15);
    expect(bright).toBeGreaterThan(9);
  });

  it('the GLSL receiver bias uses the same constants and receiver-plane taps as the CPU mirror', () => {
    const src = SHADOWS_CHUNK;
    const B = SHADOW_BIAS;
    for (const v of [B.normalBase, B.normalSlope, B.depthBase, B.depthSlope, B.maxTan, B.pcfRadius]) {
      expect(src).toMatch(new RegExp(`\\b${String(v).replace('.', '\\.')}(\\.0)?\\b`));
    }
    expect(src).toMatch(/dzduv/);
    expect(src).toMatch(/lp\.z\s*\+\s*dot\(\s*dzduv\s*,\s*o\s*\)/);
    // the deferred pass feeds the GEOMETRIC normal (reconstructed from depth) to the shadow lookup
    expect(LIGHTING_FS).toMatch(/geometricNormal\s*\(/);
    expect(LIGHTING_FS).toMatch(/sampleShadow\(\s*P\s*,[^;]*nGeo/);
  });
});
