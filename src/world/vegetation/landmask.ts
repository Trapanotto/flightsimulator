// Mask helpers for the vegetation placement (pure, no GL): thick polyline rasterisation and mask dilation.
// Mask layout is the one of vector/raster.ts: mask[row * size + col], row 0 = north (minZ), col 0 = west (minX).
import { AerowayClass, LandcoverClass, LanduseClass, RoadClass, type LineSet, type VectorTile } from '../vector';

/** Half width (m) of the strip kept free of trees / grass along a road class; 0 = ignore (footpaths). */
export function roadHalfWidth(cls: number): number {
  switch (cls) {
    case RoadClass.MOTORWAY: return 9;
    case RoadClass.TRUNK: return 7.5;
    case RoadClass.PRIMARY: return 6;
    case RoadClass.SECONDARY: return 5;
    case RoadClass.TERTIARY: return 4;
    case RoadClass.MINOR: return 3.2;
    case RoadClass.SERVICE: return 2.4;
    case RoadClass.TRACK: return 1.8;
    default: return 0;
  }
}
export const RAIL_HALF_WIDTH = 3.6;

/** Strip half width (m) around aeroway lines (runway centre lines are long & wide: keep the runway strip clear). */
export function aerowayLineHalfWidth(cls: number): number {
  switch (cls) {
    case AerowayClass.RUNWAY: return 110;
    case AerowayClass.TAXIWAY: return 45;
    case AerowayClass.APRON: return 40;
    case AerowayClass.HELIPAD: return 30;
    default: return 25;
  }
}

/** Landuse polygons that are built-up and (almost) tree-free: industrial, commercial, retail, parking, hospital, campuses, railway yards. */
export const URBAN_DENSE = (c: number) =>
  c === LanduseClass.INDUSTRIAL || c === LanduseClass.COMMERCIAL || c === LanduseClass.RETAIL || c === LanduseClass.PARKING ||
  c === LanduseClass.HOSPITAL || c === LanduseClass.SCHOOL || c === LanduseClass.COLLEGE || c === LanduseClass.UNIVERSITY ||
  c === LanduseClass.RAILWAY || c === LanduseClass.QUARRY;
/** Residential land: gardens and street trees, clearly thinned compared to forest. */
export const URBAN_RES = (c: number) => c === LanduseClass.RESIDENTIAL;
/** Landuse polygons that are lawns / parks (grass allowed). */
export const LANDUSE_LAWN = (c: number) =>
  c === LanduseClass.RESIDENTIAL || c === LanduseClass.PARK || c === LanduseClass.CEMETERY || c === LanduseClass.RECREATION ||
  c === LanduseClass.CAMP_SITE || c === LanduseClass.ZOO || c === LanduseClass.PITCH || c === LanduseClass.SPORTS;
/** Landcover that never carries grass or trees. */
export const LANDCOVER_BARE = (c: number) =>
  c === LandcoverClass.ROCK || c === LandcoverClass.SCREE || c === LandcoverClass.ICE || c === LandcoverClass.SAND;

export type LineSource = { set: LineSet; originX: number; originZ: number; hw: (cls: number, flags: number) => number };

/** Rasterise polylines as strips of class dependent half width (metres). Covered = 255. */
export function rasterizeStrips(sources: LineSource[], minX: number, minZ: number, size: number, ms: number, out: Uint8Array): Uint8Array {
  const k = ms / size; // px per metre
  const maxX = minX + size, maxZ = minZ + size;
  for (const src of sources) {
    const { set } = src;
    const c = set.coords;
    const nl = set.lineOffsets.length - 1;
    for (let l = 0; l < nl; l++) {
      const flags = set.flags[l] ?? 0;
      if (flags & 3) continue; // tunnels (1) and bridges (2) do not cut the trees below / above them
      const hwm = src.hw(set.classes[l], flags);
      if (hwm <= 0) continue;
      const hw = Math.max(hwm * k, 0.75);
      const s = set.lineOffsets[l], e = set.lineOffsets[l + 1];
      let ax = src.originX + c[2 * s], az = src.originZ + c[2 * s + 1];
      for (let i = s + 1; i < e; i++) {
        const bx = src.originX + c[2 * i], bz = src.originZ + c[2 * i + 1];
        if (Math.max(ax, bx) + hwm < minX || Math.min(ax, bx) - hwm > maxX || Math.max(az, bz) + hwm < minZ || Math.min(az, bz) - hwm > maxZ) { ax = bx; az = bz; continue; }
        const x0 = (ax - minX) * k, y0 = (az - minZ) * k, x1 = (bx - minX) * k, y1 = (bz - minZ) * k;
        const c0 = Math.max(0, Math.floor(Math.min(x0, x1) - hw)), c1 = Math.min(ms - 1, Math.ceil(Math.max(x0, x1) + hw));
        const r0 = Math.max(0, Math.floor(Math.min(y0, y1) - hw)), r1 = Math.min(ms - 1, Math.ceil(Math.max(y0, y1) + hw));
        const dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy;
        const h2 = hw * hw;
        for (let r = r0; r <= r1; r++) {
          for (let cc = c0; cc <= c1; cc++) {
            const px = cc + 0.5 - x0, py = r + 0.5 - y0;
            let t = l2 > 1e-9 ? (px * dx + py * dy) / l2 : 0;
            t = t < 0 ? 0 : t > 1 ? 1 : t;
            const ex = px - dx * t, ey = py - dy * t;
            if (ex * ex + ey * ey <= h2) out[r * ms + cc] = 255;
          }
        }
        ax = bx; az = bz;
      }
    }
  }
  return out;
}

/** Square dilation by `radius` pixels (separable running sums, O(n)). Returns a new mask (255 / 0). */
export function dilate(mask: Uint8Array, ms: number, radius: number): Uint8Array {
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return mask.slice();
  const tmp = new Uint8Array(ms * ms), out = new Uint8Array(ms * ms);
  const pre = new Int32Array(ms + 1);
  for (let y = 0; y < ms; y++) {
    pre[0] = 0;
    for (let x = 0; x < ms; x++) pre[x + 1] = pre[x] + (mask[y * ms + x] ? 1 : 0);
    for (let x = 0; x < ms; x++) {
      const a = Math.max(0, x - r), b = Math.min(ms, x + r + 1);
      tmp[y * ms + x] = pre[b] - pre[a] > 0 ? 255 : 0;
    }
  }
  for (let x = 0; x < ms; x++) {
    pre[0] = 0;
    for (let y = 0; y < ms; y++) pre[y + 1] = pre[y] + (tmp[y * ms + x] ? 1 : 0);
    for (let y = 0; y < ms; y++) {
      const a = Math.max(0, y - r), b = Math.min(ms, y + r + 1);
      out[y * ms + x] = pre[b] - pre[a] > 0 ? 255 : 0;
    }
  }
  return out;
}

/** Union (max) of `src` into `dst`. */
export function orInto(dst: Uint8Array, src: Uint8Array): Uint8Array {
  for (let i = 0; i < dst.length; i++) if (src[i]) dst[i] = 255;
  return dst;
}

/** True when any of the tiles has data in the given polygon / line set picks (cheap pre-check to skip rasterisation). */
export function anyPolygons(tiles: VectorTile[], pick: (t: VectorTile) => { polygonOffsets: ArrayLike<number> }[]): boolean {
  for (const t of tiles) for (const s of pick(t)) if (s.polygonOffsets.length > 1) return true;
  return false;
}
export function anyLines(tiles: VectorTile[], pick: (t: VectorTile) => LineSet[]): boolean {
  for (const t of tiles) for (const s of pick(t)) if (s.lineOffsets.length > 1) return true;
  return false;
}
