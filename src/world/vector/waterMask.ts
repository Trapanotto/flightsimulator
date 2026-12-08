// Water masks for the terrain, rasterised from the swisstopo vector water polygons (the same data the map shows).
//
// One mask covers one GEOGRAPHIC terrain tile (lon/lat rectangle) in its own texture space:
//   u = (lon - west) / (east - west)  (0 west .. 1 east), v = (lat - south) / (north - south)  (0 south .. 1 north),
//   texel (col, row) centre = ((col + 0.5) / size, (row + 0.5) / size), row 0 = SOUTH edge (upload without flip).
// RGBA8 per texel:
//   R = water coverage 0..255 (2x2 supersampled -> anti-aliased shoreline under linear filtering)
//   G = 255 where vector data is known (some loaded tile's footprint covers the texel), 0 = unknown
//   B = distance to the shore for water texels: 255 * sqrt(min(d, SHORE_DIST_MAX) / SHORE_DIST_MAX); 0 on land/unknown
//   A = 255
// Fine tiles (z14) take precedence over coarse ones (z12) wherever their footprint is loaded.
// Pure (no GL); `VectorWaterMaskProvider` adapts a VectorTileService for the terrain system.
import { wgs84ToWorld } from '../../core/geo';
import { WaterClass } from './classes';
import { pointInPolygonSet } from './geom';
import { rasterizeSources, type MaskSource } from './raster';
import type { VectorTileService } from './service';
import type { PolygonSet, VectorTile } from './types';

/** Geographic rectangle in degrees (same shape as the terrain's GeoRect). */
export interface GeoBounds { west: number; south: number; east: number; north: number }

/** Shore distance (m) at which the B channel saturates. */
export const SHORE_DIST_MAX = 160;

export interface WaterMaskInfo {
  /** Fraction (0..1) of texels with known vector data. */
  known: number;
  /** Fraction (0..1) of texels known from FINE tiles. */
  fine: number;
  /** At least one texel (partly) water. */
  anyWater: boolean;
  /** Every texel is known and fully water. */
  allWater: boolean;
}

// ------------------------------------------------------------------ geo tile <-> world mapping
/**
 * World (x, z) <-> tile (u, v) for a geographic tile. The projection is smooth, so the tile is modelled as a
 * bilinear patch over its 4 exactly projected corners; the inverse is solved with Newton iterations.
 * Residual error vs. the exact projection is well below a mask texel at every terrain level (see tests).
 */
export class GeoTileMapper {
  private x0: number; private z0: number;
  private ax: number; private az: number;
  private bx: number; private bz: number;
  private cx: number; private cz: number;
  /** Tile size in metres along u (west-east) and v (south-north). */
  readonly widthM: number;
  readonly heightM: number;
  /** World AABB of the tile. */
  readonly minX: number; readonly minZ: number; readonly maxX: number; readonly maxZ: number;
  u = 0;
  v = 0;

  constructor(b: GeoBounds) {
    const p00 = wgs84ToWorld(b.west, b.south, 0), p10 = wgs84ToWorld(b.east, b.south, 0);
    const p01 = wgs84ToWorld(b.west, b.north, 0), p11 = wgs84ToWorld(b.east, b.north, 0);
    this.x0 = p00[0]; this.z0 = p00[2];
    this.ax = p10[0] - p00[0]; this.az = p10[2] - p00[2];
    this.bx = p01[0] - p00[0]; this.bz = p01[2] - p00[2];
    this.cx = p11[0] - p10[0] - p01[0] + p00[0]; this.cz = p11[2] - p10[2] - p01[2] + p00[2];
    this.widthM = 0.5 * (Math.hypot(this.ax, this.az) + Math.hypot(p11[0] - p01[0], p11[2] - p01[2]));
    this.heightM = 0.5 * (Math.hypot(this.bx, this.bz) + Math.hypot(p11[0] - p10[0], p11[2] - p10[2]));
    this.minX = Math.min(p00[0], p10[0], p01[0], p11[0]); this.maxX = Math.max(p00[0], p10[0], p01[0], p11[0]);
    this.minZ = Math.min(p00[2], p10[2], p01[2], p11[2]); this.maxZ = Math.max(p00[2], p10[2], p01[2], p11[2]);
  }

  /** Tile (u, v) -> world; writes out[0] = x, out[1] = z. */
  toWorld(u: number, v: number, out: Float64Array | number[]) {
    out[0] = this.x0 + this.ax * u + this.bx * v + this.cx * u * v;
    out[1] = this.z0 + this.az * u + this.bz * v + this.cz * u * v;
    return out;
  }

  /** World (x, z) -> tile (u, v) in `this.u`, `this.v` (extrapolates outside the tile). */
  toUv(x: number, z: number) {
    const rx = x - this.x0, rz = z - this.z0;
    const ax = this.ax, az = this.az, bx = this.bx, bz = this.bz, cx = this.cx, cz = this.cz;
    const det = ax * bz - az * bx;
    let u = (rx * bz - rz * bx) / det, v = (ax * rz - az * rx) / det;
    for (let i = 0; i < 2; i++) {
      const fx = ax * u + bx * v + cx * u * v - rx, fz = az * u + bz * v + cz * u * v - rz;
      const j11 = ax + cx * v, j21 = az + cz * v, j12 = bx + cx * u, j22 = bz + cz * u;
      const d = j11 * j22 - j12 * j21;
      if (d === 0) break;
      u -= (fx * j22 - fz * j12) / d;
      v -= (j11 * fz - j21 * fx) / d;
    }
    this.u = u; this.v = v;
  }
}

// ------------------------------------------------------------------ scratch memory (reused between builds)
interface Scratch {
  p1: number;
  knownF: Uint8Array; knownC: Uint8Array;
  waterF: Uint8Array; waterC: Uint8Array;
  cov: Uint8Array; known: Uint8Array; inside: Uint8Array;
  dist: Float32Array;
}
const scratchBySize = new Map<number, Scratch>();
function scratchFor(p1: number, SS: number): Scratch {
  const key = p1 * 8 + SS;
  let s = scratchBySize.get(key);
  if (!s) {
    if (scratchBySize.size > 6) scratchBySize.clear();
    const ps = p1 * SS;
    s = {
      p1,
      knownF: new Uint8Array(p1 * p1), knownC: new Uint8Array(p1 * p1),
      waterF: new Uint8Array(ps * ps), waterC: new Uint8Array(ps * ps),
      cov: new Uint8Array(p1 * p1), known: new Uint8Array(p1 * p1), inside: new Uint8Array(p1 * p1),
      dist: new Float32Array(p1 * p1),
    };
    scratchBySize.set(key, s);
  }
  return s;
}
let coordScratch = new Float32Array(4096);
function coordBuffer(n: number) {
  if (coordScratch.length < n) coordScratch = new Float32Array(Math.max(n, coordScratch.length * 2));
  return coordScratch;
}

const notPool = (c: number) => c !== WaterClass.POOL;

/** Transform a tile-local polygon set into raster pixel space (padded, scaled). Returns a view-backed set. */
function toPixelSet(set: PolygonSet, ox: number, oz: number, map: GeoTileMapper, scale: number, offset: number): PolygonSet {
  const c = set.coords;
  const n = c.length >> 1;
  const out = coordBuffer(n * 2).subarray(0, n * 2);
  for (let i = 0; i < n; i++) {
    map.toUv(ox + c[2 * i], oz + c[2 * i + 1]);
    out[2 * i] = map.u * scale + offset;
    out[2 * i + 1] = map.v * scale + offset;
  }
  return { coords: out, ringOffsets: set.ringOffsets, polygonOffsets: set.polygonOffsets, classes: set.classes };
}

/** Footprint quads of the given tiles as one polygon set in raster pixel space. */
function footprintSet(tiles: VectorTile[], map: GeoTileMapper, scale: number, offset: number): PolygonSet {
  const coords = new Float32Array(tiles.length * 8);
  const ringOffsets = new Uint32Array(tiles.length + 1), polygonOffsets = new Uint32Array(tiles.length + 1);
  tiles.forEach((t, k) => {
    for (let q = 0; q < 4; q++) {
      map.toUv(t.corners[2 * q], t.corners[2 * q + 1]);
      coords[k * 8 + 2 * q] = map.u * scale + offset;
      coords[k * 8 + 2 * q + 1] = map.v * scale + offset;
    }
    ringOffsets[k + 1] = (k + 1) * 4;
    polygonOffsets[k + 1] = k + 1;
  });
  return { coords, ringOffsets, polygonOffsets, classes: new Uint8Array(tiles.length) };
}

/** Rasterise the water polygons of `tiles` into `out` (cleared lazily). Returns false when nothing touched the raster. */
function rasterWater(tiles: VectorTile[], map: GeoTileMapper, scale: number, offset: number, size: number, out: Uint8Array): boolean {
  let cleared = false;
  for (const t of tiles) {
    const w = t.water;
    const np = w.polygonOffsets.length - 1;
    if (np < 1) continue;
    let anyAccepted = false;
    for (let p = 0; p < np; p++) if (notPool(w.classes[p])) { anyAccepted = true; break; }
    if (!anyAccepted) continue;
    const set = toPixelSet(w, t.originX, t.originZ, map, scale, offset);
    // whole set outside the raster -> skip
    const c = set.coords;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < c.length; i += 2) {
      const x = c[i], y = c[i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 < 0 || y1 < 0 || x0 > size || y0 > size) continue;
    if (!cleared) { out.fill(0); cleared = true; }
    const src: MaskSource = { set, originX: 0, originZ: 0, accept: notPool };
    rasterizeSources([src], 0, 0, size, size, size, out);
  }
  return cleared;
}

/**
 * Two-pass chamfer distance from every texel with `inside[i] != 0` to the nearest texel without (n x n grid).
 * `sx`, `sy`: texel size along x (columns) and y (rows) -> the result is in those units (default texels).
 */
export function chamferDistance(inside: Uint8Array, n: number, out: Float32Array, sx = 1, sy = 1) {
  const DX = sx, DY = sy, DD = Math.hypot(sx, sy), INF = 1e9;
  for (let i = 0; i < n * n; i++) out[i] = inside[i] ? INF : 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x;
    let d = out[i];
    if (d === 0) continue;
    if (x > 0) d = Math.min(d, out[i - 1] + DX);
    if (y > 0) {
      d = Math.min(d, out[i - n] + DY);
      if (x > 0) d = Math.min(d, out[i - n - 1] + DD);
      if (x < n - 1) d = Math.min(d, out[i - n + 1] + DD);
    }
    out[i] = d;
  }
  for (let y = n - 1; y >= 0; y--) for (let x = n - 1; x >= 0; x--) {
    const i = y * n + x;
    let d = out[i];
    if (d === 0) continue;
    if (x < n - 1) d = Math.min(d, out[i + 1] + DX);
    if (y < n - 1) {
      d = Math.min(d, out[i + n] + DY);
      if (x < n - 1) d = Math.min(d, out[i + n + 1] + DD);
      if (x > 0) d = Math.min(d, out[i + n - 1] + DD);
    }
    out[i] = d;
  }
  return out;
}

/**
 * Rasterise the water mask of one geographic tile (layout: see file header) into `out` (size*size*4 bytes).
 * `fine` / `coarse`: loaded vector tiles near the tile (fine wins where its footprint is loaded).
 * `SS`: supersampling per axis of the coverage channel (2 = anti-aliased shoreline; 1 for far, coarse tiles).
 */
export function buildWaterMask(fine: VectorTile[], coarse: VectorTile[], bounds: GeoBounds, size: number, out: Uint8Array, mapper?: GeoTileMapper, SS = 2): WaterMaskInfo {
  const map = mapper ?? new GeoTileMapper(bounds);
  const tw = map.widthM / size, th = map.heightM / size;
  const texelM = Math.min(tw, th);
  // margin so that the shore distance near the tile edge sees land just outside the tile
  const M = Math.min(size >> 3, Math.ceil(SHORE_DIST_MAX / Math.max(texelM, 1e-3)) + 2);
  const p1 = size + 2 * M, ps = p1 * SS;
  const s = scratchFor(p1, SS);
  s.knownF.fill(0); s.knownC.fill(0);

  if (fine.length) rasterizeSources([{ set: footprintSet(fine, map, size, M), originX: 0, originZ: 0 }], 0, 0, p1, p1, p1, s.knownF);
  let fineAll = true;
  for (let i = 0; i < p1 * p1; i++) if (!s.knownF[i]) { fineAll = false; break; }
  const useCoarse = !fineAll && coarse.length > 0;
  if (useCoarse) rasterizeSources([{ set: footprintSet(coarse, map, size, M), originX: 0, originZ: 0 }], 0, 0, p1, p1, p1, s.knownC);

  const hasF = rasterWater(fine, map, size * SS, M * SS, ps, s.waterF);
  const hasC = useCoarse && rasterWater(coarse, map, size * SS, M * SS, ps, s.waterC);

  // combine + downsample
  const cov = s.cov, known = s.known, inside = s.inside;
  const norm = 1 / (SS * SS);
  let land = false, wet = false;
  for (let y = 0; y < p1; y++) for (let x = 0; x < p1; x++) {
    const i = y * p1 + x;
    let src: Uint8Array | null = null, k = 0;
    if (s.knownF[i]) { k = 1; if (hasF) src = s.waterF; }
    else if (useCoarse && s.knownC[i]) { k = 1; if (hasC) src = s.waterC; }
    known[i] = k;
    let v = 0;
    if (src) {
      let sum = 0;
      for (let sy = 0; sy < SS; sy++) {
        const row = (y * SS + sy) * ps + x * SS;
        for (let sx = 0; sx < SS; sx++) sum += src[row + sx];
      }
      v = Math.round(sum * norm);
    }
    cov[i] = v;
    // shore distance: unknown texels count as "no land seen"
    const ins = v >= 128 || !k ? 1 : 0;
    inside[i] = ins;
    if (k) { if (ins) wet = true; else land = true; }
  }
  // shore distance in metres (only needed when there is both water and land)
  const dist = wet && land ? chamferDistance(inside, p1, s.dist, tw, th) : null;

  let nKnown = 0, nFine = 0, anyWater = false, allWater = true;
  for (let r = 0; r < size; r++) {
    const pr = (r + M) * p1 + M;
    for (let c = 0; c < size; c++) {
      const i = pr + c, o = (r * size + c) * 4;
      const k = known[i];
      const w = cov[i];
      out[o] = w;
      out[o + 1] = k ? 255 : 0;
      if (k && w >= 128) {
        const dm = dist ? Math.min(SHORE_DIST_MAX, Math.max(0, dist[i] - 0.5 * texelM)) : SHORE_DIST_MAX;
        out[o + 2] = Math.round(255 * Math.sqrt(dm / SHORE_DIST_MAX));
      } else out[o + 2] = 0;
      out[o + 3] = 255;
      if (k) nKnown++;
      if (s.knownF[i]) nFine++;
      if (w > 0) anyWater = true;
      if (!k || w < 255) allWater = false;
    }
  }
  const n = size * size;
  return { known: nKnown / n, fine: nFine / n, anyWater, allWater };
}

/** Decode the B channel back to metres (for tests / CPU users). */
export const decodeShoreDistance = (b: number) => (b / 255) ** 2 * SHORE_DIST_MAX;

// ------------------------------------------------------------------ provider for the terrain system
interface LoadLog { v: number; minX: number; minZ: number; maxX: number; maxZ: number }
const LOG_SIZE = 512;

export interface VectorWaterMaskOptions {
  fineZoom?: number;
  coarseZoom?: number;
  /** Radius (m) around the camera for which coarse tiles are requested to complete far masks. Default 32 km. */
  coarseRadius?: number;
  /** Priority offset (m) of coarse coverage requests behind the camera-near fine tiles. Default 20 km. */
  coarsePrioOffset?: number;
}

/**
 * Water masks + point queries from a VectorTileService. Implements the terrain's `WaterMaskProvider` contract
 * structurally (terrain/terrainSystem.ts) so the vector module does not depend on the terrain module.
 */
export class VectorWaterMaskProvider {
  /** Changes whenever a vector tile finished loading. */
  version = 0;
  readonly fineZoom: number;
  readonly coarseZoom: number;
  coarseRadius: number;
  private prioOffset: number;
  private log: LoadLog[] = [];
  private logHead = 0;
  private unsub: () => void;
  private lastReq = -Infinity;
  private lastReqX = NaN;
  private lastReqZ = NaN;
  private last: VectorTile | null = null;

  constructor(private svc: VectorTileService, opts: VectorWaterMaskOptions = {}) {
    this.fineZoom = opts.fineZoom ?? 14;
    this.coarseZoom = opts.coarseZoom ?? 12;
    this.coarseRadius = opts.coarseRadius ?? 32_000;
    this.prioOffset = opts.coarsePrioOffset ?? 20_000;
    this.unsub = svc.onTileLoaded((t) => this.onLoaded(t));
  }

  private onLoaded(t: VectorTile) {
    if (t.z !== this.fineZoom && t.z !== this.coarseZoom) return;
    this.version++;
    const e = { v: this.version, ...t.bounds };
    if (this.log.length < LOG_SIZE) this.log.push(e);
    else { this.log[this.logHead] = e; this.logHead = (this.logHead + 1) % LOG_SIZE; }
    this.last = null;
  }

  /** True when a tile intersecting the world rectangle loaded after `version` (conservative). */
  changedSince(version: number, minX: number, minZ: number, maxX: number, maxZ: number): boolean {
    if (version >= this.version) return false;
    let oldest = Infinity;
    for (const e of this.log) {
      if (e.v < oldest) oldest = e.v;
      if (e.v > version && e.maxX >= minX && e.minX <= maxX && e.maxZ >= minZ && e.minZ <= maxZ) return true;
    }
    // history overflowed past `version`: cannot tell
    return this.log.length >= LOG_SIZE && oldest > version + 1;
  }

  /** Build the mask of a geographic tile (see buildWaterMask); small (far) masks skip supersampling. */
  build(bounds: GeoBounds, size: number, out: Uint8Array): WaterMaskInfo {
    const map = new GeoTileMapper(bounds);
    const pad = Math.min(map.maxX - map.minX, SHORE_DIST_MAX * 1.5);
    const x0 = map.minX - pad, x1 = map.maxX + pad, z0 = map.minZ - pad, z1 = map.maxZ + pad;
    const fine = this.svc.tilesInArea(x0, z0, x1, z1, this.fineZoom);
    const coarse = this.svc.tilesInArea(x0, z0, x1, z1, this.coarseZoom);
    return buildWaterMask(fine, coarse, bounds, size, out, map, size >= 256 ? 2 : 1);
  }

  /** Water at a world point from the same polygons as the masks: true/false, null when no data is loaded. */
  isWater(x: number, z: number): boolean | null {
    let t = this.last;
    if (!t || !insideQuad(t.corners, x, z)) {
      t = this.svc.tileAt(x, z, this.fineZoom) ?? this.svc.tileAt(x, z, this.coarseZoom);
      // a fine tile must really contain the point (tileAt picks by mercator index, corners are exact)
      this.last = t;
    }
    if (!t) return null;
    return pointInPolygonSet(t.water, t.originX, t.originZ, x, z, notPool);
  }

  /** Keep coarse coverage around the camera requested (cheap; throttled internally). */
  update(camX: number, camZ: number, nowMs: number) {
    if (nowMs - this.lastReq < 2000 && Math.hypot(camX - this.lastReqX, camZ - this.lastReqZ) < 2000) return;
    this.lastReq = nowMs; this.lastReqX = camX; this.lastReqZ = camZ;
    const r = this.coarseRadius;
    this.svc.requestArea(camX - r, camZ - r, camX + r, camZ + r, this.coarseZoom, this.prioOffset);
  }

  dispose() { this.unsub(); }
}

function insideQuad(c: Float64Array, x: number, z: number): boolean {
  let pos = 0, neg = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) & 3;
    const cr = (c[2 * j] - c[2 * i]) * (z - c[2 * i + 1]) - (c[2 * j + 1] - c[2 * i + 1]) * (x - c[2 * i]);
    if (cr > 0) pos++; else if (cr < 0) neg++;
  }
  return pos === 0 || neg === 0;
}
