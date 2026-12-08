// Small 2D geometry helpers for airport layouts (pure, node-testable). Plan coordinates are world (x east, z south);
// heading 0 = north, clockwise, direction vector of heading h = (sin h, -cos h).
import type { Runway } from './data';

export type P2 = [number, number];

export const dirOfHeading = (h: number): P2 => [Math.sin(h), -Math.cos(h)];
export function headingOf(dx: number, dz: number): number {
  let h = Math.atan2(dx, -dz);
  if (h < 0) h += 2 * Math.PI;
  return h;
}

/** Deterministic pseudo random 0..1 from an integer seed (mulberry32 style, one step). */
export function rnd(seed: number): number {
  let t = (Math.imul(seed | 0, 0x9e3779b1) + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Runway-aligned frame: `at(s, l)` = point s metres from end 0 along the runway, l metres to the LEFT of the 0->1 direction. */
export class RunwayFrame {
  readonly ux: number; readonly uz: number;   // along
  readonly lx: number; readonly lz: number;   // left
  readonly heading: number;
  readonly ox: number; readonly oz: number;
  constructor(readonly rw: Runway) {
    const a = rw.ends[0].position, b = rw.ends[1].position;
    this.ox = a[0]; this.oz = a[2];
    this.ux = (b[0] - a[0]) / rw.length; this.uz = (b[2] - a[2]) / rw.length;
    this.lx = this.uz; this.lz = -this.ux;
    this.heading = headingOf(this.ux, this.uz);
  }
  get L() { return this.rw.length; }
  get W() { return this.rw.width; }
  at(s: number, l: number): P2 { return [this.ox + this.ux * s + this.lx * l, this.oz + this.uz * s + this.lz * l]; }
  /** Inverse: world point -> [s, l]. */
  to(x: number, z: number): P2 {
    const dx = x - this.ox, dz = z - this.oz;
    return [dx * this.ux + dz * this.uz, dx * this.lx + dz * this.lz];
  }
  /** Heading of a direction given in frame axes (along, left). */
  headingOfDir(ds: number, dl: number): number {
    return headingOf(this.ux * ds + this.lx * dl, this.uz * ds + this.lz * dl);
  }
}

export const pathLength = (pts: P2[]): number => {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return s;
};

/** Rounds the corners of a polyline with circular fillets (radius is reduced where the legs are short). */
export function smoothPath(pts: P2[], radius: number, arcStepDeg = 8): P2[] {
  if (pts.length < 3) return pts.map((p) => [p[0], p[1]] as P2);
  const out: P2[] = [[pts[0][0], pts[0][1]]];
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1], p1 = pts[i], p2 = pts[i + 1];
    const ax = p0[0] - p1[0], az = p0[1] - p1[1], bx = p2[0] - p1[0], bz = p2[1] - p1[1];
    const la = Math.hypot(ax, az), lb = Math.hypot(bx, bz);
    if (la < 1e-6 || lb < 1e-6) continue;
    const ua: P2 = [ax / la, az / la], ub: P2 = [bx / lb, bz / lb];
    const cosT = Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1]));
    const theta = Math.acos(cosT);                  // interior angle between the legs
    if (theta > Math.PI - 0.02 || theta < 0.02) { out.push([p1[0], p1[1]]); continue; }
    const half = theta / 2;
    // tangent length t = r / tan(half); limited by 45 % of each leg (the neighbours also round)
    const maxT = Math.min(la, lb) * (i === 1 || i === pts.length - 2 ? 0.9 : 0.45);
    let r = radius;
    let t = r / Math.tan(half);
    if (t > maxT) { t = maxT; r = t * Math.tan(half); }
    const t0: P2 = [p1[0] + ua[0] * t, p1[1] + ua[1] * t];
    const t1: P2 = [p1[0] + ub[0] * t, p1[1] + ub[1] * t];
    // arc centre on the bisector
    let bx2 = ua[0] + ub[0], bz2 = ua[1] + ub[1];
    const bl = Math.hypot(bx2, bz2) || 1;
    bx2 /= bl; bz2 /= bl;
    const dc = r / Math.sin(half);
    const c: P2 = [p1[0] + bx2 * dc, p1[1] + bz2 * dc];
    const a0 = Math.atan2(t0[1] - c[1], t0[0] - c[0]);
    let a1 = Math.atan2(t1[1] - c[1], t1[0] - c[0]);
    let da = a1 - a0;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    a1 = a0 + da;
    const n = Math.max(2, Math.ceil(Math.abs(da) / ((arcStepDeg * Math.PI) / 180)));
    for (let k = 0; k <= n; k++) {
      const a = a0 + (da * k) / n;
      out.push([c[0] + Math.cos(a) * r, c[1] + Math.sin(a) * r]);
    }
  }
  out.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);
  return out;
}

export interface Resampled { p: P2[]; s: number[]; total: number }
/** Resamples a polyline so that consecutive points are at most `step` metres apart (keeps all original vertices). */
export function resamplePath(pts: P2[], step: number): Resampled {
  const p: P2[] = [[pts[0][0], pts[0][1]]];
  const s: number[] = [0];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      p.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      s.push(acc + len * t);
    }
    acc += len;
  }
  return { p, s, total: acc };
}

/** Point + unit tangent at arc length `s` of a resampled path. */
export function pathAt(r: Resampled, s: number): { p: P2; d: P2 } {
  const sc = Math.max(0, Math.min(r.total, s));
  let i = 1;
  while (i < r.s.length - 1 && r.s[i] < sc) i++;
  const a = r.p[i - 1], b = r.p[i];
  const seg = Math.max(1e-6, r.s[i] - r.s[i - 1]);
  const t = (sc - r.s[i - 1]) / seg;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const dl = Math.hypot(dx, dz) || 1;
  return { p: [a[0] + dx * t, a[1] + dz * t], d: [dx / dl, dz / dl] };
}

/** Oriented rectangle: centre, heading of its long axis, length along heading, width across. Corners CCW-ish (x,z). */
export interface OBB { cx: number; cz: number; heading: number; len: number; wid: number }
export function obbCorners(o: OBB): P2[] {
  const [fx, fz] = dirOfHeading(o.heading);
  const rx = -fz, rz = fx;                          // 90 degrees to the right in the x/z plane
  const hl = o.len / 2, hw = o.wid / 2;
  return [
    [o.cx + fx * hl + rx * hw, o.cz + fz * hl + rz * hw],
    [o.cx + fx * hl - rx * hw, o.cz + fz * hl - rz * hw],
    [o.cx - fx * hl - rx * hw, o.cz - fz * hl - rz * hw],
    [o.cx - fx * hl + rx * hw, o.cz - fz * hl + rz * hw],
  ];
}
/** Separating axis test for two oriented rectangles, with an extra `margin` (m) added to both half extents. */
export function obbOverlap(a: OBB, b: OBB, margin = 0): boolean {
  const axes: P2[] = [dirOfHeading(a.heading), dirOfHeading(a.heading + Math.PI / 2), dirOfHeading(b.heading), dirOfHeading(b.heading + Math.PI / 2)];
  const ca = obbCorners({ ...a, len: a.len + 2 * margin, wid: a.wid + 2 * margin });
  const cb = obbCorners({ ...b, len: b.len + 2 * margin, wid: b.wid + 2 * margin });
  for (const [ax, az] of axes) {
    let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
    for (const c of ca) { const d = c[0] * ax + c[1] * az; if (d < amin) amin = d; if (d > amax) amax = d; }
    for (const c of cb) { const d = c[0] * ax + c[1] * az; if (d < bmin) bmin = d; if (d > bmax) bmax = d; }
    if (amax < bmin || bmax < amin) return false;
  }
  return true;
}

/** Distance from point to segment ab. */
export function distPointSeg(px: number, pz: number, a: P2, b: P2): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const l2 = dx * dx + dz * dz;
  const t = l2 < 1e-9 ? 0 : Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / l2));
  return Math.hypot(px - (a[0] + dx * t), pz - (a[1] + dz * t));
}
