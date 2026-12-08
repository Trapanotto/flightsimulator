// Deterministic, resumable tree placement for one world cell (pure logic, no GL, no time source).
//
// Trees live on a global jittered grid of "slots" (SLOT metres). Every slot owns a deterministic random
// stream seeded by its integer coordinates, so any cell size / ring sees the SAME trees; coarser rings
// keep only the slots whose first random number is below `keep` (nested subsets, area compensated by scale).
import { smoothstep } from '../../core/math';
import { altitudeDensity, pickBroadleaf, pickSpecies, SP, SPECIES_COUNT } from './species';

export const SLOT = 7;
/** Survival probability of a tree slot in settlements. */
export const URBAN_DENSE_KEEP = 0.04, URBAN_DENSE_KEEP_SINGLE = 0.3;
export const URBAN_RES_KEEP = 0.2, URBAN_RES_KEEP_SINGLE = 0.5;
export const INSTANCE_STRIDE = 20; // bytes: float x,y,z,yaw + u8 scale,colourVar,rnd,species
export const MIN_SCALE = 0.4, MAX_SCALE = 1.5; // must match the vertex shader
/** cos(45 deg): steeper terrain gets no trees. */
export const SLOPE_REJECT_NY = 0.7071;
export const SLOPE_THIN_NY = 0.8192; // cos(35 deg)

export function hash32(x: number, z: number, s: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}
const U = 1 / 4294967296;
const rndS = (x: number, z: number, k: number, seed: number) => hash32(x, z, k * 1013 + 7 + seed * 7919) * U;

/** Smooth value noise 0..1 on a lattice of `cell` metres (stand-level variation). */
export function standNoise(x: number, z: number, cell: number): number {
  const fx = x / cell, fz = z / cell;
  const ix = Math.floor(fx), iz = Math.floor(fz);
  let tx = fx - ix, tz = fz - iz;
  tx = tx * tx * (3 - 2 * tx); tz = tz * tz * (3 - 2 * tz);
  const a = hash32(ix, iz, 99) * U, b = hash32(ix + 1, iz, 99) * U, c = hash32(ix, iz + 1, 99) * U, d = hash32(ix + 1, iz + 1, 99) * U;
  return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
}

export type HeightFn = (x: number, z: number) => number | null;
export type NormalFn = (x: number, z: number, out: Float64Array) => Float64Array | null;

export interface GenParams {
  minX: number;
  minZ: number;
  size: number;
  /** Mask resolution (masks are maskSize*maskSize, row 0 = north/minZ, see vector/raster.ts). */
  maskSize: number;
  dense: Uint8Array | null;
  loose: Uint8Array | null;
  shrub: Uint8Array | null;
  water: Uint8Array | null;
  /** Hard exclusion (buildings, roads, rails, airport strips): no tree at all. */
  reject?: Uint8Array | null;
  /** Industrial / commercial / campus land: nearly treeless. */
  urbanDense?: Uint8Array | null;
  /** Residential land and the neighbourhood of buildings: clearly thinned. */
  urbanRes?: Uint8Array | null;
  seed: number;
  /** Fraction (0..1) of slots kept (nested across rings; includes the global density option). */
  keep: number;
  heightAt: HeightFn;
  normalAt: NormalFn | null;
  /** World x,z pairs of explicitly mapped single trees (landcover_pt). */
  extra?: ArrayLike<number> | null;
}

export interface CellResult {
  count: number;
  /** count * INSTANCE_STRIDE bytes, sorted by species. */
  data: ArrayBuffer;
  /** Instance index where each species starts; length SPECIES_COUNT+1. */
  start: Uint32Array;
  minY: number;
  maxY: number;
  /** Candidates dropped because no terrain height was available yet. */
  incomplete: number;
}

export class CellGenerator {
  private readonly p: GenParams;
  private readonly sx0: number;
  private readonly sz0: number;
  private readonly nx: number;
  private readonly total: number;
  private readonly extraCount: number;
  private idx = 0;
  private cap = 256;
  private fl = new Float32Array(this.cap * 4);
  private u8 = new Uint8Array(this.cap * 4);
  private n = 0;
  private minY = Infinity;
  private maxY = -Infinity;
  private incomplete = 0;
  private readonly nrm = new Float64Array(3);
  readonly cx: number;
  readonly cz: number;

  constructor(p: GenParams) {
    this.p = p;
    this.sx0 = Math.floor(p.minX / SLOT);
    this.sz0 = Math.floor(p.minZ / SLOT);
    this.nx = Math.ceil((p.minX + p.size) / SLOT) - this.sx0;
    const nz = Math.ceil((p.minZ + p.size) / SLOT) - this.sz0;
    this.extraCount = p.extra ? Math.floor(p.extra.length / 2) : 0;
    this.total = this.nx * nz + this.extraCount;
    this.cx = p.minX + p.size / 2;
    this.cz = p.minZ + p.size / 2;
  }

  get done() { return this.idx >= this.total; }
  get progress() { return this.total ? this.idx / this.total : 1; }

  /** Process up to `n` candidates; returns true when finished. */
  step(n: number): boolean {
    const end = Math.min(this.total, this.idx + n);
    const slots = this.total - this.extraCount;
    while (this.idx < end) {
      const i = this.idx++;
      if (i < slots) {
        const sx = this.sx0 + (i % this.nx), sz = this.sz0 + ((i / this.nx) | 0);
        this.slot(sx, sz);
      } else {
        const e = i - slots, ex = this.p.extra![e * 2], ez = this.p.extra![e * 2 + 1];
        this.single(ex, ez);
      }
    }
    return this.done;
  }

  private slot(sx: number, sz: number) {
    const p = this.p;
    if (rndS(sx, sz, 0, p.seed) >= p.keep) return;
    const px = (sx + 0.1 + 0.8 * rndS(sx, sz, 1, p.seed)) * SLOT, pz = (sz + 0.1 + 0.8 * rndS(sx, sz, 2, p.seed)) * SLOT;
    if (px < p.minX || px >= p.minX + p.size || pz < p.minZ || pz >= p.minZ + p.size) return;
    this.place(px, pz, sx, sz, false);
  }

  private single(x: number, z: number) {
    const p = this.p;
    if (x < p.minX || x >= p.minX + p.size || z < p.minZ || z >= p.minZ + p.size) return;
    const sx = Math.floor(x * 4), sz = Math.floor(z * 4); // hash seed from the position itself
    if (rndS(sx, sz, 0, p.seed) >= p.keep) return;
    this.place(x, z, sx, sz, true);
  }

  private place(px: number, pz: number, sx: number, sz: number, single: boolean) {
    const p = this.p;
    const ms = p.maskSize;
    const col = Math.min(ms - 1, Math.max(0, Math.floor(((px - p.minX) / p.size) * ms)));
    const row = Math.min(ms - 1, Math.max(0, Math.floor(((pz - p.minZ) / p.size) * ms)));
    const mi = row * ms + col;
    if (p.water && p.water[mi]) return;
    if (p.reject && p.reject[mi]) return;
    // settlements: keep only a thin sample of the forest-class slots (gardens, street trees); mapped single trees stay likelier
    if (p.urbanDense && p.urbanDense[mi]) { if (rndS(sx, sz, 11, p.seed) >= (single ? URBAN_DENSE_KEEP_SINGLE : URBAN_DENSE_KEEP)) return; }
    else if (p.urbanRes && p.urbanRes[mi]) { if (rndS(sx, sz, 11, p.seed) >= (single ? URBAN_RES_KEEP_SINGLE : URBAN_RES_KEEP)) return; }
    let cls = 0; // 1 dense forest, 2 loose forest, 3 shrub
    if (p.dense && p.dense[mi]) cls = 1;
    else if (p.loose && p.loose[mi]) cls = 2;
    else if (p.shrub && p.shrub[mi]) cls = 3;
    if (single) {
      if (cls === 1 || cls === 2) return; // already covered by forest placement
    } else if (cls === 0) return;
    if (cls === 2 && rndS(sx, sz, 3, p.seed) >= 0.5) return;
    if (cls === 3 && rndS(sx, sz, 3, p.seed) >= 0.7) return;

    const y = p.heightAt(px, pz);
    if (y === null) { this.incomplete++; return; }
    const n1 = standNoise(px, pz, 140);
    const effAlt = y + (n1 - 0.5) * 350;
    if (rndS(sx, sz, 4, p.seed) >= altitudeDensity(y + (n1 - 0.5) * 200, cls === 3)) return;
    if (p.normalAt) {
      const nn = p.normalAt(px, pz, this.nrm);
      if (nn) {
        const ny = nn[1];
        if (ny < SLOPE_REJECT_NY) return;
        if (ny < SLOPE_THIN_NY && rndS(sx, sz, 5, p.seed) >= (ny - SLOPE_REJECT_NY) / (SLOPE_THIN_NY - SLOPE_REJECT_NY)) return;
      }
    }
    let sp = cls === 3 ? SP.SCRUB : single && rndS(sx, sz, 6, p.seed) < 0.15 ? SP.SCRUB : pickSpecies(effAlt, rndS(sx, sz, 6, p.seed));
    if (sp === SP.BROADLEAF) {
      // settlement / avenue trees (linden, maple, ...) in towns and for mapped single trees, forest mix elsewhere
      const urban = single || !!(p.urbanDense && p.urbanDense[mi]) || !!(p.urbanRes && p.urbanRes[mi]);
      sp = pickBroadleaf(effAlt, urban, rndS(sx, sz, 12, p.seed));
    }
    const mul = (0.75 + 0.5 * rndS(sx, sz, 7, p.seed)) * (1 - 0.4 * smoothstep(1600, 2300, y));
    const sByte = Math.max(0, Math.min(255, Math.round(((mul - MIN_SCALE) / (MAX_SCALE - MIN_SCALE)) * 255)));
    this.push(px - this.cx, y, pz - this.cz, rndS(sx, sz, 8, p.seed) * Math.PI * 2, sByte, (rndS(sx, sz, 9, p.seed) * 255) | 0, (rndS(sx, sz, 10, p.seed) * 255) | 0, sp);
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
  }

  private push(x: number, y: number, z: number, yaw: number, a: number, b: number, c: number, sp: number) {
    if (this.n >= this.cap) {
      this.cap *= 2;
      const f = new Float32Array(this.cap * 4); f.set(this.fl); this.fl = f;
      const u = new Uint8Array(this.cap * 4); u.set(this.u8); this.u8 = u;
    }
    const i = this.n++;
    this.fl[i * 4] = x; this.fl[i * 4 + 1] = y; this.fl[i * 4 + 2] = z; this.fl[i * 4 + 3] = yaw;
    this.u8[i * 4] = a; this.u8[i * 4 + 1] = b; this.u8[i * 4 + 2] = c; this.u8[i * 4 + 3] = sp;
  }

  /** Sort by species into the final interleaved buffer. Call once `done`. */
  result(): CellResult {
    const n = this.n;
    const counts = new Uint32Array(SPECIES_COUNT);
    for (let i = 0; i < n; i++) counts[this.u8[i * 4 + 3]]++;
    const start = new Uint32Array(SPECIES_COUNT + 1);
    for (let s = 0; s < SPECIES_COUNT; s++) start[s + 1] = start[s] + counts[s];
    const next = start.slice(0, SPECIES_COUNT);
    const data = new ArrayBuffer(n * INSTANCE_STRIDE);
    const f = new Float32Array(data), b = new Uint8Array(data);
    for (let i = 0; i < n; i++) {
      const o = next[this.u8[i * 4 + 3]]++;
      const fo = o * 5, bo = o * INSTANCE_STRIDE + 16;
      f[fo] = this.fl[i * 4]; f[fo + 1] = this.fl[i * 4 + 1]; f[fo + 2] = this.fl[i * 4 + 2]; f[fo + 3] = this.fl[i * 4 + 3];
      b[bo] = this.u8[i * 4]; b[bo + 1] = this.u8[i * 4 + 1]; b[bo + 2] = this.u8[i * 4 + 2]; b[bo + 3] = this.u8[i * 4 + 3];
    }
    return { count: n, data, start, minY: n ? this.minY : 0, maxY: n ? this.maxY : 0, incomplete: this.incomplete };
  }
}

/** Five terrain probe points (centre + 4 quarter points) of a cell, as x,z pairs. */
export function probePoints(minX: number, minZ: number, size: number, out = new Float64Array(10)): Float64Array {
  const q = size * 0.25;
  const cx = minX + size / 2, cz = minZ + size / 2;
  out[0] = cx; out[1] = cz;
  out[2] = cx - q; out[3] = cz - q; out[4] = cx + q; out[5] = cz - q;
  out[6] = cx - q; out[7] = cz + q; out[8] = cx + q; out[9] = cz + q;
  return out;
}

/**
 * Re-snap instances [from, from+n) of a result buffer to the (possibly improved) terrain height.
 * Returns the next index to process; updates [minY,maxY] through `range`.
 */
export function resnapInstances(data: ArrayBuffer, count: number, cx: number, cz: number, heightAt: HeightFn, from: number, n: number, range: { minY: number; maxY: number }): number {
  const f = new Float32Array(data);
  const end = Math.min(count, from + n);
  for (let i = from; i < end; i++) {
    const o = i * 5;
    const y = heightAt(cx + f[o], cz + f[o + 2]);
    if (y !== null) {
      f[o + 1] = y;
      if (y < range.minY) range.minY = y;
      if (y > range.maxY) range.maxY = y;
    }
  }
  return end;
}
