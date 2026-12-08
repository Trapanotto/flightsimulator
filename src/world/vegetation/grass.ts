// Near-field grass and undergrowth: instanced tufts of curved blades around the camera.
//
//  * The world is cut into 128 m "blocks" holding a 64x64 class grid (meadow / forest floor / undergrowth / lawn / crop /
//    wetland, 0 = no grass). Built from the vector tiles; rock, scree, ice, sand, water, buildings, roads, rails, airport
//    areas and industrial land are cleared.
//  * 32 m cells inside the blocks are filled with tufts (jittered grid) on demand: a dense "near" set (< ~34 m) and a coarser,
//    wider "far" set (to ~100 m); both cross-fade with the same Bayer screen-door dither used by the trees.
//  * Everything is time-sliced; instance buffers are frustum culled per cell and budgeted per frame.
import type { GL } from '../../core/gl';
import { Program } from '../../core/gl';
import { aabbInFrustum, smoothstep } from '../../core/math';
import type { FrameState } from '../../engine/types';
import {
  ForestClass, LandcoverClass, rasterizeMaskWorld, worldToTile,
  type MaskSource, type PolygonSet, type VectorTile, type VectorTileService,
} from '../vector';
import { aerowayLineHalfWidth, anyLines, anyPolygons, dilate, LANDCOVER_BARE, LANDUSE_LAWN, orInto, RAIL_HALF_WIDTH, rasterizeStrips, roadHalfWidth, URBAN_DENSE, type LineSource } from './landmask';
import { VERTEX_STRIDE, type MeshData } from './meshes';
import { hash32, standNoise } from './placement';
import { GRASS_FS, GRASS_VS } from './shaders';

export const GRASS_CELL = 32;
export const GRASS_BLOCK = 128;
export const GRASS_MASK = 64;
export const GrassClass = { NONE: 0, MEADOW: 1, FOREST: 2, UNDERGROWTH: 3, LAWN: 4, CROP: 5, WET: 6 } as const;
/** Relative tuft density per class. */
export const GRASS_CLASS_DENSITY = [0, 1.0, 0.55, 0.85, 1.0, 0.75, 1.0];
/** Steepest slope (surface normal y) that still gets grass. */
export const GRASS_SLOPE_NY = 0.6;
/**
 * Tuft sets by distance: cell size (m), mean tuft spacing (m) of the jittered grid, height grid step (m), blade colour grid step.
 * 0: dense carpet next to the camera (about 20 tufts / m2, tuft radius ~ spacing), 1: medium, 2: few wide clumps.
 */
export const GRASS_LOD = [
  { cell: 16, spacing: 0.222, hstep: 1 },
  { cell: 32, spacing: 0.53, hstep: 2 },
  { cell: 32, spacing: 1.07, hstep: 2 },
] as const;
export type GrassLod = 0 | 1 | 2;
/** Instance bytes of the grass buffers: float x,y,z,yaw + u8 scale,colourVar,rnd,class + u8 ground r,g,b (sRGB), a = 255 when known. */
export const GRASS_STRIDE = 24;
/** Spacing (m) of the orthophoto colour samples taken per cell (the query is slow and the imagery coarse). */
const COLOUR_STEP = 4;

/**
 * Heuristic on an orthophoto colour (sRGB 0..1): true for green / yellow-green / straw ground, false for grey pavement,
 * brown rock / soil, snow and water. Used when the terrain offers `groundColorAt`.
 */
export function isGrassColour(r: number, g: number, b: number): boolean {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (mx > 0.82 && mn > 0.7) return false; // snow / white
  if (g - b < 0.035) return false; // grey (asphalt, concrete, gravel) or bluish (water)
  if (r > g * 1.18) return false; // brown / red soil, rock
  return g >= r * 0.82 && mx - mn >= 0.035;
}

/** Forest floor classes are drawn with the fern / undergrowth mesh. */
export const isFernClass = (c: number) => c === 2 || c === 3;
const U = 1 / 4294967296;
const rnd = (x: number, z: number, k: number, seed: number) => hash32(x, z, k * 977 + 13 + seed * 6007) * U;

export interface GrassGenParams {
  minX: number;
  minZ: number;
  size: number;
  /** Class grid of the enclosing block. */
  cls: Uint8Array;
  clsMinX: number;
  clsMinZ: number;
  clsSize: number;
  clsMask: number;
  lod: GrassLod;
  seed: number;
  heightAt: (x: number, z: number) => number | null;
  /** Optional orthophoto colour (sRGB 0..1) under a point; non grass-coloured ground gets no tufts. */
  groundColor?: (x: number, z: number) => ArrayLike<number> | null;
}

export interface GrassResult {
  count: number;
  /** count * GRASS_STRIDE bytes: float x,y,z,yaw + u8 scale,colourVar,rnd,class + u8 ground r,g,b,known. */
  data: ArrayBuffer;
  minY: number;
  maxY: number;
  /** Height-grid points without terrain data. */
  incomplete: number;
  /** Colour-grid points without orthophoto data (the cell is rebuilt later). */
  colourMissing: number;
  /** Instances [0, split) are grass tufts, [split, count) ferns / undergrowth (forest floor classes). */
  split: number;
}

/** Resumable tuft placement for one grass cell (pure; deterministic). */
export class GrassCellGenerator {
  private readonly p: GrassGenParams;
  private readonly n: number;
  private readonly hs: number;
  private readonly gN: number;
  private readonly heights: Float32Array;
  private readonly cx: number;
  private readonly cz: number;
  private idx = 0;
  private cap = 512;
  private fl = new Float32Array(this.cap * 4);
  private u8 = new Uint8Array(this.cap * 8);
  private readonly colN: number;
  private readonly colH: number;
  private readonly colGrid: Float32Array;
  private readonly colOk: Uint8Array;
  private colMiss = 0;
  private readonly colTotal: number;
  private cnt = 0;
  private minY = Infinity;
  private maxY = -Infinity;
  private miss = 0;
  private readonly gridTotal: number;
  private readonly total: number;
  private readonly sx0: number;
  private readonly sz0: number;

  constructor(p: GrassGenParams) {
    this.p = p;
    const L = GRASS_LOD[p.lod];
    this.n = Math.max(1, Math.round(p.size / L.spacing));
    this.colN = p.groundColor ? Math.ceil(p.size / COLOUR_STEP) + 1 : 0;
    this.colH = this.colN > 1 ? p.size / (this.colN - 1) : 1;
    this.colTotal = this.colN * this.colN;
    this.colGrid = new Float32Array(this.colTotal * 3);
    this.colOk = new Uint8Array(this.colTotal);
    this.hs = p.size / Math.round(p.size / L.hstep);
    this.gN = Math.round(p.size / L.hstep) + 1;
    this.heights = new Float32Array(this.gN * this.gN);
    this.gridTotal = this.gN * this.gN;
    this.total = this.gridTotal + this.colTotal + this.n * this.n;
    this.cx = p.minX + p.size / 2;
    this.cz = p.minZ + p.size / 2;
    this.sx0 = Math.round(p.minX / (p.size / this.n));
    this.sz0 = Math.round(p.minZ / (p.size / this.n));
  }

  get done() { return this.idx >= this.total; }

  step(budget: number): boolean {
    const end = Math.min(this.total, this.idx + budget);
    while (this.idx < end) {
      const i = this.idx++;
      if (i < this.gridTotal) {
        const gx = i % this.gN, gz = (i / this.gN) | 0;
        const h = this.p.heightAt(this.p.minX + gx * this.hs, this.p.minZ + gz * this.hs);
        if (h === null) { this.heights[i] = NaN; this.miss++; } else this.heights[i] = h;
      } else if (i < this.gridTotal + this.colTotal) {
        const k = i - this.gridTotal;
        const cx = k % this.colN, cz = (k / this.colN) | 0;
        const c = this.p.groundColor!(this.p.minX + cx * this.colH, this.p.minZ + cz * this.colH);
        if (c) { this.colGrid[k * 3] = c[0]; this.colGrid[k * 3 + 1] = c[1]; this.colGrid[k * 3 + 2] = c[2]; this.colOk[k] = 1; } else this.colMiss++;
      } else {
        const k = i - this.gridTotal - this.colTotal;
        this.candidate(k % this.n, (k / this.n) | 0);
      }
    }
    return this.done;
  }

  /** Bilinear height from the grid (NaN when any corner is unknown). */
  private height(x: number, z: number, out: Float64Array): number {
    const fx = (x - this.p.minX) / this.hs, fz = (z - this.p.minZ) / this.hs;
    let ix = Math.floor(fx), iz = Math.floor(fz);
    ix = ix < 0 ? 0 : ix > this.gN - 2 ? this.gN - 2 : ix;
    iz = iz < 0 ? 0 : iz > this.gN - 2 ? this.gN - 2 : iz;
    const tx = Math.min(1, Math.max(0, fx - ix)), tz = Math.min(1, Math.max(0, fz - iz));
    const g = this.heights, N = this.gN;
    const h00 = g[iz * N + ix], h10 = g[iz * N + ix + 1], h01 = g[(iz + 1) * N + ix], h11 = g[(iz + 1) * N + ix + 1];
    out[0] = ((h10 - h00) * (1 - tz) + (h11 - h01) * tz) / this.hs;
    out[1] = ((h01 - h00) * (1 - tx) + (h11 - h10) * tx) / this.hs;
    return (h00 * (1 - tx) + h10 * tx) * (1 - tz) + (h01 * (1 - tx) + h11 * tx) * tz;
  }

  private readonly grad = new Float64Array(2);
  private readonly col = new Float64Array(3);

  /** Bilinear orthophoto colour into `this.col`; false when any of the four samples is unknown. */
  private colourAt(x: number, z: number): boolean {
    const N = this.colN;
    if (N < 2) return false;
    const fx = (x - this.p.minX) / this.colH, fz = (z - this.p.minZ) / this.colH;
    let ix = Math.floor(fx), iz = Math.floor(fz);
    ix = ix < 0 ? 0 : ix > N - 2 ? N - 2 : ix;
    iz = iz < 0 ? 0 : iz > N - 2 ? N - 2 : iz;
    const tx = Math.min(1, Math.max(0, fx - ix)), tz = Math.min(1, Math.max(0, fz - iz));
    const i00 = iz * N + ix, i10 = i00 + 1, i01 = i00 + N, i11 = i01 + 1;
    if (!(this.colOk[i00] && this.colOk[i10] && this.colOk[i01] && this.colOk[i11])) return false;
    const g = this.colGrid;
    for (let k = 0; k < 3; k++) {
      this.col[k] = (g[i00 * 3 + k] * (1 - tx) + g[i10 * 3 + k] * tx) * (1 - tz) + (g[i01 * 3 + k] * (1 - tx) + g[i11 * 3 + k] * tx) * tz;
    }
    return true;
  }

  private candidate(i: number, j: number) {
    const p = this.p;
    const sp = p.size / this.n;
    const gi = this.sx0 + i, gj = this.sz0 + j;
    const x = p.minX + (i + 0.1 + 0.8 * rnd(gi, gj, 1, p.seed)) * sp;
    const z = p.minZ + (j + 0.1 + 0.8 * rnd(gi, gj, 2, p.seed)) * sp;
    const ms = p.clsMask;
    const col = Math.floor(((x - p.clsMinX) / p.clsSize) * ms), row = Math.floor(((z - p.clsMinZ) / p.clsSize) * ms);
    if (col < 0 || row < 0 || col >= ms || row >= ms) return;
    const cls = p.cls[row * ms + col];
    if (!cls) return;
    let dens = GRASS_CLASS_DENSITY[cls] ?? 0;
    if (cls === GrassClass.FOREST) dens *= smoothstep(0.12, 0.65, standNoise(x, z, 13));
    else if (cls === GrassClass.MEADOW || cls === GrassClass.WET) dens *= 0.72 + 0.28 * standNoise(x, z, 6);
    if (dens <= 0 || rnd(gi, gj, 3, p.seed) >= Math.min(1, dens)) return;
    const y = this.height(x, z, this.grad);
    if (Number.isNaN(y)) return;
    dens = 1 - smoothstep(2350, 2850, y); // alpine meadows reach far above the tree line
    if (rnd(gi, gj, 4, p.seed) >= dens) return;
    const known = this.colourAt(x, z);
    if (known && !isFernClass(cls) && !isGrassColour(this.col[0], this.col[1], this.col[2])) return;
    const gx = this.grad[0], gz = this.grad[1];
    const ny = 1 / Math.sqrt(1 + gx * gx + gz * gz);
    if (ny < GRASS_SLOPE_NY) return;
    if (ny < 0.85 && rnd(gi, gj, 5, p.seed) >= (ny - GRASS_SLOPE_NY) / (0.85 - GRASS_SLOPE_NY)) return;
    const scale = (rnd(gi, gj, 6, p.seed) * 255) | 0;
    this.push(x - this.cx, y, z - this.cz, rnd(gi, gj, 7, p.seed) * Math.PI * 2, scale, (rnd(gi, gj, 8, p.seed) * 255) | 0, (rnd(gi, gj, 9, p.seed) * 255) | 0, cls, known);
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
  }

  private push(x: number, y: number, z: number, yaw: number, a: number, b: number, c: number, cls: number, known: boolean) {
    if (this.cnt >= this.cap) {
      this.cap *= 2;
      const f = new Float32Array(this.cap * 4); f.set(this.fl); this.fl = f;
      const u = new Uint8Array(this.cap * 8); u.set(this.u8); this.u8 = u;
    }
    const i = this.cnt++;
    this.fl[i * 4] = x; this.fl[i * 4 + 1] = y; this.fl[i * 4 + 2] = z; this.fl[i * 4 + 3] = yaw;
    const o = i * 8;
    this.u8[o] = a; this.u8[o + 1] = b; this.u8[o + 2] = c; this.u8[o + 3] = cls;
    if (known) {
      for (let k = 0; k < 3; k++) this.u8[o + 4 + k] = Math.round(Math.min(1, Math.max(0, this.col[k])) * 255);
      this.u8[o + 7] = 255;
    }
  }

  result(): GrassResult {
    const n = this.cnt;
    const data = new ArrayBuffer(n * GRASS_STRIDE);
    const f = new Float32Array(data), b = new Uint8Array(data);
    let split = 0;
    for (let i = 0; i < n; i++) if (!isFernClass(this.u8[i * 8 + 3])) split++;
    let a = 0, c = split;
    for (let i = 0; i < n; i++) {
      const o = isFernClass(this.u8[i * 8 + 3]) ? c++ : a++;
      f[o * 6] = this.fl[i * 4]; f[o * 6 + 1] = this.fl[i * 4 + 1]; f[o * 6 + 2] = this.fl[i * 4 + 2]; f[o * 6 + 3] = this.fl[i * 4 + 3];
      const q = o * GRASS_STRIDE + 16;
      for (let k = 0; k < 8; k++) b[q + k] = this.u8[i * 8 + k];
    }
    return { count: n, data, minY: n ? this.minY : 0, maxY: n ? this.maxY : 0, incomplete: this.miss, colourMissing: this.colMiss, split };
  }
}

// ================================================================================================ tuft meshes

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

interface TuftSpec {
  blades: number; seed: number; spread: number; hMin: number; hMax: number; wMin: number; wMax: number; lean: number;
  /** blade width at the root / middle relative to wMin..wMax (ferns: narrow root, wide middle). */
  rootW?: number; midW?: number;
  /** number of extra tall flower stalks with a small blossom head (shown per instance by the vertex shader). */
  flowers?: number;
}

/**
 * Tuft of curved tapered blades (5 vertices, 3 triangles each). Same 12-float layout as the tree meshes;
 * aux = (height fraction, tint, flower flag 0 blade / 1 stalk / 2 blossom, tuft height).
 */
export function buildTuft(s: TuftSpec): MeshData {
  const r = mulberry32(s.seed);
  const v: number[] = [], idx: number[] = [];
  const nBlades = s.blades + (s.flowers ?? 0);
  for (let i = 0; i < nBlades; i++) {
    const flower = i >= s.blades;
    const az = (i / nBlades) * Math.PI * 2 + (r() - 0.5) * 0.9;
    const rad = s.spread * Math.sqrt(r()) * (flower ? 0.7 : 1);
    const ox = Math.cos(az) * rad, oz = Math.sin(az) * rad;
    const face = az + (r() - 0.5) * 1.3;
    const h = flower ? s.hMax * (1.1 + 0.25 * r()) : s.hMin + (s.hMax - s.hMin) * r();
    const w = flower ? s.wMin * 0.55 : s.wMin + (s.wMax - s.wMin) * r();
    const lean = flower ? 0.12 + 0.1 * r() : s.lean * (0.45 + 0.9 * r());
    const tint = r();
    const fl = flower ? 1 : 0;
    const dx = Math.cos(face), dz = Math.sin(face);
    const sx = -dz, sz = dx;
    const base = v.length / 12;
    const rows = [0, 0.5, 1];
    let tipX = ox, tipY = 0, tipZ = oz;
    for (let k = 0; k < 3; k++) {
      const t = rows[k];
      const off = h * lean * t * t;
      const px = ox + dx * off, pz = oz + dz * off, py = h * t * (1 - 0.1 * lean * t);
      const hw = k === 2 ? 0 : w * (k === 0 ? (s.rootW ?? 1) : (s.midW ?? 0.85));
      const tx = dx * 2 * h * lean * t, ty = h, tz = dz * 2 * h * lean * t;
      let nx = sz * tz, ny = -sx * tz, nz = sx * ty - sz * tx;
      const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const sgn = nx * dx + nz * dz >= 0 ? 1 : -1;
      const tipTilt = 0.25 * t;
      if (k < 2) {
        v.push(px - sx * hw, py, pz - sz * hw, nx * sgn, ny * sgn + tipTilt, nz * sgn, 0, t, t, tint, fl, h);
        v.push(px + sx * hw, py, pz + sz * hw, nx * sgn, ny * sgn + tipTilt, nz * sgn, 1, t, t, tint, fl, h);
      } else {
        v.push(px, py, pz, nx * sgn, ny * sgn + tipTilt, nz * sgn, 0.5, 1, 1, tint, fl, h);
        tipX = px; tipY = py; tipZ = pz;
      }
    }
    for (let k = base; k < base + 5; k++) {
      const o = k * 12;
      const l = Math.hypot(v[o + 3], v[o + 4], v[o + 5]) || 1;
      v[o + 3] /= l; v[o + 4] /= l; v[o + 5] /= l;
    }
    const L0 = base, R0 = base + 1, L1 = base + 2, R1 = base + 3, T = base + 4;
    idx.push(L0, R0, L1, R0, R1, L1, L1, R1, T);
    if (flower) {
      // blossom: small upward facing diamond on top of the stalk
      const hs = 0.014 + 0.005 * r();
      const hb = v.length / 12;
      const corners: [number, number][] = [[-hs, 0], [0, -hs], [hs, 0], [0, hs]];
      for (const [cu, cv] of corners) {
        v.push(tipX + sx * cu + dx * cv, tipY + 0.012, tipZ + sz * cu + dz * cv, 0, 1, 0, 0.5 + cu / hs * 0.5, 0.5 + cv / hs * 0.5, 1, tint, 2, h);
      }
      idx.push(hb, hb + 1, hb + 2, hb, hb + 2, hb + 3);
    }
  }
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx), triangles: idx.length / 3 };
}

/**
 * Tuft dimensions in metres (before the per instance 0.75..1.3 scale and the class height factor of the shader:
 * meadow 1.25, lawn 0.45). The radius of a tuft is about its spacing (GRASS_LOD), so neighbours overlap and close the ground:
 * [0] dense near carpet (many fine blades fanning outward), [1] medium (fewer, broader), [2] wide clumps for the far field.
 */
export const GRASS_TUFT = {
  blades: [14, 8, 6],
  spread: [0.16, 0.3, 0.55],
  h: [[0.1, 0.24], [0.12, 0.26], [0.14, 0.26]],
  w: [[0.005, 0.008], [0.009, 0.015], [0.016, 0.026]],
  lean: [1.0, 0.9, 0.8],
} as const;

/** Meshes: [grass lod 0, grass lod 1, grass lod 2, fern near, fern far]. */
export function buildGrassMeshes(): MeshData[] {
  const g = (i: number, seed: number, flowers = 0) => buildTuft({
    blades: GRASS_TUFT.blades[i], seed, spread: GRASS_TUFT.spread[i], hMin: GRASS_TUFT.h[i][0], hMax: GRASS_TUFT.h[i][1],
    wMin: GRASS_TUFT.w[i][0], wMax: GRASS_TUFT.w[i][1], lean: GRASS_TUFT.lean[i], flowers,
  });
  return [
    g(0, 11, 1), g(1, 23), g(2, 29),
    buildTuft({ blades: 5, seed: 37, spread: 0.1, hMin: 0.26, hMax: 0.5, wMin: 0.032, wMax: 0.055, lean: 1.1, rootW: 0.5, midW: 1.35 }),
    buildTuft({ blades: 4, seed: 41, spread: 0.16, hMin: 0.28, hMax: 0.48, wMin: 0.05, wMax: 0.075, lean: 1.0, rootW: 0.5, midW: 1.3 }),
  ];
}
/** Mesh index of a (group, lod) pair: group 0 grass (mesh = lod), group 1 ferns (near for lod 0, far otherwise). */
export const grassMeshIndex = (group: number, lod: number) => (group === 0 ? lod : 3 + (lod === 0 ? 0 : 1));

// ================================================================================================ class grid blocks

type Sel = (t: VectorTile) => MaskSource[];
const polySel = (pick: (t: VectorTile) => PolygonSet, accept?: (c: number) => boolean): Sel =>
  (t) => [{ set: pick(t), originX: t.originX, originZ: t.originZ, accept }];

const SEL = {
  lawn: polySel((t) => t.landuse, LANDUSE_LAWN),
  urbanDense: polySel((t) => t.landuse, URBAN_DENSE),
  meadow: polySel((t) => t.landcover, (c) => c === LandcoverClass.GRASS || c === LandcoverClass.PARK || c === LandcoverClass.ORCHARD),
  wet: polySel((t) => t.landcover, (c) => c === LandcoverClass.WETLAND),
  crop: polySel((t) => t.landcover, (c) => c === LandcoverClass.FARMLAND || c === LandcoverClass.VINEYARD),
  bare: polySel((t) => t.landcover, LANDCOVER_BARE),
  dense: polySel((t) => t.forest, (c) => c === ForestClass.FOREST || c === 0),
  loose: polySel((t) => t.forest, (c) => c === ForestClass.LOOSE_FOREST || c === ForestClass.WOODY_PLANT || c === ForestClass.SCRUB),
  water: polySel((t) => t.water, (c) => c !== 3),
  buildings: polySel((t) => t.buildings),
  aeroPoly: (t: VectorTile): MaskSource[] => [
    { set: t.aeroways.runways, originX: t.originX, originZ: t.originZ },
    { set: t.aeroways.areas, originX: t.originX, originZ: t.originZ },
  ],
};

export interface GrassBlock {
  key: string;
  minX: number;
  minZ: number;
  phase: number;
  tiles: VectorTile[];
  cls: Uint8Array;
  ready: boolean;
  retryAt: number;
  lastUse: number;
  /** Time (s) when the block was first requested. */
  born: number;
  /** Built without vector data (plain meadow, terrain checks only); rebuilt when the tiles arrive. */
  provisional: boolean;
}

const BLOCK_PHASES = 12;
/** First of the two pavement phases (each rasterizes half of the block rows). */
const PAVE_PHASE = 10;

/** Exact airport pavement query (runways, taxiways, aprons) – wraps `engine.services.get('airports').surfaceHeightAt`. */
export interface PavementQuery {
  /** False while the terrain below (x, z) is not known yet (the query would answer 'no pavement' wrongly). */
  ready(x: number, z: number): boolean;
  at(x: number, z: number): boolean;
}
/** Seconds to wait for zoom-14 vector tiles before falling back to a plain meadow. */
const TILE_WAIT = 2.5;

/** True when the vector tiles covering the block are loaded (or known to be missing). */
export function blockCovered(b: GrassBlock, svc: VectorTileService): boolean {
  const S = GRASS_BLOCK, e = 1;
  const pts = [b.minX + S / 2, b.minZ + S / 2, b.minX + e, b.minZ + e, b.minX + S - e, b.minZ + e, b.minX + e, b.minZ + S - e, b.minX + S - e, b.minZ + S - e];
  for (let i = 0; i < 10; i += 2) {
    if (svc.tileAt(pts[i], pts[i + 1], 14)) continue;
    const [tx, ty] = worldToTile(pts[i], pts[i + 1], 14);
    if (!svc.isMissing(14, tx, ty)) return false;
  }
  return true;
}

/** Advance one phase of the block's class grid. Returns false while the vector tiles are not available yet. */
export function stepBlock(b: GrassBlock, svc: VectorTileService, now: number, pave?: PavementQuery | null): boolean {
  const ms = GRASS_MASK, S = GRASS_BLOCK;
  const px = S / ms; // metres per pixel
  const raster = (sel: Sel) => rasterizeMaskWorld(b.tiles, b.minX, b.minZ, b.minX + S, b.minZ + S, ms, sel);
  const has = (sel: Sel) => b.tiles.some((t) => sel(t).some((s) => s.set.polygonOffsets.length > 1));
  const paint = (sel: Sel, code: number, onlyEmpty = false) => {
    if (!has(sel)) return;
    const m = raster(sel);
    for (let i = 0; i < m.length; i++) if (m[i] && (!onlyEmpty || !b.cls[i])) b.cls[i] = code;
  };
  const clear = (m: Uint8Array) => { for (let i = 0; i < m.length; i++) if (m[i]) b.cls[i] = 0; };
  switch (b.phase) {
    case 0: {
      if (!blockCovered(b, svc)) {
        if (now - b.born > TILE_WAIT) {
          // no vector data (yet): plain meadow everywhere, the terrain query still rejects water / steep ground / altitude
          b.cls.fill(GrassClass.MEADOW);
          b.provisional = true;
          b.phase = PAVE_PHASE;
          return true;
        }
        b.retryAt = now + 0.5;
        return false;
      }
      b.tiles = svc.tilesInArea(b.minX, b.minZ, b.minX + S, b.minZ + S, 14);
      b.provisional = false;
      // the swisstopo basemap only outlines forest, water, farmland, parks...; every other open ground is meadow
      b.cls.fill(GrassClass.MEADOW);
      b.phase = 1;
      return true;
    }
    case 1: paint(SEL.lawn, GrassClass.LAWN); break;
    case 2: paint(SEL.wet, GrassClass.WET); break;
    case 3: paint(SEL.crop, GrassClass.CROP); break;
    case 4: paint(SEL.loose, GrassClass.UNDERGROWTH); break;
    case 5: paint(SEL.dense, GrassClass.FOREST); break;
    case 6: {
      // never on bare ground, water or built-up land
      for (const sel of [SEL.bare, SEL.water, SEL.urbanDense]) if (has(sel)) clear(raster(sel));
      break;
    }
    case 7: if (has(SEL.buildings)) clear(dilate(raster(SEL.buildings), ms, Math.ceil(1.2 / px))); break;
    case 8: {
      const roads: LineSource[] = b.tiles.map((t) => ({ set: t.roads, originX: t.originX, originZ: t.originZ, hw: (c: number) => roadHalfWidth(c) * 0.9 }));
      const rails: LineSource[] = b.tiles.map((t) => ({ set: t.rails, originX: t.originX, originZ: t.originZ, hw: () => RAIL_HALF_WIDTH }));
      const m = new Uint8Array(ms * ms);
      if (anyLines(b.tiles, (t) => [t.roads])) rasterizeStrips(roads, b.minX, b.minZ, S, ms, m);
      if (anyLines(b.tiles, (t) => [t.rails])) rasterizeStrips(rails, b.minX, b.minZ, S, ms, m);
      clear(m);
      break;
    }
    case 9: {
      // airport areas (runways, taxiways, aprons) with a safety margin, plus strips along the aeroway lines
      const m = new Uint8Array(ms * ms);
      if (anyPolygons(b.tiles, (t) => [t.aeroways.runways, t.aeroways.areas])) orInto(m, dilate(raster(SEL.aeroPoly), ms, Math.ceil(4 / px)));
      if (anyLines(b.tiles, (t) => [t.aeroways.lines])) {
        const src: LineSource[] = b.tiles.map((t) => ({ set: t.aeroways.lines, originX: t.originX, originZ: t.originZ, hw: (c: number) => aerowayLineHalfWidth(c) * 0.5 }));
        rasterizeStrips(src, b.minX, b.minZ, S, ms, m);
      }
      clear(m);
      break;
    }
    case PAVE_PHASE:
    case PAVE_PHASE + 1: {
      if (pave) {
        if (b.phase === PAVE_PHASE && !pave.ready(b.minX + S / 2, b.minZ + S / 2)) { b.retryAt = now + 0.5; return false; }
        const half = ms / 2, r0 = (b.phase - PAVE_PHASE) * half;
        const m = new Uint8Array(ms * ms);
        let any = false;
        for (let r = r0; r < r0 + half; r++) {
          for (let c = 0; c < ms; c++) {
            if (pave.at(b.minX + (c + 0.5) * px, b.minZ + (r + 0.5) * px)) { m[r * ms + c] = 1; any = true; }
          }
        }
        if (any) clear(dilate(m, ms, 1));
      }
      break;
    }
    default: break;
  }
  b.phase++;
  if (b.phase >= BLOCK_PHASES) b.ready = true;
  return true;
}

// ================================================================================================ GL field

interface GCell {
  key: string;
  lod: GrassLod;
  size: number;
  minX: number; minZ: number;
  ix: number; iz: number;
  ready: boolean;
  dead: boolean;
  want: boolean;
  gen: GrassCellGenerator | null;
  prio: number;
  retryAt: number;
  rebuildAt: number;
  tries: number;
  count: number;
  minY: number; maxY: number;
  vbo: WebGLBuffer | null;
  vaos: (WebGLVertexArrayObject | null)[];
  split: number;
  probeH: Float32Array;
  probeAt: number;
  lastUse: number;
}

export interface GrassStats { cells: number; ready: number; pending: number; blocks: number; instancesDrawn: number; drawCalls: number; trianglesDrawn: number }

export interface GrassOptions {
  enabled?: boolean;
  /** 0..1 multiplier on the tuft count (default 1). */
  density?: number;
  /** Outer fade-out distance of the far tuft set in metres (default 85). */
  distance?: number;
  /** Hard cap of drawn tufts per frame (default 60000). */
  maxInstances?: number;
  seed?: number;
}

/**
 * Distance bands (m, at the default distance 85 and on the ground) per tuft set: [in a, in b, out a, out b].
 * Neighbouring sets share the band edges, so the screen-door crossfade of one is the exact complement of the other.
 */
const BANDS: readonly (readonly [number, number, number, number])[] = [
  [-2, -1, 8.5, 12.5],
  [8.5, 12.5, 26, 34],
  [26, 34, 62, 85],
];
const BAND_DISTANCE = 85;
/** Above this height over ground (m) no grass is drawn; it thins out and shrinks between FADE_AGL[0] and FADE_AGL[1]. */
export const GRASS_FADE_AGL = [12, 55] as const;

interface TerrainColour { groundColorAt?: (x: number, z: number) => ArrayLike<number> | null }
interface AirportsLike { surfaceHeightAt?: (x: number, z: number) => number | null }

export class GrassField {
  enabled: boolean;
  density: number;
  distance: number;
  maxInstances: number;
  seed: number;

  private gl!: GL;
  private prog!: Program;
  private meshes: { vbo: WebGLBuffer; ibo: WebGLBuffer; indexCount: number }[] = [];
  private cells = new Map<string, GCell>();
  private blocks = new Map<string, GrassBlock>();
  private pending: GCell[] = [];
  private list: GCell[] = [];
  private lastRefresh = { x: NaN, y: NaN, z: NaN, frame: -999, radius: 0 };
  private probeCursor = 0;
  private radiusScale = 1;
  private aglFade = 1;
  private pave: PavementQuery | null = null;
  private colour: ((x: number, z: number) => ArrayLike<number> | null) | null = null;
  private _stats: GrassStats = { cells: 0, ready: 0, pending: 0, blocks: 0, instancesDrawn: 0, drawCalls: 0, trianglesDrawn: 0 };
  private vis: GCell[] = [];

  constructor(o: GrassOptions = {}) {
    this.enabled = o.enabled ?? true;
    this.density = o.density ?? 1;
    this.distance = o.distance ?? BAND_DISTANCE;
    this.maxInstances = o.maxInstances ?? 60000;
    this.seed = o.seed ?? 4711;
  }

  get stats(): Readonly<GrassStats> { return this._stats; }

  init(gl: GL) {
    this.gl = gl;
    this.prog = new Program(gl, GRASS_VS, GRASS_FS, { label: 'vegetation.grass' });
    for (const m of buildGrassMeshes()) {
      const vbo = gl.createBuffer()!, ibo = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, m.vertices, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.indices, gl.STATIC_DRAW);
      this.meshes.push({ vbo, ibo, indexCount: m.indices.length });
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  }

  dispose() {
    this.clear();
    const gl = this.gl;
    if (!gl) return;
    for (const m of this.meshes) { gl.deleteBuffer(m.vbo); gl.deleteBuffer(m.ibo); }
    this.meshes = [];
    this.prog?.dispose();
  }

  clear() {
    for (const c of this.list) this.freeCell(c);
    this.cells.clear(); this.list.length = 0; this.pending.length = 0; this.blocks.clear();
    this.lastRefresh.frame = -999;
  }

  private freeCell(c: GCell) {
    c.dead = true; c.gen = null; c.ready = false;
    if (c.vbo) this.gl.deleteBuffer(c.vbo);
    for (const v of c.vaos) if (v) this.gl.deleteVertexArray(v);
    c.vbo = null; c.vaos = [null, null];
  }

  // ------------------------------------------------------------------ streaming
  update(f: FrameState, svc: VectorTileService | null, budgetMs: number) {
    const s = this._stats;
    s.cells = this.list.length; s.pending = this.pending.length; s.blocks = this.blocks.size;
    const terrain = f.engine.terrain;
    if (!this.enabled || !svc || !terrain) return;
    const hag = f.camera.heightAboveGround;
    // fade the field out with altitude: fewer / nearer tufts when flying, nothing above ~300 m AGL
    this.aglFade = 1 - smoothstep(GRASS_FADE_AGL[0], GRASS_FADE_AGL[1], hag);
    this.radiusScale = this.aglFade <= 0.01 ? 0 : 1 - 0.4 * smoothstep(6, GRASS_FADE_AGL[1], hag);
    if (this.radiusScale <= 0.01) { this.pending.length = 0; return; }
    this.bindServices(f, terrain);
    const cam = f.camera.position;
    const lr = this.lastRefresh;
    if (f.frameIndex - lr.frame >= 10 || Math.hypot(cam[0] - lr.x, cam[2] - lr.z) > 6 || Math.abs(lr.radius - this.radiusScale) > 0.1) {
      this.refresh(f);
      lr.x = cam[0]; lr.y = cam[1]; lr.z = cam[2]; lr.frame = f.frameIndex; lr.radius = this.radiusScale;
    }
    const now = performance.now() / 1000;
    const end = performance.now() + budgetMs;
    while (performance.now() < end) {
      if (!this.advance(svc, terrain.heightAt.bind(terrain), now, f.frameIndex)) break;
    }
    this.probe(terrain.heightAt.bind(terrain), now);
    this.upgradeProvisional(svc, now);
    if (this.list.length > 260) this.evict(f.frameIndex);
  }

  /** Hooks to other systems (resolved lazily; all optional). */
  private bindServices(f: FrameState, terrain: object) {
    if (!this.pave) {
      const ap = f.engine.services.get('airports') as AirportsLike | undefined;
      if (ap?.surfaceHeightAt) {
        const t = terrain as { heightAt: (x: number, z: number) => number | null };
        this.pave = { ready: (x, z) => t.heightAt(x, z) !== null, at: (x, z) => ap.surfaceHeightAt!(x, z) !== null };
      }
    }
    if (!this.colour) {
      const tc = terrain as TerrainColour;
      if (typeof tc.groundColorAt === 'function') this.colour = (x, z) => tc.groundColorAt!(x, z);
    }
  }

  /** Band edge scale: the carpet contracts with height above ground and follows the `distance` option. */
  private bandScale() { return this.radiusScale * (this.distance / BAND_DISTANCE); }

  private refresh(f: FrameState) {
    const nowSec = performance.now() / 1000;
    const cam = f.camera.position;
    const k = this.bandScale();
    for (const c of this.list) c.want = false;
    this.pending.length = 0;
    for (let lod = 0 as GrassLod; lod < 3; lod++) {
      const S = GRASS_LOD[lod].cell;
      const band = BANDS[lod];
      const outer = band[3] * k, inner = band[0] * k;
      const R = outer + S;
      const ix0 = Math.floor((cam[0] - R) / S), ix1 = Math.floor((cam[0] + R) / S);
      const iz0 = Math.floor((cam[2] - R) / S), iz1 = Math.floor((cam[2] + R) / S);
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let ix = ix0; ix <= ix1; ix++) {
          const minX = ix * S, minZ = iz * S;
          const dx = Math.max(minX - cam[0], 0, cam[0] - minX - S), dz = Math.max(minZ - cam[2], 0, cam[2] - minZ - S);
          const dmin = Math.hypot(dx, dz);
          const fx = Math.max(Math.abs(cam[0] - minX), Math.abs(cam[0] - minX - S)), fz = Math.max(Math.abs(cam[2] - minZ), Math.abs(cam[2] - minZ - S));
          const dmax = Math.hypot(fx, fz);
          if (dmin > outer || (lod > 0 && dmax < inner)) continue;
          const key = `${lod}:${ix}:${iz}`;
          let c = this.cells.get(key);
          if (!c) {
            c = {
              key, lod, size: S, minX, minZ, ix, iz, ready: false, dead: false, want: true, gen: null, prio: 0, retryAt: 0, rebuildAt: Infinity, tries: 0, count: 0,
              minY: 0, maxY: 0, vbo: null, vaos: [null, null], split: 0, probeH: new Float32Array(3), probeAt: 0, lastUse: f.frameIndex,
            };
            this.cells.set(key, c); this.list.push(c);
          }
          c.want = true; c.lastUse = f.frameIndex;
          c.prio = dmin + lod * 6;
          if (!c.ready || c.gen || c.rebuildAt <= nowSec) this.pending.push(c);
        }
      }
    }
    this.pending.sort((a, b) => a.prio - b.prio);
  }

  private blockFor(c: GCell, frame: number): GrassBlock {
    const bx = Math.floor(c.minX / GRASS_BLOCK), bz = Math.floor(c.minZ / GRASS_BLOCK);
    const key = `${bx}:${bz}`;
    let b = this.blocks.get(key);
    if (!b) {
      b = { key, minX: bx * GRASS_BLOCK, minZ: bz * GRASS_BLOCK, phase: 0, tiles: [], cls: new Uint8Array(GRASS_MASK * GRASS_MASK), ready: false, retryAt: 0, lastUse: frame, born: performance.now() / 1000, provisional: false };
      this.blocks.set(key, b);
    }
    b.lastUse = frame;
    return b;
  }

  private advance(svc: VectorTileService, heightAt: (x: number, z: number) => number | null, now: number, frame: number): boolean {
    for (let i = 0; i < this.pending.length; i++) {
      const c = this.pending[i];
      if (c.dead || !c.want) { this.pending.splice(i--, 1); continue; }
      if (c.retryAt > now) continue;
      const b = this.blockFor(c, frame);
      if (!b.ready) {
        if (b.retryAt > now) continue;
        stepBlock(b, svc, now, this.pave);
        return true;
      }
      if (!c.gen) {
        c.gen = new GrassCellGenerator({
          minX: c.minX, minZ: c.minZ, size: c.size, cls: b.cls, clsMinX: b.minX, clsMinZ: b.minZ, clsSize: GRASS_BLOCK, clsMask: GRASS_MASK,
          lod: c.lod, seed: this.seed, heightAt, groundColor: this.colour ?? undefined,
        });
      }
      if (c.gen.step(700)) {
        this.finish(c, c.gen.result(), now);
        this.pending.splice(i, 1);
      }
      return true;
    }
    return false;
  }

  private finish(c: GCell, r: GrassResult, now: number) {
    const gl = this.gl;
    if (c.vbo) gl.deleteBuffer(c.vbo);
    for (let i = 0; i < c.vaos.length; i++) if (c.vaos[i]) { gl.deleteVertexArray(c.vaos[i]!); c.vaos[i] = null; }
    c.vbo = null;
    c.count = r.count;
    c.split = r.split;
    if (r.count) {
      c.vbo = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, c.vbo);
      gl.bufferData(gl.ARRAY_BUFFER, r.data, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
    }
    c.minY = r.minY; c.maxY = r.maxY;
    c.gen = null;
    c.ready = true;
    c.probeAt = now + 1 + Math.random();
    c.probeH.fill(NaN);
    // incomplete terrain: rebuild shortly (the terrain streams in finer data over time)
    // (the same for orthophoto colours that were not loaded yet: fewer retries, some places never get imagery)
    if ((r.incomplete > 0 && c.tries < 20) || (r.colourMissing > 0 && c.tries < 8)) { c.tries++; c.rebuildAt = now + 2; } else { c.rebuildAt = Infinity; if (r.incomplete === 0 && r.colourMissing === 0) c.tries = 0; }
  }

  private nextUpgrade = 0;
  /** Blocks built without vector data are rebuilt as soon as the tiles are there. */
  private upgradeProvisional(svc: VectorTileService, now: number) {
    if (now < this.nextUpgrade) return;
    this.nextUpgrade = now + 1.5;
    for (const b of this.blocks.values()) {
      if (!b.provisional || !b.ready || !blockCovered(b, svc)) continue;
      // tiles arrived: restart the block and flag its cells for regeneration
      b.phase = 0; b.ready = false; b.provisional = false; b.born = now; b.cls.fill(0); b.tiles = [];
      for (const c of this.list) {
        if (c.dead || Math.floor(c.minX / GRASS_BLOCK) * GRASS_BLOCK !== b.minX || Math.floor(c.minZ / GRASS_BLOCK) * GRASS_BLOCK !== b.minZ) continue;
        c.rebuildAt = now;
      }
    }
  }

  /** Detect improved terrain under ready cells and flag them for regeneration. */
  private probe(heightAt: (x: number, z: number) => number | null, now: number) {
    const n = this.list.length;
    for (let k = 0, checked = 0; k < n && checked < 3; k++) {
      this.probeCursor = (this.probeCursor + 1) % n;
      const c = this.list[this.probeCursor];
      if (!c.ready || c.dead || !c.want || c.gen || c.probeAt > now) continue;
      c.probeAt = now + 2 + Math.random();
      checked++;
      const S = c.size;
      const pts = [c.minX + S * 0.5, c.minZ + S * 0.5, c.minX + S * 0.2, c.minZ + S * 0.8, c.minX + S * 0.8, c.minZ + S * 0.3];
      for (let i = 0; i < 3; i++) {
        const h = heightAt(pts[i * 2], pts[i * 2 + 1]);
        if (h === null) continue;
        const old = c.probeH[i];
        if (Number.isNaN(old)) c.probeH[i] = h;
        else if (Math.abs(h - old) > 0.25) { c.rebuildAt = Math.min(c.rebuildAt, now); c.tries = 0; break; }
      }
    }
  }

  private evict(frame: number) {
    const cand = this.list.filter((c) => !c.want && frame - c.lastUse > 90).sort((a, b) => a.lastUse - b.lastUse);
    let excess = this.list.length - 260;
    for (const c of cand) {
      if (excess-- <= 0) break;
      this.freeCell(c); this.cells.delete(c.key);
    }
    this.list = this.list.filter((c) => !c.dead);
    this.probeCursor = 0;
    for (const [k, b] of this.blocks) if (frame - b.lastUse > 1500) this.blocks.delete(k);
  }

  // ------------------------------------------------------------------ rendering
  /** group 0 = grass tufts, 1 = ferns / undergrowth; instances are stored sorted by group. */
  private vaoFor(c: GCell, group: number): WebGLVertexArrayObject {
    const have = c.vaos[group];
    if (have) return have;
    const gl = this.gl, mesh = this.meshes[grassMeshIndex(group, c.lod)];
    const off = group === 0 ? 0 : c.split * GRASS_STRIDE;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE, 24);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, VERTEX_STRIDE, 32);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
    gl.bindBuffer(gl.ARRAY_BUFFER, c.vbo);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, GRASS_STRIDE, off); gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 4, gl.UNSIGNED_BYTE, true, GRASS_STRIDE, off + 16); gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6); gl.vertexAttribPointer(6, 4, gl.UNSIGNED_BYTE, true, GRASS_STRIDE, off + 20); gl.vertexAttribDivisor(6, 1);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    c.vaos[group] = vao;
    return vao;
  }

  render(f: FrameState) {
    const s = this._stats;
    s.instancesDrawn = 0; s.drawCalls = 0; s.trianglesDrawn = 0;
    if (!this.enabled || !this.prog || this.radiusScale <= 0.01) return;
    const gl = this.gl;
    const cam = f.camera.position, planes = f.camera.planes;
    const k = this.bandScale();
    const vis = this.vis;
    vis.length = 0;
    let ready = 0;
    for (const c of this.list) {
      if (!c.ready || c.dead) continue;
      ready++;
      if (!c.count || !c.vbo) continue;
      const S = c.size;
      const dx = Math.max(c.minX - cam[0], 0, cam[0] - c.minX - S), dz = Math.max(c.minZ - cam[2], 0, cam[2] - c.minZ - S);
      const d = Math.hypot(dx, dz);
      if (d > BANDS[c.lod][3] * k + 1) continue;
      if (!aabbInFrustum(planes, c.minX - cam[0], c.minY - 0.5 - cam[1], c.minZ - cam[2], c.minX + S - cam[0], c.maxY + 2 - cam[1], c.minZ + S - cam[2])) continue;
      c.prio = d;
      vis.push(c);
    }
    s.ready = ready;
    if (!vis.length) return;
    vis.sort((a, b) => a.lod - b.lod || a.prio - b.prio);
    const cull = gl.isEnabled(gl.CULL_FACE);
    if (cull) gl.disable(gl.CULL_FACE);
    const p = this.prog.use();
    const dens = Math.max(0.05, Math.min(1, this.density));
    const lOrigin = p.loc('u_origin');
    let budget = this.maxInstances;
    let curLod = -1;
    for (const c of vis) {
      if (c.count > budget) continue;
      budget -= c.count;
      if (c.lod !== curLod) {
        curLod = c.lod;
        const b = BANDS[c.lod];
        // the outermost set shrinks to nothing, the inner ones only dip a little while they cross-fade
        p.set4f('u_fade', b[0] < 0 ? -2 : b[0] * k, b[1] < 0 ? -1 : b[1] * k, b[2] * k, b[3] * k);
        p.set4f('u_g', c.lod === 2 ? 0 : 0.75, 0, dens, this.aglFade);
      }
      gl.uniform3f(lOrigin, c.minX + c.size / 2 - cam[0], -cam[1], c.minZ + c.size / 2 - cam[2]);
      for (let g = 0; g < 2; g++) {
        const n = g === 0 ? c.split : c.count - c.split;
        if (!n) continue;
        gl.bindVertexArray(this.vaoFor(c, g));
        const m = this.meshes[grassMeshIndex(g, c.lod)];
        gl.drawElementsInstanced(gl.TRIANGLES, m.indexCount, gl.UNSIGNED_SHORT, 0, n);
        s.drawCalls++; s.instancesDrawn += n; s.trianglesDrawn += (m.indexCount / 3) * n;
      }
    }
    gl.bindVertexArray(null);
    if (cull) gl.enable(gl.CULL_FACE);
  }
}
