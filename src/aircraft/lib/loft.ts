// Lofting: sweep cross-sections placed at stations along the Z axis (nose = −Z) into a
// smooth surface. Stations are interpolated with a cubic Hermite spline in z (Catmull-Rom
// tangents, adjustable tension) so the skin is C1-smooth with no overshoot along z.
import { MATERIALS, type Material, type MeshBuilder } from './meshBuilder';
import { resampleClosed, resampleOpen, type Profile } from './profiles';
import type { V2 } from './xform';

export interface LoftStation {
  /** Station position along Z (stations must be strictly increasing in z: nose first). */
  z: number;
  /** Cross-section in absolute X/Y (include offsets). Closed profiles: CCW starting at the top centre. */
  profile: Profile;
}

export type CapSpec =
  | { type: 'none' }
  | { type: 'flat' }
  /** Ogive-like point: radius scale 1 − t^power (power 2 = tangent-continuous), apex `length` beyond the station. */
  | { type: 'point'; length: number; segments?: number; power?: number }
  /** Elliptic dome of the given length. */
  | { type: 'round'; length: number; segments?: number };

export interface LoftOptions {
  /** Points per ring (default: point count of the first profile). */
  ring?: number;
  /** Ring subdivisions between consecutive stations (default 4). */
  segments?: number;
  /** 0 = Catmull-Rom (smooth), 1 = exactly piecewise linear (use for steps/kinks). */
  tension?: number;
  /** Cap at the first (lowest z) and last station. Default 'flat' for closed lofts. */
  start?: CapSpec;
  end?: CapSpec;
  /** Profiles are open curves (e.g. canopy glass): no wrap, no caps. */
  open?: boolean;
  /** Crease angle in degrees for normal smoothing (default 50). */
  smoothAngle?: number;
  /** Chunk name (for validation). */
  name?: string;
}

export interface LoftRing { z: number; pts: V2[] }

export interface LoftResult {
  rings: LoftRing[];
  triStart: number;
  triEnd: number;
  closed: boolean;
  /** Interpolated cross-section at z (clamped to the lofted range, caps excluded). */
  ringAt(z: number): V2[];
  /** Largest |x| on the right side (x ≥ 0 side) where the section at z crosses height y; null if none. */
  halfWidthAt(z: number, y: number): number | null;
  /** Highest / lowest y where the section at z crosses x; null if none. */
  topAt(z: number, x?: number): number | null;
  bottomAt(z: number, x?: number): number | null;
}

function hermite(p0: number, m0: number, p1: number, m1: number, h: number, t: number) {
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p0 + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * p1 + (t3 - t2) * h * m1;
}

/** Evaluate the interpolated rings of a station list (no geometry). */
export function loftRings(stations: LoftStation[], opts: LoftOptions = {}): LoftRing[] {
  if (stations.length < 2) throw new Error('loft: need at least 2 stations');
  const open = !!opts.open;
  const n = opts.ring ?? stations[0].profile.length;
  const prof = stations.map((s) => (s.profile.length === n ? s.profile : open ? resampleOpen(s.profile, n) : resampleClosed(s.profile, n)));
  for (let k = 1; k < stations.length; k++) if (!(stations[k].z > stations[k - 1].z)) throw new Error('loft: station z must increase');
  const segs = Math.max(1, opts.segments ?? 4);
  const tension = Math.min(1, Math.max(0, opts.tension ?? 0));
  const K = stations.length;
  const zs = stations.map((s) => s.z);
  // tangents d(xy)/dz per station & point
  const tang: V2[][] = [];
  for (let k = 0; k < K; k++) {
    const a = Math.max(0, k - 1), b = Math.min(K - 1, k + 1);
    const dz = zs[b] - zs[a];
    tang.push(prof[k].map((_, i) => [(prof[b][i][0] - prof[a][i][0]) / dz, (prof[b][i][1] - prof[a][i][1]) / dz] as V2));
  }
  const rings: LoftRing[] = [];
  for (let k = 0; k < K - 1; k++) {
    const h = zs[k + 1] - zs[k];
    for (let s = 0; s < segs; s++) {
      const t = s / segs;
      const pts = prof[k].map((p, i) => {
        const q = prof[k + 1][i];
        // blend Catmull-Rom tangents towards the segment secant (tension 1 = exactly piecewise linear)
        const sx = (q[0] - p[0]) / h, sy = (q[1] - p[1]) / h;
        const m0x = tang[k][i][0] + (sx - tang[k][i][0]) * tension, m0y = tang[k][i][1] + (sy - tang[k][i][1]) * tension;
        const m1x = tang[k + 1][i][0] + (sx - tang[k + 1][i][0]) * tension, m1y = tang[k + 1][i][1] + (sy - tang[k + 1][i][1]) * tension;
        return [hermite(p[0], m0x, q[0], m1x, h, t), hermite(p[1], m0y, q[1], m1y, h, t)] as V2;
      });
      rings.push({ z: zs[k] + h * t, pts });
    }
  }
  rings.push({ z: zs[K - 1], pts: prof[K - 1].map((p) => [p[0], p[1]] as V2) });
  return rings;
}

function capRings(base: LoftRing, cap: CapSpec, dir: 1 | -1): { rings: LoftRing[]; apex: [number, number, number] | null } {
  if (cap.type === 'none' || cap.type === 'flat') return { rings: [], apex: null };
  let cx = 0, cy = 0;
  for (const p of base.pts) { cx += p[0]; cy += p[1]; }
  cx /= base.pts.length; cy /= base.pts.length;
  const segs = Math.max(2, cap.segments ?? 6);
  const rings: LoftRing[] = [];
  for (let k = 1; k < segs; k++) {
    const t = k / segs;
    const s = cap.type === 'round' ? Math.sqrt(Math.max(0, 1 - t * t)) : 1 - Math.pow(t, cap.power ?? 2);
    rings.push({ z: base.z + dir * cap.length * t, pts: base.pts.map((p) => [cx + (p[0] - cx) * s, cy + (p[1] - cy) * s] as V2) });
  }
  return { rings, apex: [cx, cy, base.z + dir * cap.length] };
}

/** A break cut: rings from this z on (nearest generated ring) belong to `part`. */
export interface LoftCut { z: number; part: number; name?: string }

/**
 * Loft sections into `b` (current transform/material/part apply). Closed lofts with caps are registered as a closed chunk.
 * UVs are in metres: u = arc length around the ring from the top centre, v = z.
 *
 * `cuts` splits the skin into separately animated, individually CLOSED pieces (breakable structure): each cut z snaps to
 * the nearest ring, both neighbours share that ring exactly (no cracks), each side gets a cap with `cutMaterial`
 * (default torn structure) and normals are smoothed across the cut so the intact aircraft shows no seam.
 */
export function loft(b: MeshBuilder, stations: LoftStation[], opts: LoftOptions & { cuts?: LoftCut[]; cutMaterial?: Partial<Material>; capMaterial?: Partial<Material> } = {}): LoftResult {
  const open = !!opts.open;
  const body = loftRings(stations, opts);
  const startCap: CapSpec = open ? { type: 'none' } : opts.start ?? { type: 'flat' };
  const endCap: CapSpec = open ? { type: 'none' } : opts.end ?? { type: 'flat' };
  const sc = capRings(body[0], startCap, -1);
  const ec = capRings(body[body.length - 1], endCap, 1);
  const rings = [...sc.rings.reverse(), ...body, ...ec.rings];
  const off = sc.rings.length;
  const n = body[0].pts.length;
  const triStart = b.triangleCount;
  const cols = open ? n - 1 : n;
  const basePart = b.partIndex;

  // piece boundaries (ring indices) and parts
  const cuts = (opts.cuts ?? []).slice().sort((a, c) => a.z - c.z);
  const bounds: number[] = [0];
  const parts: number[] = [basePart];
  const names: string[] = [opts.name ?? 'loft'];
  for (const c of cuts) {
    let best = 1, bd = Infinity;
    for (let j = 1; j < body.length - 1; j++) { const d = Math.abs(body[j].z - c.z); if (d < bd) { bd = d; best = j; } }
    const ri = best + off;
    if (ri <= bounds[bounds.length - 1]) continue;
    bounds.push(ri); parts.push(c.part); names.push(c.name ?? `${opts.name ?? 'loft'}.${c.part}`);
  }
  bounds.push(rings.length - 1);

  const centroid = (r: LoftRing): [number, number, number] => {
    let cx = 0, cy = 0;
    for (const p of r.pts) { cx += p[0]; cy += p[1]; }
    return [cx / n, cy / n, r.z];
  };
  const fan = (ringIdx: number, row: number[], apex: [number, number, number], atStart: boolean, flat: boolean) => {
    const r = rings[ringIdx];
    const nz = atStart ? -1 : 1;
    let rowIds = row;
    let c: number;
    if (flat) {
      rowIds = [];
      for (let i = 0; i <= cols; i++) { const p = r.pts[i % n]; rowIds.push(b.vertex(p[0], p[1], r.z, 0, 0, nz, p[0], p[1])); }
      c = b.vertex(apex[0], apex[1], apex[2], 0, 0, nz, apex[0], apex[1]);
    } else c = b.vertex(apex[0], apex[1], apex[2], 0, 0, nz, 0, apex[2]);
    for (let i = 0; i < cols; i++) {
      if (atStart) b.tri(c, rowIds[i + 1], rowIds[i]);
      else b.tri(rowIds[i], rowIds[i + 1], c);
    }
  };
  const ringRow = (j: number) => {
    const r = rings[j];
    const row: number[] = [];
    let u = 0;
    for (let i = 0; i <= cols; i++) {
      const p = r.pts[i % n];
      if (i > 0) { const q = r.pts[(i - 1) % n]; u += Math.hypot(p[0] - q[0], p[1] - q[1]); }
      row.push(b.vertex(p[0], p[1], r.z, 0, 1, 0, u, r.z));
    }
    return row;
  };

  const pieceTris: [number, number][] = [];
  const savedMat = { ...b.material, color: [...b.material.color] as Material['color'] };
  for (let k = 0; k < parts.length; k++) {
    const t0 = b.triangleCount;
    b.setPart(parts[k]);
    const j0 = bounds[k], j1 = bounds[k + 1];
    const ids: number[][] = [];
    for (let j = j0; j <= j1; j++) ids.push(ringRow(j));
    for (let j = 0; j < ids.length - 1; j++) for (let i = 0; i < cols; i++) b.quad(ids[j][i], ids[j][i + 1], ids[j + 1][i + 1], ids[j + 1][i]);
    if (!open) {
      // start side
      if (k > 0) { b.setMaterial({ ...MATERIALS.torn(), ...opts.cutMaterial }); fan(j0, ids[0], centroid(rings[j0]), true, true); b.material = { ...savedMat, color: [...savedMat.color] as Material['color'] }; }
      else if (startCap.type === 'flat') { if (opts.capMaterial) b.setMaterial(opts.capMaterial); fan(j0, ids[0], centroid(rings[j0]), true, true); b.material = { ...savedMat, color: [...savedMat.color] as Material['color'] }; }
      else if (sc.apex) fan(j0, ids[0], sc.apex, true, false);
      // end side
      if (k < parts.length - 1) { b.setMaterial({ ...MATERIALS.torn(), ...opts.cutMaterial }); fan(j1, ids[ids.length - 1], centroid(rings[j1]), false, true); b.material = { ...savedMat, color: [...savedMat.color] as Material['color'] }; }
      else if (endCap.type === 'flat') { if (opts.capMaterial) b.setMaterial(opts.capMaterial); fan(j1, ids[ids.length - 1], centroid(rings[j1]), false, true); b.material = { ...savedMat, color: [...savedMat.color] as Material['color'] }; }
      else if (ec.apex) fan(j1, ids[ids.length - 1], ec.apex, false, false);
    }
    pieceTris.push([t0, b.triangleCount]);
  }
  b.setPart(basePart);
  b.computeNormals(opts.smoothAngle ?? 50, triStart, parts.length > 1);
  const closed = !open && startCap.type !== 'none' && endCap.type !== 'none';
  for (let k = 0; k < parts.length; k++) {
    const pieceClosed = !open && (k > 0 || startCap.type !== 'none') && (k < parts.length - 1 || endCap.type !== 'none');
    b.chunks.push({ name: names[k], triStart: pieceTris[k][0], triEnd: pieceTris[k][1], closed: pieceClosed });
  }
  return makeResult(body, triStart, b.triangleCount, closed);
}

function makeResult(body: LoftRing[], triStart: number, triEnd: number, closed: boolean): LoftResult {
  const ringAt = (z: number): V2[] => {
    if (z <= body[0].z) return body[0].pts;
    if (z >= body[body.length - 1].z) return body[body.length - 1].pts;
    let k = 0;
    while (k < body.length - 2 && body[k + 1].z < z) k++;
    const a = body[k], c = body[k + 1];
    const t = (z - a.z) / (c.z - a.z);
    return a.pts.map((p, i) => [p[0] + (c.pts[i][0] - p[0]) * t, p[1] + (c.pts[i][1] - p[1]) * t] as V2);
  };
  const crossings = (pts: V2[], axis: 0 | 1, value: number): number[] => {
    const o: number[] = [];
    const m = pts.length;
    for (let i = 0; i < m; i++) {
      const a = pts[i], c = pts[(i + 1) % m];
      const da = a[axis] - value, dc = c[axis] - value;
      if ((da <= 0 && dc > 0) || (da > 0 && dc <= 0)) {
        const t = da / (da - dc);
        o.push(a[1 - axis] + (c[1 - axis] - a[1 - axis]) * t);
      }
    }
    return o;
  };
  return {
    rings: body,
    triStart,
    triEnd,
    closed,
    ringAt,
    halfWidthAt: (z, y) => { const c = crossings(ringAt(z), 1, y); return c.length ? Math.max(...c) : null; },
    topAt: (z, x = 0) => { const c = crossings(ringAt(z), 0, x); return c.length ? Math.max(...c) : null; },
    bottomAt: (z, x = 0) => { const c = crossings(ringAt(z), 0, x); return c.length ? Math.min(...c) : null; },
  };
}
