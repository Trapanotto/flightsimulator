// Pure geometry helpers on the typed sets (no DOM, no network).
import type { PolygonSet } from './types';

/** Shoelace area (x,z) of ring [start,end) of interleaved coords. Exteriors are positive, holes negative. */
export function ringSignedArea(coords: ArrayLike<number>, start: number, end: number): number {
  let a = 0;
  for (let i = start, j = end - 1; i < end; j = i++) a += coords[2 * j] * coords[2 * i + 1] - coords[2 * i] * coords[2 * j + 1];
  return a / 2;
}

/** Area of polygon p (exterior minus holes), m^2. */
export function polygonArea(set: PolygonSet, p: number): number {
  let a = 0;
  for (let r = set.polygonOffsets[p]; r < set.polygonOffsets[p + 1]; r++) a += ringSignedArea(set.coords, set.ringOffsets[r], set.ringOffsets[r + 1]);
  return a;
}

/** Total area of all polygons in a set, m^2. */
export function polygonSetArea(set: PolygonSet): number {
  let a = 0;
  for (let p = 0; p < set.polygonOffsets.length - 1; p++) a += polygonArea(set, p);
  return a;
}

// Cached exterior-ring bounding boxes: [minX,minZ,maxX,maxZ] per polygon (tile-local).
const bboxCache = new WeakMap<PolygonSet, Float32Array>();
export function polygonBounds(set: PolygonSet): Float32Array {
  let b = bboxCache.get(set);
  if (b) return b;
  const np = set.polygonOffsets.length - 1;
  b = new Float32Array(np * 4);
  for (let p = 0; p < np; p++) {
    const r = set.polygonOffsets[p];
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let v = set.ringOffsets[r]; v < set.ringOffsets[r + 1]; v++) {
      const x = set.coords[2 * v], z = set.coords[2 * v + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    b[4 * p] = x0; b[4 * p + 1] = z0; b[4 * p + 2] = x1; b[4 * p + 3] = z1;
  }
  bboxCache.set(set, b);
  return b;
}

/** Even-odd test of tile-local point (lx,lz) against polygon p (holes respected). */
export function pointInPolygon(set: PolygonSet, p: number, lx: number, lz: number): boolean {
  const c = set.coords;
  let inside = false;
  for (let r = set.polygonOffsets[p]; r < set.polygonOffsets[p + 1]; r++) {
    const s = set.ringOffsets[r], e = set.ringOffsets[r + 1];
    for (let i = s, j = e - 1; i < e; j = i++) {
      const zi = c[2 * i + 1], zj = c[2 * j + 1];
      if (zi > lz !== zj > lz) {
        const xi = c[2 * i], xj = c[2 * j];
        if (lx < ((xj - xi) * (lz - zi)) / (zj - zi) + xi) inside = !inside;
      }
    }
  }
  return inside;
}

/**
 * Is the WORLD point (x,z) inside any polygon of `set`? `originX/Z` is the tile origin the set's coords are
 * relative to (tile.originX/originZ). `accept` optionally filters by class code.
 */
export function pointInPolygonSet(set: PolygonSet, originX: number, originZ: number, x: number, z: number, accept?: (cls: number) => boolean): boolean {
  const np = set.polygonOffsets.length - 1;
  if (np === 0) return false;
  const lx = x - originX, lz = z - originZ;
  const bb = polygonBounds(set);
  for (let p = 0; p < np; p++) {
    if (lx < bb[4 * p] || lx > bb[4 * p + 2] || lz < bb[4 * p + 1] || lz > bb[4 * p + 3]) continue;
    if (accept && !accept(set.classes[p])) continue;
    if (pointInPolygon(set, p, lx, lz)) return true;
  }
  return false;
}

// ---------------------------------------------------------------- polylines (interleaved x,z, any numeric array)

export function polylineLength(pts: ArrayLike<number>, startVertex = 0, endVertex = pts.length / 2): number {
  let len = 0;
  for (let i = startVertex + 1; i < endVertex; i++) len += Math.hypot(pts[2 * i] - pts[2 * i - 2], pts[2 * i + 1] - pts[2 * i - 1]);
  return len;
}

/** Cumulative distance per vertex (Float64Array of length n; first is 0). */
export function cumulativeLengths(pts: ArrayLike<number>): Float64Array {
  const n = pts.length / 2;
  const out = new Float64Array(n);
  for (let i = 1; i < n; i++) out[i] = out[i - 1] + Math.hypot(pts[2 * i] - pts[2 * i - 2], pts[2 * i + 1] - pts[2 * i - 1]);
  return out;
}

export interface PathSample { x: number; z: number; /** direction of travel, radians, atan2(dx, -dz): 0 = north, +pi/2 = east */ heading: number }

/**
 * Point at distance `d` (clamped to [0,length]) along the polyline. `cum` = optional precomputed cumulativeLengths.
 * Binary search; no allocation when `out` is given.
 */
export function pointAtDistance(pts: ArrayLike<number>, d: number, out: PathSample = { x: 0, z: 0, heading: 0 }, cum?: Float64Array): PathSample {
  const n = pts.length / 2;
  if (n === 0) return out;
  if (n === 1) { out.x = pts[0]; out.z = pts[1]; out.heading = 0; return out; }
  const c = cum ?? cumulativeLengths(pts);
  const total = c[n - 1];
  if (d <= 0) d = 0; else if (d > total) d = total;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= d) lo = m; else hi = m; }
  const seg = c[hi] - c[lo];
  const t = seg > 0 ? (d - c[lo]) / seg : 0;
  const dx = pts[2 * hi] - pts[2 * lo], dz = pts[2 * hi + 1] - pts[2 * lo + 1];
  out.x = pts[2 * lo] + dx * t;
  out.z = pts[2 * lo + 1] + dz * t;
  out.heading = Math.atan2(dx, -dz);
  return out;
}

/** Resample a polyline at constant spacing (first and last point kept). Returns interleaved Float64Array. */
export function resamplePolyline(pts: ArrayLike<number>, spacing: number): Float64Array {
  const n = pts.length / 2;
  if (n < 2 || !(spacing > 0)) return Float64Array.from(pts as ArrayLike<number>);
  const cum = cumulativeLengths(pts);
  const total = cum[n - 1];
  const count = Math.max(1, Math.round(total / spacing));
  const out = new Float64Array((count + 1) * 2);
  const s: PathSample = { x: 0, z: 0, heading: 0 };
  for (let i = 0; i <= count; i++) {
    pointAtDistance(pts, (total * i) / count, s, cum);
    out[2 * i] = s.x; out[2 * i + 1] = s.z;
  }
  return out;
}

/** Closest point on a polyline: returns distance along the path and the squared distance. */
export function closestOnPolyline(pts: ArrayLike<number>, x: number, z: number): { dist: number; d2: number; along: number } {
  const n = pts.length / 2;
  let best = Infinity, along = 0, acc = 0, bestAlong = 0;
  for (let i = 1; i < n; i++) {
    const ax = pts[2 * i - 2], az = pts[2 * i - 1], bx = pts[2 * i], bz = pts[2 * i + 1];
    const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
    let t = l2 > 0 ? ((x - ax) * dx + (z - az) * dz) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + t * dx - x, pz = az + t * dz - z, d2 = px * px + pz * pz;
    const seg = Math.sqrt(l2);
    if (d2 < best) { best = d2; bestAlong = acc + t * seg; }
    acc += seg;
  }
  along = bestAlong;
  return { dist: Math.sqrt(best), d2: best, along };
}
