// Airbus A320-200 – fuselage geometry core (section table, skin parametrisation, double-wall shell with
// door/window openings) and the walkable interior (flight deck shells, cabin furnishing, doors, stairs).
//
// Body frame: +X right, +Y up, −Z nose; origin = CG (25 % MAC) on the fuselage centre (centre of the upper
// circular arc of the constant section). Cabin floor at y = FLOOR. See a320.ts for the exterior assembly.
//
// Skin parametrisation: a ring parameter ψ (0 = top centre, increasing = counter-clockwise seen from behind,
// i.e. towards the LEFT side first). Above the cabin floor the ring is sampled at v·θL(z) (v ∈ [−1, 1],
// θL = angle where the INNER lining meets the floor), below the floor at θL + w·(2π − 2θL). The outer skin
// and the inner lining share these columns, so openings (doors, exits, windows) are exact grid rectangles and
// the jambs/reveals connect both walls without cracks.
import {
  bakeFigure, cylinder, earClip, extrudeOutline, LIVERY_CARPET, LIVERY_FABRIC, MATERIALS, MeshBuilder, PASSENGER_POSE, passengerFigure,
  PILOT_FIGURE, plate, SEATED_POSE, tube,
  type Material, type RGB, type V2, type V3, type WalkSurface,
} from '../lib';
import { EMISSIVE_CABIN, EMISSIVE_SIGN, emissiveForNits, PHOTOMETRY } from '../render/emission';

export const FLOOR = -0.65;
export const Z_NOSE = -17.3;
export const Z_TAIL = 20.27;
/** Wall thickness outer skin → cabin lining (m). */
export const SKIN_T = 0.12;
/** Inner lining range: forward (behind the instrument panel) and aft pressure bulkhead. */
export const Z_LINING0 = -16.0;
export const Z_LINING1 = 15.95;
/** Fuselage break stations (nose|fwd, fwd|centre, centre|aft, aft|tail cone). */
export const CUTS = [-13.55, -4.2, 3.4, 16.05] as const;
/** Cockpit rear wall (door) station. */
export const Z_FD_WALL = -13.6;

// ---------------------------------------------------------------- section table
// z, half width, top y, bottom y, y of max width, upper / lower superellipse exponent
const N0 = Z_NOSE;
const ST: [number, number, number, number, number, number, number][] = [
  [N0 + 0.0, 0.0, -0.55, -0.55, -0.55, 2.0, 2.0],
  [N0 + 0.04, 0.26, -0.33, -0.78, -0.56, 2.0, 2.0],
  [N0 + 0.15, 0.5, -0.15, -0.98, -0.56, 2.0, 2.0],
  [N0 + 0.35, 0.74, 0.0, -1.2, -0.55, 2.05, 2.0],
  [N0 + 0.7, 1.0, 0.13, -1.45, -0.52, 2.15, 2.0],
  [N0 + 1.1, 1.22, 0.24, -1.65, -0.47, 2.25, 2.0],
  [N0 + 1.5, 1.4, 0.35, -1.8, -0.42, 2.3, 2.0],
  [N0 + 1.85, 1.53, 0.62, -1.9, -0.37, 2.3, 2.0],
  [N0 + 2.2, 1.64, 0.92, -1.98, -0.31, 2.25, 2.0],
  [N0 + 2.7, 1.76, 1.25, -2.05, -0.24, 2.15, 2.0],
  [N0 + 3.3, 1.86, 1.53, -2.1, -0.16, 2.1, 2.0],
  [N0 + 4.0, 1.93, 1.76, -2.14, -0.08, 2.05, 2.0],
  [N0 + 4.8, 1.965, 1.91, -2.16, -0.03, 2.0, 2.0],
  [N0 + 5.7, 1.975, 1.97, -2.165, 0.0, 2.0, 2.0],
  [N0 + 6.6, 1.975, 1.975, -2.165, 0.0, 2.0, 2.0],
  [0.0, 1.975, 1.975, -2.165, 0.0, 2.0, 2.0],
  [9.0, 1.975, 1.975, -2.165, 0.0, 2.0, 2.0],
  [11.0, 1.975, 1.975, -1.97, 0.0, 2.0, 2.0],
  [12.0, 1.97, 1.97, -1.8, 0.0, 2.0, 2.0],
  [13.0, 1.95, 1.96, -1.58, 0.02, 2.0, 2.0],
  [14.0, 1.91, 1.94, -1.36, 0.05, 2.0, 2.0],
  [15.0, 1.84, 1.9, -1.14, 0.08, 2.0, 2.0],
  [16.0, 1.74, 1.82, -0.92, 0.12, 2.0, 2.0],
  [17.0, 1.58, 1.71, -0.7, 0.17, 2.0, 2.0],
  [18.0, 1.36, 1.56, -0.46, 0.23, 2.0, 2.0],
  [19.0, 1.06, 1.36, -0.2, 0.31, 2.0, 2.0],
  [19.7, 0.76, 1.16, 0.0, 0.38, 2.0, 2.0],
  [Z_TAIL, 0.32, 0.86, 0.24, 0.53, 2.0, 2.0],
];

/** Monotone cubic (Fritsch–Carlson) interpolant. */
function pchip(xs: number[], ys: number[]) {
  const n = xs.length;
  const h: number[] = [], d: number[] = [];
  for (let i = 0; i < n - 1; i++) { h.push(xs[i + 1] - xs[i]); d.push((ys[i + 1] - ys[i]) / h[i]); }
  const m: number[] = new Array(n).fill(0);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) m[i] = 0;
    else { const w1 = 2 * h[i] + h[i - 1], w2 = h[i] + 2 * h[i - 1]; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
  }
  return (x: number) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let k = 0;
    while (k < n - 2 && xs[k + 1] < x) k++;
    const t = (x - xs[k]) / h[k], t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[k] + (t3 - 2 * t2 + t) * h[k] * m[k] + (-2 * t3 + 3 * t2) * ys[k + 1] + (t3 - t2) * h[k] * m[k + 1];
  };
}
const ZS = ST.map((s) => s[0]);
const F = [1, 2, 3, 4, 5, 6].map((k) => pchip(ZS, ST.map((s) => s[k])));

export interface Section { hw: number; top: number; bot: number; yw: number; nT: number; nB: number }
export function section(z: number): Section {
  // nose tip: half width ~ sqrt(dz) for a blunt radome
  const s = { hw: F[0](z), top: F[1](z), bot: F[2](z), yw: F[3](z), nT: F[4](z), nB: F[5](z) };
  return s;
}

/** Skin point for ring parameter ψ at station z, wall inset (m, 0 = outer skin, SKIN_T = lining). */
export function surf(z: number, psi: number, inset = 0, out: V3 = [0, 0, 0]): V3 {
  const s = section(z);
  const w = Math.max(0, s.hw - inset);
  const top = Math.max(s.yw, s.top - inset), bot = Math.min(s.yw, s.bot + inset);
  const c = -Math.sin(psi), sn = Math.cos(psi);
  const e = sn >= 0 ? s.nT : s.nB;
  const h = sn >= 0 ? top - s.yw : s.yw - bot;
  out[0] = w * Math.sign(c) * Math.pow(Math.abs(c), 2 / e);
  out[1] = s.yw + h * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / e);
  out[2] = z;
  return out;
}

/** ψ (left side, 0..π) where the wall at `inset` crosses height y; null if it does not. */
export function psiAtY(z: number, y: number, inset = 0): number | null {
  const s = section(z);
  const top = s.top - inset, bot = s.bot + inset;
  if (y >= s.yw) {
    const h = top - s.yw;
    if (h <= 1e-6 || y > top) return null;
    return Math.acos(Math.pow((y - s.yw) / h, s.nT / 2));
  }
  const h = s.yw - bot;
  if (h <= 1e-6 || y < bot) return null;
  return Math.acos(-Math.pow((s.yw - y) / h, s.nB / 2));
}

/** Half width of the wall (inset) at height y (0 if outside). */
export function halfWidthAt(z: number, y: number, inset = 0): number {
  const p = psiAtY(z, y, inset);
  return p === null ? 0 : Math.abs(surf(z, p, inset)[0]);
}

/** Floor angle θL(z): the lining meets the floor; clamped outside the cabin (pure parametrisation there). */
export function thetaL(z: number): number {
  const p = psiAtY(z, FLOOR, SKIN_T);
  const v = p ?? Math.PI;
  return Math.min(0.85 * Math.PI, Math.max(0.55 * Math.PI, v));
}

// ---------------------------------------------------------------- layout (cabin)
export const WIN = { y0: 0.155, y1: 0.485, w: 0.23, pitch: 0.533 };
/** Corner radius of the passenger window (rounded rectangle w × (y1 − y0)). */
export const WIN_CORNER = 0.085;
/** Window outline (dz from the window centre, y) – rounded rectangle, `seg` points per corner (+1). */
export function cabinWindowOutline(grow = 0, seg = 4): V2[] {
  const hz = WIN.w / 2 + grow, hy = (WIN.y1 - WIN.y0) / 2 + grow, rr = WIN_CORNER + grow, yc = (WIN.y0 + WIN.y1) / 2;
  const pts: V2[] = [];
  for (const [cz, cy, a0] of [[hz - rr, hy - rr, 0], [-hz + rr, hy - rr, 90], [-hz + rr, -hy + rr, 180], [hz - rr, -hy + rr, 270]] as [number, number, number][]) {
    for (let q = 0; q <= seg; q++) { const a = ((a0 + (90 * q) / seg) * Math.PI) / 180; pts.push([cz + rr * Math.cos(a), yc + cy + rr * Math.sin(a)]); }
  }
  return pts;
}
export const DOOR = { w: 0.81, h: 1.85 };
export const EXIT = { w: 0.51, y0: FLOOR + 0.35, y1: FLOOR + 1.37 };
/** Door centre stations. */
export const Z_DOOR1 = -12.05, Z_DOOR4 = 14.7;
/** Seat rows: business rows 1–3, economy 4–29, exit rows 14/15. */
export const ROWS: { n: number; z: number; business: boolean }[] = (() => {
  const r: { n: number; z: number; business: boolean }[] = [];
  for (let k = 1; k <= 3; k++) r.push({ n: k, z: -10.85 + (k - 1) * 0.86, business: true });
  for (let k = 4; k <= 29; k++) r.push({ n: k, z: -8.05 + (k - 4) * 0.79 + (k >= 14 ? 0.2 : 0) + (k >= 15 ? 0.2 : 0), business: false });
  return r;
})();
/** Overwing exit centres (two per side, in front of exit rows 14 and 15). */
export const Z_EXITS = [ROWS[13].z - 0.55, ROWS[14].z - 0.55];
/** Window centre stations (each side). */
export const WINDOWS: number[] = (() => {
  const w: number[] = [];
  for (let z = -10.75; z <= 12.2; z += WIN.pitch) if (Z_EXITS.every((e) => Math.abs(z - e) > 0.38)) w.push(+z.toFixed(4));
  return w;
})();

export interface Opening { name: string; side: 1 | -1; z0: number; z1: number; y0: number; y1: number; outer: boolean }
export const OPENINGS: Opening[] = [
  { name: 'door1L', side: -1, z0: Z_DOOR1 - DOOR.w / 2, z1: Z_DOOR1 + DOOR.w / 2, y0: FLOOR - 1, y1: FLOOR + DOOR.h, outer: true },
  { name: 'door1R', side: 1, z0: Z_DOOR1 - DOOR.w / 2, z1: Z_DOOR1 + DOOR.w / 2, y0: FLOOR - 1, y1: FLOOR + DOOR.h, outer: true },
  { name: 'door4L', side: -1, z0: Z_DOOR4 - DOOR.w / 2, z1: Z_DOOR4 + DOOR.w / 2, y0: FLOOR - 1, y1: FLOOR + DOOR.h, outer: true },
  { name: 'door4R', side: 1, z0: Z_DOOR4 - DOOR.w / 2, z1: Z_DOOR4 + DOOR.w / 2, y0: FLOOR - 1, y1: FLOOR + DOOR.h, outer: true },
  ...Z_EXITS.flatMap((ze, k) => ([-1, 1] as const).map((side) => ({ name: `exit${k + 1}${side < 0 ? 'L' : 'R'}`, side, z0: ze - EXIT.w / 2, z1: ze + EXIT.w / 2, y0: EXIT.y0, y1: EXIT.y1, outer: true }))),
  ...WINDOWS.flatMap((zw) => ([-1, 1] as const).map((side) => ({ name: 'window', side, z0: zw - WIN.w / 2, z1: zw + WIN.w / 2, y0: WIN.y0, y1: WIN.y1, outer: false }))),
];

/**
 * Flight-deck window outlines in (z, ψ) parameter space (left side; the right side mirrors ψ → −ψ). Convex.
 * Narrow centre post (ψ ±0.018 ≈ 9 cm) and slanted side posts; the windscreen top edge sits ~0.3 m ahead of the
 * design eye so the view through the lining aperture reaches ≈ +25° straight ahead (A320: ~+20°).
 */
const dz = (d: number) => Z_NOSE + d;
export const FD_WINDOWS: { name: string; poly: V2[] }[] = [
  { name: 'windscreen', poly: [[dz(1.5), 0.018], [dz(2.28), 0.018], [dz(2.36), 0.56], [dz(1.78), 0.86]] },
  { name: 'side2', poly: [[dz(2.44), 0.6], [dz(2.98), 0.65], [dz(3.0), 0.93], [dz(2.9), 1.01], [dz(2.2), 1.0], [dz(1.95), 0.86]] },
  { name: 'side3', poly: [[dz(3.07), 0.68], [dz(3.47), 0.72], [dz(3.49), 0.96], [dz(3.09), 0.99]] },
];

/** Signed area of a 2D polygon (CCW > 0). */
function area2(p: V2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; a += q[0] * r[1] - r[0] * q[1]; }
  return a / 2;
}
/** Flight-deck window outlines in shell column space (z, v = ψ/θL(z)), CCW, both sides. */
export function fdWindowsZV(): { name: string; side: 1 | -1; poly: V2[] }[] {
  const out: { name: string; side: 1 | -1; poly: V2[] }[] = [];
  for (const w of FD_WINDOWS) for (const side of [-1, 1] as const) {
    let p = w.poly.map(([z, ps]) => [z, (side < 0 ? ps : -ps) / thetaL(z)] as V2);
    if (area2(p) < 0) p = p.reverse();
    out.push({ name: w.name, side, poly: p });
  }
  return out;
}
/** Convex polygon minus a convex (CCW) polygon → convex pieces (CCW). */
function subtractConvex(poly: V2[], W: V2[]): V2[][] {
  const out: V2[][] = [];
  let rest = poly;
  for (let i = 0; i < W.length && rest.length >= 3; i++) {
    const a = W[i], c = W[(i + 1) % W.length];
    const nz = c[1] - a[1], nv = -(c[0] - a[0]);
    const d = nz * a[0] + nv * a[1];
    const outside = clipPoly(rest, -nz, -nv, -d);
    if (outside.length >= 3 && area2(outside) > 1e-9) out.push(outside);
    rest = clipPoly(rest, nz, nv, d);
  }
  return out;
}
/** Intersection area of two convex polygons (W CCW). */
function overlapArea(poly: V2[], W: V2[]): number {
  let rest = poly;
  for (let i = 0; i < W.length && rest.length >= 3; i++) {
    const a = W[i], c = W[(i + 1) % W.length];
    const nz = c[1] - a[1], nv = -(c[0] - a[0]);
    rest = clipPoly(rest, nz, nv, nz * a[0] + nv * a[1]);
  }
  return rest.length >= 3 ? area2(rest) : 0;
}

export function pointInPoly(p: V2, poly: V2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------- small geometry helpers
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const pos = (b: MeshBuilder, i: number): V3 => [b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]];

/** Triangle whose face normal points along `dir` (winding chosen accordingly). */
export function triTo(b: MeshBuilder, a: number, c: number, d: number, dir: V3) {
  const n = cross(sub(pos(b, c), pos(b, a)), sub(pos(b, d), pos(b, a)));
  if (dot(n, dir) >= 0) b.tri(a, c, d); else b.tri(a, d, c);
}
export function quadTo(b: MeshBuilder, a: number, c: number, d: number, e: number, dir: V3) {
  const n = cross(sub(pos(b, d), pos(b, a)), sub(pos(b, e), pos(b, c)));
  if (dot(n, dir) >= 0) b.quad(a, c, d, e); else b.quad(a, e, d, c);
}
/** Triangle unless (near) degenerate (slivers from polygon clipping). */
function safeTri(b: MeshBuilder, a: number, c: number, d: number) {
  const n = cross(sub(pos(b, c), pos(b, a)), sub(pos(b, d), pos(b, a)));
  if (Math.hypot(n[0], n[1], n[2]) > 2e-9) b.tri(a, c, d);
}
/** Outward skin direction at a point (radial from the local section centre). */
export function outwardAt(p: V3): V3 {
  const s = section(p[2]);
  const nx = p[0], ny = p[1] - s.yw;
  const l = Math.hypot(nx, ny) || 1;
  return [nx / l, ny / l, 0];
}

/** Clip a 2D polygon by the half plane a·x + b·y ≤ c (Sutherland–Hodgman). */
export function clipPoly(poly: V2[], a: number, bb: number, c: number): V2[] {
  const out: V2[] = [];
  const f = (p: V2) => a * p[0] + bb * p[1] - c;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    const fp = f(p), fq = f(q);
    if (fp <= 0) out.push(p);
    if ((fp < 0 && fq > 0) || (fp > 0 && fq < 0)) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
/** Cabin cross-section (lining above the floor, closed along the floor line) at z, as an (x, y) polygon (CCW). */
export function cabinSection(z: number, n = 48, inset = SKIN_T): V2[] {
  const th = thetaL(z);
  const pts: V2[] = [];
  for (let i = 0; i <= n; i++) { const p = surf(z, -th + (2 * th * i) / n, inset); pts.push([p[0], p[1]]); }
  // pts run from the right floor corner over the top to the left floor corner (CCW); the closing edge is the floor
  return pts;
}

// ---------------------------------------------------------------- fuselage shell
export interface ShellOptions {
  /** 1 = hero (with openings + lining), < 0.7 = LOD without interior. */
  detail: number;
  interior: boolean;
  /** Part per fuselage piece: nose, forward, centre, aft, tail cone. */
  pieces: number[];
  skin: Partial<Material>;
}
export interface Shell {
  knots: number[];
  /** Above-floor column v values (−1 = right floor … +1 = left floor). */
  colV: number[];
  nA: number;
  nB: number;
  psi(c: number, z: number): number;
  /** Cell extents of each outer opening (doors / exits): rows r0..r1, cols c0..c1 inclusive. */
  cells: Map<string, { r0: number; r1: number; c0: number; c1: number }>;
}

export const pieceOf = (z: number) => { let k = 0; for (const c of CUTS) if (z > c) k++; return k; };

export function buildShell(b: MeshBuilder, o: ShellOptions): Shell {
  const hi = o.interior;
  // ---- z knots
  const imp: number[] = [...CUTS, Z_NOSE, Z_TAIL];
  if (hi) { imp.push(Z_LINING0, Z_LINING1); for (const op of OPENINGS) imp.push(op.z0, op.z1); }
  const base: number[] = [];
  const noseD = [0, 0.02, 0.05, 0.1, 0.17, 0.25, 0.35, 0.47, 0.6, 0.75, 0.9, 1.05, 1.2];
  for (const d of noseD) if (hi || noseD.indexOf(d) % 2 === 0 || d < 0.06) base.push(Z_NOSE + d);
  const fdStep = hi ? 0.06 : 0.2;
  for (let d = 1.3; d < 4.2; d += fdStep) base.push(Z_NOSE + d);
  const cabStep = hi ? 0.34 : 0.9;
  for (let z = Z_NOSE + 4.2; z < 12; z += cabStep) base.push(z);
  for (let z = 12; z < Z_TAIL - 0.05; z += hi ? 0.25 : 0.6) base.push(z);
  const all = [...imp.map((z) => ({ z, i: true })), ...base.map((z) => ({ z, i: false }))].sort((a, c) => a.z - c.z);
  const knots: number[] = [];
  const impK: boolean[] = [];
  for (const k of all) {
    if (k.z < Z_NOSE - 1e-9 || k.z > Z_TAIL + 1e-9) continue;
    const L = knots.length - 1;
    if (L >= 0 && k.z - knots[L] < (k.i && impK[L] ? 0.004 : 0.05)) {
      if (k.i && !impK[L]) { knots[L] = k.z; impK[L] = true; }
      continue;
    }
    knots.push(k.z); impK.push(k.i);
  }
  // ---- columns (constant section y levels, mirrored)
  const thC = thetaL(0);
  const levels = hi
    ? [-0.55, -0.42, EXIT.y0, -0.15, 0.0, WIN.y0, 0.24, 0.32, 0.4, WIN.y1, 0.6, EXIT.y1, 0.85, 1.0, FLOOR + DOOR.h, 1.38]
    : [-0.25, 0.32, 0.9, 1.38];
  const psiTop = psiAtY(0, 1.38)!;
  const nTop = hi ? 16 : 7;
  const left: number[] = [];
  for (let k = 1; k < nTop; k++) left.push((psiTop * k) / nTop);
  for (const y of levels.slice().reverse()) left.push(psiAtY(0, y)!);
  const vLeft = left.map((p) => p / thC).filter((v) => v > 0 && v < 0.999).sort((a, c) => a - c);
  const colV = [-1, ...vLeft.slice().reverse().map((v) => -v), 0, ...vLeft, 1];
  const nA = colV.length;
  const nB = hi ? 26 : 12;
  const NC = nA + nB;
  const psi = (c: number, z: number): number => {
    const th = thetaL(z);
    if (c >= NC) return psi(c - NC, z) + 2 * Math.PI;
    if (c < nA) return colV[c] * th;
    return th + ((c - nA + 1) / (nB + 1)) * (2 * Math.PI - 2 * th);
  };

  // ---- openings per cell
  const R = knots.length - 1;
  const outerHole = new Int16Array(R * NC).fill(-1);
  const innerHole = new Uint8Array(R * NC);
  const cells = new Map<string, { r0: number; r1: number; c0: number; c1: number }>();
  const tmp: V3 = [0, 0, 0];
  if (hi) {
    for (let r = 0; r < R; r++) {
      const zm = 0.5 * (knots[r] + knots[r + 1]);
      if (zm < Z_LINING0 || zm > Z_LINING1) continue;
      for (let c = 0; c < nA - 1; c++) {
        const pm = 0.5 * (psi(c, zm) + psi(c + 1, zm));
        const p = surf(zm, pm, 0, tmp);
        const side = p[0] < 0 ? -1 : 1;
        for (let k = 0; k < OPENINGS.length; k++) {
          const op = OPENINGS[k];
          if (op.side !== side || zm < op.z0 || zm > op.z1 || p[1] < op.y0 || p[1] > op.y1) continue;
          innerHole[r * NC + c] = 1;
          if (op.outer) {
            outerHole[r * NC + c] = k;
            const e = cells.get(op.name) ?? { r0: r, r1: r, c0: c, c1: c };
            e.r0 = Math.min(e.r0, r); e.r1 = Math.max(e.r1, r); e.c0 = Math.min(e.c0, c); e.c1 = Math.max(e.c1, c);
            cells.set(op.name, e);
          }
          break;
        }
      }
    }
  }
  // ---- flight-deck windows: exact cut-outs (outer skin + lining) in column space (z, v); cells are rectangles there
  const fdWin = hi ? fdWindowsZV() : [];
  const fdState = new Uint8Array(R * NC); // 1 = partially cut (pieces), 2 = fully open
  const fdPieces = new Map<number, V2[][]>();
  if (fdWin.length) {
    const bb = fdWin.map((w) => ({ z0: Math.min(...w.poly.map((p) => p[0])), z1: Math.max(...w.poly.map((p) => p[0])), v0: Math.min(...w.poly.map((p) => p[1])), v1: Math.max(...w.poly.map((p) => p[1])) }));
    for (let r = 0; r < R; r++) {
      const z0 = knots[r], z1 = knots[r + 1];
      for (let c = 0; c < nA - 1; c++) {
        const v0 = colV[c], v1 = colV[c + 1];
        const rect: V2[] = [[z0, v0], [z1, v0], [z1, v1], [z0, v1]];
        let pieces: V2[][] = [rect], touched = false;
        fdWin.forEach((w, k) => {
          const q = bb[k];
          if (q.z1 <= z0 || q.z0 >= z1 || q.v1 <= v0 || q.v0 >= v1) return;
          if (overlapArea(rect, w.poly) < 1e-10) return;
          touched = true;
          pieces = pieces.flatMap((pc) => (overlapArea(pc, w.poly) < 1e-10 ? [pc] : subtractConvex(pc, w.poly)));
        });
        if (!touched) continue;
        fdState[r * NC + c] = pieces.length ? 1 : 2;
        if (pieces.length) fdPieces.set(r * NC + c, pieces);
      }
    }
  }
  /** Emit cut cell pieces, bilinear in the cell's corner vertices a0 (z0,v0), a1 (z0,v1), b0 (z1,v0), b1 (z1,v1). */
  const emitPieces = (r: number, c: number, ids: [number, number, number, number], outward: boolean, matAt?: (y: number) => Partial<Material>) => {
    const z0 = knots[r], z1 = knots[r + 1], v0 = colV[c], v1 = colV[c + 1];
    const w = (s: number, t: number) => [(1 - s) * (1 - t), (1 - s) * t, s * (1 - t), s * t];
    for (const pc of fdPieces.get(r * NC + c) ?? []) {
      const vs = pc.map(([z, v]) => {
        const k = w((z - z0) / (z1 - z0), (v - v0) / (v1 - v0));
        const q = [0, 0, 0, 0, 0];
        ids.forEach((id, j) => { q[0] += k[j] * b.pos[id * 3]; q[1] += k[j] * b.pos[id * 3 + 1]; q[2] += k[j] * b.pos[id * 3 + 2]; q[3] += k[j] * b.uv[id * 2]; q[4] += k[j] * b.uv[id * 2 + 1]; });
        if (matAt) b.setMaterial(matAt(q[1]));
        return b.vertex(q[0], q[1], q[2], 0, 1, 0, q[3], q[4]);
      });
      for (let i = 1; i + 1 < vs.length; i++) safeTri(b, vs[0], outward ? vs[i + 1] : vs[i], outward ? vs[i] : vs[i + 1]);
    }
  };

  // ---- outer skin, per piece
  const t0 = b.triangleCount;
  b.setMaterial(o.skin);
  const rowPiece = (r: number) => pieceOf(0.5 * (knots[r] + knots[r + 1]));
  const pieceRows: [number, number][] = [];
  for (let r = 0; r < R; r++) {
    const k = rowPiece(r);
    if (!pieceRows[k]) pieceRows[k] = [r, r];
    pieceRows[k][1] = r;
  }
  const outerRow = (z: number) => {
    const ids: number[] = [];
    let u = 0, prev: V3 | null = null;
    for (let c = 0; c <= NC; c++) {
      const p = surf(z, psi(c, z));
      if (prev) u += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
      prev = p;
      ids.push(b.vertex(p[0], p[1], p[2], 0, 1, 0, u, z));
    }
    return ids;
  };
  pieceRows.forEach(([ra, rb], k) => {
    b.setPart(o.pieces[k]);
    const rows: number[][] = [];
    for (let r = ra; r <= rb + 1; r++) rows.push(outerRow(knots[r]));
    for (let r = ra; r <= rb; r++) {
      const A = rows[r - ra], B = rows[r - ra + 1];
      for (let c = 0; c < NC; c++) {
        const k = r * NC + c;
        if (fdState[k] === 1) emitPieces(r, c, [A[c], A[c + 1], B[c], B[c + 1]], true);
        else if (outerHole[k] < 0 && !fdState[k]) b.quad(A[c], A[c + 1], B[c + 1], B[c]);
      }
    }
  });
  // tail end (APU exhaust bulkhead)
  {
    b.setPart(o.pieces[4]).setMaterial({ color: [0.05, 0.048, 0.045], roughness: 0.7, metallic: 0.5, emissive: 0, livery: 0 });
    const ids = outerRow(Z_TAIL);
    const ctr = surf(Z_TAIL, 0);
    const s = section(Z_TAIL);
    const cId = b.vertex(0, s.yw, Z_TAIL);
    for (let c = 0; c < NC; c++) triTo(b, ids[c], ids[c + 1], cId, [0, 0, 1]);
    void ctr;
  }
  b.computeNormals(38, t0, true);
  b.markChunk('fuselage.skin', t0, false);

  // ---- break caps (torn structure)
  const torn = MATERIALS.torn();
  for (let ci = 0; ci < CUTS.length; ci++) {
    const z = CUTS[ci];
    for (const [part, dir] of [[o.pieces[ci], 1], [o.pieces[ci + 1], -1]] as [number, number][]) {
      const tc = b.triangleCount;
      b.setPart(part).setMaterial(torn);
      const D: V3 = [0, 0, dir];
      const inLining = hi && z > Z_LINING0 && z < Z_LINING1;
      const outer = Array.from({ length: NC }, (_, c) => surf(z, psi(c, z)));
      const oId = outer.map((p) => b.vertex(p[0], p[1], p[2], 0, 0, dir, p[0], p[1]));
      if (!inLining) {
        const s = section(z);
        const cId = b.vertex(0, s.yw, z, 0, 0, dir);
        for (let c = 0; c < NC; c++) triTo(b, oId[c], oId[(c + 1) % NC], cId, D);
      } else {
        const inner = Array.from({ length: nA }, (_, c) => surf(z, psi(c, z), SKIN_T));
        const iId = inner.map((p) => b.vertex(p[0], p[1], p[2], 0, 0, dir, p[0], p[1]));
        for (let c = 0; c < nA - 1; c++) quadTo(b, oId[c], oId[c + 1], iId[c + 1], iId[c], D);
        // below the floor: closed polygon inner(L) → outer(L) … outer(R) → inner(R)
        const poly: number[] = [iId[nA - 1]];
        for (let c = nA - 1; c < NC; c++) poly.push(oId[c]);
        poly.push(oId[0], iId[0]);
        const p2 = poly.map((i) => [b.pos[i * 3], b.pos[i * 3 + 1]] as V2);
        for (const [a, c, d] of earClip(p2)) triTo(b, poly[a], poly[c], poly[d], D);
      }
      b.markChunk('fuselage.cut', tc, false);
    }
  }

  if (!hi) return { knots, colV, nA, nB, psi, cells };

  // ---- inner lining (faces inward), per piece
  const rIn0 = knots.findIndex((z) => z >= Z_LINING0 - 1e-6), rIn1 = knots.findIndex((z) => z >= Z_LINING1 - 1e-6);
  const t1 = b.triangleCount;
  const liningMat = (z: number, y: number): Partial<Material> => {
    if (z < Z_FD_WALL) return { color: [0.16, 0.165, 0.17], roughness: 0.75, metallic: 0, emissive: 0, livery: 0 };
    const c: RGB = y > 1.05 ? [0.78, 0.78, 0.76] : y > -0.25 ? [0.72, 0.71, 0.68] : [0.38, 0.39, 0.4];
    return { color: c, roughness: 0.65, metallic: 0, emissive: 0, livery: 0 };
  };
  const innerRow = (z: number) => {
    const ids: number[] = [];
    for (let c = 0; c < nA; c++) {
      const p = surf(z, psi(c, z), SKIN_T);
      b.setMaterial(liningMat(z, p[1]));
      ids.push(b.vertex(p[0], p[1], p[2], 0, 1, 0, c * 0.1, z));
    }
    return ids;
  };
  pieceRows.forEach(([ra, rb], k) => {
    const a = Math.max(ra, rIn0), e = Math.min(rb, rIn1 - 1);
    if (e < a) return;
    b.setPart(o.pieces[k]);
    const rows: number[][] = [];
    for (let r = a; r <= e + 1; r++) rows.push(innerRow(knots[r]));
    for (let r = a; r <= e; r++) {
      const A = rows[r - a], B = rows[r - a + 1];
      for (let c = 0; c < nA - 1; c++) {
        const k = r * NC + c;
        if (fdState[k] === 1) emitPieces(r, c, [A[c], A[c + 1], B[c], B[c + 1]], false, (y) => liningMat(knots[r], y));
        else if (!innerHole[k] && !fdState[k]) b.quad(A[c], B[c], B[c + 1], A[c + 1]);
      }
    }
  });
  b.computeNormals(50, t1, true);
  b.markChunk('fuselage.lining', t1, false);

  // ---- flight-deck window reveals: smooth trim band from the skin cut-out to the lining cut-out (same boundary)
  {
    const tr = b.triangleCount;
    b.setMaterial({ color: [0.085, 0.09, 0.098], roughness: 0.5, metallic: 0.05, emissive: 0, livery: 0 });
    const cellOf = (z: number, v: number) => {
      let r = 0, c = 0;
      while (r < R - 1 && knots[r + 1] <= z) r++;
      while (c < nA - 2 && colV[c + 1] <= v) c++;
      return [r, c];
    };
    const bil = (z: number, v: number, inset: number): V3 => {
      const [r, c] = cellOf(z, v);
      const z0 = knots[r], z1 = knots[r + 1], v0 = colV[c], v1 = colV[c + 1];
      const s = (z - z0) / (z1 - z0), t = (v - v0) / (v1 - v0);
      const P = [surf(z0, psi(c, z0), inset), surf(z0, psi(c + 1, z0), inset), surf(z1, psi(c, z1), inset), surf(z1, psi(c + 1, z1), inset)];
      const k = [(1 - s) * (1 - t), (1 - s) * t, s * (1 - t), s * t];
      return [0, 1, 2].map((j) => k[0] * P[0][j] + k[1] * P[1][j] + k[2] * P[2][j] + k[3] * P[3][j]) as V3;
    };
    for (const w of fdWin) {
      // boundary: polygon vertices + crossings with every grid line (exactly the vertices of the cut pieces)
      const pts: V2[] = [];
      for (let i = 0; i < w.poly.length; i++) {
        const a = w.poly[i], e = w.poly[(i + 1) % w.poly.length];
        const ts: number[] = [0];
        for (const zk of knots) { const t = (zk - a[0]) / (e[0] - a[0]); if (t > 1e-9 && t < 1 - 1e-9) ts.push(t); }
        for (let c = 0; c < nA; c++) { const t = (colV[c] - a[1]) / (e[1] - a[1]); if (t > 1e-9 && t < 1 - 1e-9) ts.push(t); }
        ts.sort((x, y) => x - y);
        for (const t of ts) { const p: V2 = [a[0] + (e[0] - a[0]) * t, a[1] + (e[1] - a[1]) * t]; const q = pts[pts.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-7) pts.push(p); }
      }
      const outer = pts.map(([z, v]) => bil(z, v, 0)), inner = pts.map(([z, v]) => bil(z, v, SKIN_T));
      const ctr: V3 = [0, 0, 0];
      for (const p of [...outer, ...inner]) for (let j = 0; j < 3; j++) ctr[j] += p[j] / (2 * outer.length);
      b.setPart(o.pieces[pieceOf(ctr[2])]);
      const oId = outer.map((p) => b.vertex(p[0], p[1], p[2])), iId = inner.map((p) => b.vertex(p[0], p[1], p[2]));
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const mid: V3 = [(outer[i][0] + inner[j][0]) / 2, (outer[i][1] + inner[j][1]) / 2, (outer[i][2] + inner[j][2]) / 2];
        quadTo(b, oId[i], oId[j], iId[j], iId[i], sub(ctr, mid));
      }
    }
    b.computeNormals(42, tr);
    b.markChunk('fdWindow.reveal', tr, false);
  }

  // ---- jambs / window reveals: connect hole boundaries of the lining to the outer skin
  const t2 = b.triangleCount;
  const holeAt = (r: number, c: number) => r >= rIn0 && r < rIn1 && c >= 0 && c < nA - 1 && innerHole[r * NC + c] === 1;
  for (let r = rIn0; r < rIn1; r++) {
    for (let c = 0; c < nA - 1; c++) {
      if (!holeAt(r, c)) continue;
      const isDoor = outerHole[r * NC + c] >= 0;
      const zm = 0.5 * (knots[r] + knots[r + 1]), pm = 0.5 * (psi(c, zm) + psi(c + 1, zm));
      const cellMid = surf(zm, pm, SKIN_T * 0.5);
      const edges: [number, number, number, number][] = [];
      if (!holeAt(r - 1, c)) edges.push([r, c, r, c + 1]);
      if (!holeAt(r + 1, c)) edges.push([r + 1, c, r + 1, c + 1]);
      if (!holeAt(r, c - 1)) edges.push([r, c, r + 1, c]);
      if (!holeAt(r, c + 1)) edges.push([r, c + 1, r + 1, c + 1]);
      b.setPart(o.pieces[rowPiece(r)]);
      b.setMaterial(isDoor ? { color: [0.42, 0.43, 0.44], roughness: 0.45, metallic: 0.5, emissive: 0, livery: 0 } : { color: [0.7, 0.69, 0.66], roughness: 0.5, metallic: 0, emissive: 0, livery: 0 });
      for (const [ra, ca, rb, cb] of edges) {
        const za = knots[ra], zb = knots[rb];
        const oa = surf(za, psi(ca, za)), ob = surf(zb, psi(cb, zb));
        const ia = surf(za, psi(ca, za), SKIN_T), ib = surf(zb, psi(cb, zb), SKIN_T);
        const mid: V3 = [(oa[0] + ib[0]) / 2, (oa[1] + ib[1]) / 2, (oa[2] + ib[2]) / 2];
        const ids = [oa, ob, ib, ia].map((p) => b.vertex(p[0], p[1], p[2]));
        quadTo(b, ids[0], ids[1], ids[2], ids[3], sub(cellMid, mid));
      }
    }
  }
  b.flatShade(t2);
  b.markChunk('fuselage.jambs', t2, false);

  // ---- forward / aft lining bulkheads (above the floor)
  for (const [z, dir] of [[Z_LINING0, 1], [Z_LINING1, -1]] as [number, number][]) {
    const tb = b.triangleCount;
    b.setPart(o.pieces[pieceOf(z + dir * 0.01)]).setMaterial(z < 0 ? { color: [0.1, 0.1, 0.105], roughness: 0.8, metallic: 0, emissive: 0, livery: 0 } : { color: [0.7, 0.7, 0.68], roughness: 0.6, metallic: 0, emissive: 0, livery: 0 });
    const poly = Array.from({ length: nA }, (_, c) => surf(z, psi(c, z), SKIN_T));
    const ids = poly.map((p) => b.vertex(p[0], p[1], p[2], 0, 0, dir));
    for (const [a, c, d] of earClip(poly.map((p) => [p[0], p[1]] as V2))) triTo(b, ids[a], ids[c], ids[d], [0, 0, dir]);
    b.markChunk('fuselage.bulkhead', tb, false);
  }

  // ---- cabin floor (up-facing strips; galley / door zones in vinyl, flight deck dark)
  const t3 = b.triangleCount;
  for (let r = rIn0; r < rIn1; r++) {
    const za = knots[r], zb = knots[r + 1], zm = 0.5 * (za + zb);
    b.setPart(o.pieces[rowPiece(r)]);
    const vinyl = zm < Z_FD_WALL ? null : zm < -11.35 || zm > 12.45;
    const carpet: RGB = zm < Z_FD_WALL ? [0.05, 0.05, 0.055] : vinyl ? [0.36, 0.36, 0.35] : [0.075, 0.095, 0.15];
    const aisle: RGB = zm < Z_FD_WALL || vinyl ? carpet : [0.14, 0.065, 0.06];
    const textile = zm >= Z_FD_WALL && !vinyl;
    const xs = (z: number) => { const R0 = surf(z, psi(0, z), SKIN_T), L0 = surf(z, psi(nA - 1, z), SKIN_T); return [R0, [0.32, FLOOR, z], [-0.32, FLOOR, z], L0] as V3[]; };
    const A = xs(za), B = xs(zb);
    for (let k = 0; k < 3; k++) {
      b.setMaterial({ color: k === 1 ? aisle : carpet, roughness: 0.9, metallic: 0, emissive: 0, livery: textile ? LIVERY_CARPET : 0 });
      const ids = [A[k], A[k + 1], B[k + 1], B[k]].map((p) => b.vertex(p[0], p[1], p[2], 0, 1, 0, p[0], p[2]));
      quadTo(b, ids[0], ids[1], ids[2], ids[3], [0, 1, 0]);
    }
  }
  b.flatShade(t3);
  b.markChunk('cabin.floor', t3, false);
  return { knots, colV, nA, nB, psi, cells };
}

/**
 * Closed conformal slab between the outer skin and the lining over a parameter rectangle (doors / hatches).
 * zs: stations (ascending), psis(z): ψ values (ascending) at station z.
 */
export function wallSlab(b: MeshBuilder, zs: number[], psis: (z: number) => number[], insetOut: number, insetIn: number, name: string) {
  const t0 = b.triangleCount;
  const O = zs.map((z) => psis(z).map((p) => { const q = surf(z, p, insetOut); return b.vertex(q[0], q[1], q[2], 0, 1, 0, p * 2, z); }));
  const I = zs.map((z) => psis(z).map((p) => { const q = surf(z, p, insetIn); return b.vertex(q[0], q[1], q[2], 0, 1, 0, p * 2, z); }));
  const n = zs.length - 1, m = O[0].length - 1;
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) { b.quad(O[i][j], O[i][j + 1], O[i + 1][j + 1], O[i + 1][j]); b.quad(I[i][j], I[i + 1][j], I[i + 1][j + 1], I[i][j + 1]); }
  for (let j = 0; j < m; j++) { b.quad(O[0][j + 1], O[0][j], I[0][j], I[0][j + 1]); b.quad(O[n][j], O[n][j + 1], I[n][j + 1], I[n][j]); }
  for (let i = 0; i < n; i++) { b.quad(O[i][0], O[i + 1][0], I[i + 1][0], I[i][0]); b.quad(O[i + 1][m], O[i][m], I[i][m], I[i + 1][m]); }
  b.markChunk(name, t0, true);
  b.computeNormals(30, t0);
}

/** One-sided conformal patch over a (z, ψ) polygon, `off` metres outside the skin, normals outward. */
export function skinPatch(b: MeshBuilder, poly: V2[], off: number, rings = 3, perEdge = 3) {
  const t0 = b.triangleCount;
  let cz = 0, cp = 0;
  for (const p of poly) { cz += p[0]; cp += p[1]; }
  cz /= poly.length; cp /= poly.length;
  const bnd: V2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], c = poly[(i + 1) % poly.length];
    for (let k = 0; k < perEdge; k++) bnd.push([a[0] + ((c[0] - a[0]) * k) / perEdge, a[1] + ((c[1] - a[1]) * k) / perEdge]);
  }
  const P = (z: number, p: number) => { const q = surf(z, p, -off); return b.vertex(q[0], q[1], q[2], 0, 1, 0, p, z); };
  const ctr = P(cz, cp);
  const out = outwardAt(surf(cz, cp));
  let prev: number[] | null = null;
  for (let k = 1; k <= rings; k++) {
    const t = k / rings;
    const row = bnd.map(([z, p]) => P(cz + (z - cz) * t, cp + (p - cp) * t));
    const n = row.length;
    for (let i = 0; i < n; i++) {
      if (!prev) triTo(b, ctr, row[i], row[(i + 1) % n], out);
      else quadTo(b, prev[i], prev[(i + 1) % n], row[(i + 1) % n], row[i], out);
    }
    prev = row;
  }
  b.computeNormals(40, t0);
  return t0;
}

// ---------------------------------------------------------------- interior
/** Wheel contact heights (gear extended, unloaded) – shared with src/sim/aircraft/a320.ts. */
export const GROUND_MAIN = -4.15, GROUND_NOSE = -4.05;
/** Ground height under door 1 (line through the nose and main contacts). */
export const GROUND_Y = GROUND_NOSE + ((Z_DOOR1 + 11.49) * (GROUND_MAIN - GROUND_NOSE)) / (1.15 + 11.49);
/** Flight-deck geometry handed to the cockpit builder (model space). */
export const FLIGHT_DECK = {
  bounds: { min: [-1.4, FLOOR, Z_LINING0] as V3, max: [1.4, 1.32, Z_FD_WALL] as V3 },
  /** Main instrument panel: aft-facing slab, top edge under the glareshield. */
  panel: { x: [-0.95, 0.95] as [number, number], bottom: [-15.62, FLOOR + 0.42] as V2, top: [-15.56, 0.27] as V2 },
  glareshieldTopY: 0.4,
  pedestal: { x: [-0.18, 0.18] as [number, number], z: [-15.5, -14.3] as [number, number] },
  /** Hip (seat reference) of the captain (left) and first officer (right). */
  captainHip: [-0.53, -0.06, -14.56] as V3,
  foHip: [0.53, -0.06, -14.56] as V3,
};
export const STAIRS = { topX: -1.92, landingX: -2.42, angle: 42, width: 1.0 };

export interface CabinParts {
  pieces: number[];
  door1L: number; door1R: number; door4L: number; door4R: number;
  exitL: number; exitR: number;
  stairs: number; cockpitDoor: number; pax: number; lightNight: number;
  capBody: number; capHead: number; foBody: number; foHead: number;
  /** Static flight-deck furniture (panel / glareshield / pedestal / overhead / consoles / sidesticks / seats). */
  flightDeck: number;
}

const box = (b: MeshBuilder, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, name = 'box', bevel = 0) => {
  b.push().translate(0, 0, (z0 + z1) / 2);
  extrudeOutline(b, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z1 - z0, { bevel, name });
  b.pop();
};
/** Extrude an (z, y) outline across x from x0 to x1. */
const sideExtrude = (b: MeshBuilder, outline: V2[], x0: number, x1: number, name: string, bevel = 0) => {
  b.push().translate((x0 + x1) / 2, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
  extrudeOutline(b, outline, x1 - x0, { bevel, name });
  b.pop();
};
/** Extrude an (x, y) polygon along z. */
const zExtrude = (b: MeshBuilder, poly: V2[], z0: number, z1: number, name: string, bevel = 0) => {
  if (poly.length < 3) return;
  b.push().translate(0, 0, (z0 + z1) / 2);
  extrudeOutline(b, poly, z1 - z0, { bevel, name });
  b.pop();
};
const mat = (color: RGB, roughness = 0.6, metallic = 0, emissive = 0): Partial<Material> => ({ color, roughness, metallic, emissive, livery: 0 });

/** One 3-seat economy unit (right side, aisle at x = 0.27), floor y = 0, backrest base at z = 0, facing −Z. */
function seatTriple(colour: RGB, business: boolean): MeshBuilder {
  const t = new MeshBuilder();
  const prof: V2[] = [[-0.47, 0.4], [-0.47, 0.47], [-0.06, 0.5], [0.0, 0.53], [0.07, 1.1], [0.13, 1.14], [0.18, 1.09], [0.11, 0.46], [0.05, 0.38], [-0.4, 0.36]];
  /** z of the backrest's rear face at height y. */
  const rearZ = (y: number) => 0.11 + ((y - 0.46) * 0.07) / 0.63;
  for (let k = 0; k < 3; k++) {
    const xc = 0.51 + 0.48 * k;
    t.setMaterial({ color: colour, roughness: 0.9, metallic: 0, emissive: 0, livery: LIVERY_FABRIC });
    sideExtrude(t, prof, xc - 0.215, xc + 0.215, 'seat', 0.012);
    // seat cushion seam / piping (slightly darker fabric band at the front edge)
    t.setMaterial({ color: [colour[0] * 0.7, colour[1] * 0.7, colour[2] * 0.7], roughness: 0.9, metallic: 0, emissive: 0, livery: LIVERY_FABRIC });
    sideExtrude(t, [[-0.475, 0.41], [-0.44, 0.41], [-0.44, 0.475], [-0.475, 0.47]], xc - 0.205, xc + 0.205, 'seat.piping', 0.006);
    t.setMaterial(mat([0.82, 0.82, 0.8], 0.9, 0));
    sideExtrude(t, [[0.06, 0.92], [0.13, 0.94], [0.16, 1.1], [0.1, 1.12]], xc - 0.16, xc + 0.16, 'seat.headcover');
    // seat-back tray table (latched up) with its turn button, literature pocket below
    t.setMaterial(mat([0.26, 0.26, 0.27], 0.45, 0));
    sideExtrude(t, [[rearZ(0.7) + 0.003, 0.7], [rearZ(0.7) + 0.021, 0.7], [rearZ(0.97) + 0.021, 0.97], [rearZ(0.97) + 0.003, 0.97]], xc - 0.17, xc + 0.17, 'seat.tray', 0.004);
    t.setMaterial(mat([0.5, 0.5, 0.52], 0.3, 0.6));
    box(t, xc - 0.012, xc + 0.012, 0.94, 0.955, rearZ(0.95) + 0.02, rearZ(0.95) + 0.03, 'seat.trayLatch');
    t.setMaterial({ color: [colour[0] * 0.6, colour[1] * 0.6, colour[2] * 0.6], roughness: 0.9, metallic: 0, emissive: 0, livery: LIVERY_FABRIC });
    sideExtrude(t, [[rearZ(0.5) + 0.003, 0.5], [rearZ(0.5) + 0.03, 0.51], [rearZ(0.66) + 0.022, 0.66], [rearZ(0.66) + 0.003, 0.66]], xc - 0.17, xc + 0.17, 'seat.pocket', 0.006);
  }
  t.setMaterial(mat([0.18, 0.18, 0.19], 0.5, 0.3));
  for (const x of [0.27, 0.75, 1.23, 1.71]) box(t, x - 0.025, x + 0.025, 0.6, 0.66, -0.42, 0.04, 'seat.arm');
  t.setMaterial(mat([0.35, 0.35, 0.36], 0.4, 0.8));
  for (const x of [0.62, 1.36]) box(t, x - 0.03, x + 0.03, 0.0, 0.38, -0.3, -0.24, 'seat.leg');
  box(t, 0.3, 1.68, 0.3, 0.36, -0.28, -0.22, 'seat.beam');
  if (business) { t.setMaterial(mat([0.12, 0.12, 0.13], 0.5)); box(t, 0.79, 1.19, 0.56, 0.62, -0.42, 0.02, 'seat.table'); }
  return t;
}

export interface InteriorResult { walk: WalkSurface[]; seatCount: number; capHead: V3; foHead: V3; paxSeats: { name: string; hip: V3 }[] }

/** Cabin furnishing, flight-deck shells, doors, hatches, stairs, figures; returns walk surfaces. */
export function buildInterior(b: MeshBuilder, glass: MeshBuilder, shell: Shell, P: CabinParts, opts: { paxSegments: number; passengers: boolean }): InteriorResult {
  const piece = (z: number) => P.pieces[pieceOf(z)];
  const lin = (z: number) => cabinSection(z, 40, SKIN_T + 0.012);

  // ---- cockpit rear wall with door opening, cockpit door
  b.setPart(piece(Z_FD_WALL)).setMaterial(mat([0.74, 0.73, 0.7], 0.6, 0));
  {
    const sec = lin(Z_FD_WALL - 0.03);
    zExtrude(b, clipPoly(sec, 1, 0, -0.39), Z_FD_WALL - 0.03, Z_FD_WALL + 0.03, 'fdWall.L');
    zExtrude(b, clipPoly(sec, -1, 0, -0.39), Z_FD_WALL - 0.03, Z_FD_WALL + 0.03, 'fdWall.R');
    zExtrude(b, clipPoly(clipPoly(clipPoly(sec, 1, 0, 0.39), -1, 0, 0.39), 0, -1, -(FLOOR + 1.95)), Z_FD_WALL - 0.03, Z_FD_WALL + 0.03, 'fdWall.top');
  }
  b.setPart(P.cockpitDoor).setMaterial(mat([0.62, 0.62, 0.6], 0.5, 0.1));
  box(b, -0.375, 0.375, FLOOR + 0.01, FLOOR + 1.94, Z_FD_WALL - 0.022, Z_FD_WALL + 0.022, 'cockpitDoor');
  b.setMaterial(mat([0.05, 0.05, 0.05], 0.4, 0.6));
  box(b, -0.33, -0.29, FLOOR + 1.0, FLOOR + 1.05, Z_FD_WALL + 0.02, Z_FD_WALL + 0.05, 'cockpitDoor.handle');

  // ---- forward lavatory (left) and galley (right); aft lavatories; aft galley
  const block = (z0: number, z1: number, x0: number, x1: number, yTop: number, colour: RGB, name: string) => {
    let poly = lin(z0 < 0 ? z0 : z1);
    poly = clipPoly(poly, 1, 0, x1); poly = clipPoly(poly, -1, 0, -x0); poly = clipPoly(poly, 0, 1, yTop);
    b.setPart(piece((z0 + z1) / 2)).setMaterial(mat(colour, 0.55, 0));
    zExtrude(b, poly, z0, z1, name, 0.015);
  };
  block(-13.55, -12.56, -2, -0.42, 1.78, [0.76, 0.75, 0.72], 'lav.fwd');
  block(-13.55, -12.56, 0.42, 2, 1.78, [0.7, 0.7, 0.69], 'galley.fwd');
  block(12.45, 13.75, -2, -0.42, 1.75, [0.76, 0.75, 0.72], 'lav.aftL');
  block(12.45, 13.75, 0.42, 2, 1.75, [0.76, 0.75, 0.72], 'lav.aftR');
  block(15.38, 15.93, -2, 2, 1.45, [0.68, 0.68, 0.67], 'galley.aft');
  // galley inserts (carts, ovens) and lav doors on the visible faces
  b.setMaterial(mat([0.45, 0.46, 0.48], 0.35, 0.7));
  b.setPart(piece(-12.6));
  for (const x of [0.5, 0.86, 1.22]) box(b, x, x + 0.32, FLOOR + 0.03, FLOOR + 1.03, -12.58, -12.54, 'galley.cart');
  box(b, 0.5, 1.5, FLOOR + 1.35, FLOOR + 1.75, -12.58, -12.54, 'galley.oven');
  b.setPart(piece(15.37));
  for (let x = -1.1; x < 1.0; x += 0.36) box(b, x, x + 0.32, FLOOR + 0.03, FLOOR + 1.03, 15.355, 15.395, 'galley.cart');
  b.setMaterial(mat([0.6, 0.6, 0.6], 0.5, 0.1));
  for (const [z, x0, x1] of [[-12.555, -1.2, -0.5], [12.445, -1.2, -0.5], [12.445, 0.5, 1.2]] as [number, number, number][]) {
    b.setPart(piece(z));
    b.setMaterial(mat([0.6, 0.6, 0.6], 0.5, 0.1));
    box(b, x0, x1, FLOOR + 0.02, FLOOR + 1.86, z - 0.012, z + 0.012, 'lav.door');
    // bi-fold door: fold line, handle, vacant / occupied indicator, ventilation louvres, lit lavatory sign above
    const f = z < 0 ? 1 : -1, zf = z + f * 0.013, xm = (x0 + x1) / 2;
    b.setMaterial(mat([0.35, 0.35, 0.35], 0.5));
    box(b, xm - 0.004, xm + 0.004, FLOOR + 0.05, FLOOR + 1.82, Math.min(zf, zf + f * 0.003), Math.max(zf, zf + f * 0.003), 'lav.foldLine');
    for (let k = 0; k < 5; k++) box(b, x0 + 0.1, x0 + 0.26, FLOOR + 0.12 + k * 0.03, FLOOR + 0.135 + k * 0.03, Math.min(zf, zf + f * 0.004), Math.max(zf, zf + f * 0.004), 'lav.louvre');
    b.setMaterial(mat([0.75, 0.75, 0.77], 0.25, 0.9));
    const hx = x0 < 0 ? x1 - 0.08 : x0 + 0.08;
    cylinder(b, [hx, FLOOR + 1.0, zf], [hx, FLOOR + 1.0, zf + f * 0.04], 0.012, { segments: 8, name: 'lav.handle' });
    b.setMaterial(mat([0.1, 0.75, 0.2], 0.3, 0, EMISSIVE_SIGN(emissiveForNits(50, 0.75))));
    box(b, hx - 0.03, hx + 0.03, FLOOR + 1.1, FLOOR + 1.13, Math.min(zf, zf + f * 0.006), Math.max(zf, zf + f * 0.006), 'lav.indicator');
    b.setMaterial(mat([0.92, 0.92, 0.9], 0.3, 0, EMISSIVE_SIGN(emissiveForNits(100, 0.92))));
    box(b, xm - 0.08, xm + 0.08, FLOOR + 1.9, FLOOR + 1.96, Math.min(zf, zf + f * 0.03), Math.max(zf, zf + f * 0.03), 'lav.sign');
  }
  // galley details: stainless worktop, standard stowage units with red latches, cart handles and brake pedals
  for (const [zFace, f, x0, x1] of [[-12.56, 1, 0.45, 1.62], [15.38, -1, -1.25, 1.25]] as [number, number, number, number][]) {
    b.setPart(piece(zFace));
    const zz = (d: number): [number, number] => { const a = zFace + f * d; return [Math.min(zFace, a), Math.max(zFace, a)]; };
    b.setMaterial(mat([0.62, 0.63, 0.65], 0.25, 0.9));
    box(b, x0, x1, FLOOR + 1.04, FLOOR + 1.075, ...zz(0.09), 'galley.worktop');
    for (let x = x0 + 0.02; x + 0.26 <= x1 - 0.02; x += 0.29) {
      b.setMaterial(mat([0.78, 0.78, 0.76], 0.45, 0));
      box(b, x, x + 0.27, FLOOR + 1.12, FLOOR + 1.32, ...zz(0.02), 'galley.unit');
      b.setMaterial(mat([0.6, 0.05, 0.04], 0.5, 0));
      box(b, x + 0.11, x + 0.16, FLOOR + 1.2, FLOOR + 1.24, ...zz(0.03), 'galley.latch');
    }
    b.setMaterial(mat([0.55, 0.56, 0.58], 0.3, 0.8));
    for (let x = x0 + 0.05; x + 0.32 <= x1; x += 0.36) {
      box(b, x + 0.06, x + 0.26, FLOOR + 0.95, FLOOR + 0.97, ...zz(0.035), 'galley.cartHandle');
      b.setMaterial(mat([0.75, 0.1, 0.06], 0.5));
      box(b, x + 0.02, x + 0.08, FLOOR + 0.04, FLOOR + 0.06, ...zz(0.04), 'galley.cartBrake');
      b.setMaterial(mat([0.55, 0.56, 0.58], 0.3, 0.8));
    }
  }

  // ---- seats (instanced triples)
  const tplE = seatTriple([0.07, 0.1, 0.19], false), tplB = seatTriple([0.2, 0.025, 0.035], true);
  let seatCount = 0;
  for (const row of ROWS) {
    for (const sx of [1, -1]) {
      b.push().translate(0, FLOOR, row.z).scale(sx, 1, 1);
      b.merge(row.business ? tplB : tplE, { part: piece(row.z) });
      b.pop();
      seatCount += 3;
    }
  }
  // ---- ceiling, overhead bins (modules), PSU rows, cove light strips, window shades, exit signs
  // A320 cabin: ceiling panel ≈ 2.2 m above the floor over the aisle, bins hang from it and rest against the upper
  // sidewall (lower aisle edge ≈ 1.63 m, 0.57 m deep, 0.5 m door), the PSU is let into the bin underside.
  const xLin = (y: number) => halfWidthAt(0, y, SKIN_T) - 0.006;
  const BIN = { xA: 0.98, yA: FLOOR + 1.63, yW: FLOOR + 1.69, yTop: FLOOR + 2.12, xTop: 0.975 };
  const binBottomY = (x: number) => BIN.yA + ((x - BIN.xA) * (BIN.yW - BIN.yA)) / (xLin(BIN.yW) - BIN.xA);
  const binProf: V2[] = [
    [BIN.xA, BIN.yA], [xLin(BIN.yW), BIN.yW], [xLin(FLOOR + 1.85), FLOOR + 1.85], [xLin(FLOOR + 2.01), FLOOR + 2.01], [xLin(BIN.yTop), BIN.yTop],
    [BIN.xTop, BIN.yTop], [0.952, FLOOR + 2.03], [0.946, FLOOR + 1.89], [0.955, FLOOR + 1.75],
  ];
  const ceilY = (x: number) => BIN.yTop + 0.005 + 0.085 * (1 - (x / BIN.xTop) ** 2);
  const ceilProf: V2[] = [];
  for (let k = 0; k <= 12; k++) { const x = -BIN.xTop + (2 * BIN.xTop * k) / 12; ceilProf.push([x, ceilY(x)]); }
  for (let k = 12; k >= 0; k--) { const x = -BIN.xTop + (2 * BIN.xTop * k) / 12; ceilProf.push([x, ceilY(x) + 0.022]); }
  const coveDay: V2[] = [[0.9, BIN.yTop - 0.012], [0.975, BIN.yTop - 0.012], [0.975, BIN.yTop - 0.006], [0.9, BIN.yTop - 0.006]];
  const coveNight: V2[] = [[0.898, BIN.yTop - 0.014], [0.977, BIN.yTop - 0.014], [0.977, BIN.yTop - 0.004], [0.898, BIN.yTop - 0.004]];
  const psuProf: V2[] = [[1.0, binBottomY(1.0) - 0.016], [1.44, binBottomY(1.44) - 0.016], [1.44, binBottomY(1.44) - 0.002], [1.0, binBottomY(1.0) - 0.002]];
  // bins start aft of the door-1 entrance area (a bin end cap right at the door hangs into the eye line on boarding)
  const zb0 = -10.95, zb1 = 12.42;
  // door-face band (1.5 mm proud, 10 mm deep) following the curved bin door from the lower lip to the latch line
  const binFace: V2[] = [[BIN.xA, BIN.yA + 0.006], [0.955, FLOOR + 1.75], [0.946, FLOOR + 1.89], [0.951, FLOOR + 2.02]];
  const binJoint: V2[] = [...binFace.map(([x, y]) => [x + 0.0015, y] as V2), ...binFace.slice().reverse().map(([x, y]) => [x - 0.01, y] as V2)];
  const nMod = Math.round((zb1 - zb0) / 1.5);
  for (let k = 0; k < nMod; k++) {
    let z0 = zb0 + ((zb1 - zb0) * k) / nMod + 0.006, z1 = zb0 + ((zb1 - zb0) * (k + 1)) / nMod - 0.006;
    for (const c of CUTS) if (c > z0 && c < z1) { if (c - z0 > z1 - c) z1 = c - 0.006; else z0 = c + 0.006; }
    b.setPart(piece((z0 + z1) / 2)).setMaterial(mat([0.8, 0.79, 0.76], 0.6, 0));
    zExtrude(b, ceilProf, z0 - 0.005, z1 + 0.005, 'ceiling', 0.004);
    for (const sx of [1, -1]) {
      const m = (p: V2[]) => p.map(([x, y]) => [x * sx, y] as V2);
      b.setPart(piece((z0 + z1) / 2)).setMaterial(mat([0.8, 0.8, 0.78], 0.4, 0));
      zExtrude(b, m(binProf), z0, z1, 'bin', 0.012);
      // door latch recess (dark) along the top of the door, hinge line
      b.setMaterial(mat([0.12, 0.12, 0.13], 0.5, 0.3));
      box(b, Math.min(sx * 0.94, sx * 0.962), Math.max(sx * 0.94, sx * 0.962), FLOOR + 2.0, FLOOR + 2.04, z0 + 0.45, z1 - 0.45, 'bin.latch');
      // door joints at both module ends (dark shadow gap filler on the door face) – reads as separate bin doors
      b.setMaterial(mat([0.06, 0.06, 0.065], 0.7, 0));
      for (const zj of [z0 + 0.002, z1 - 0.002]) zExtrude(b, m(binJoint), zj - 0.004, zj + 0.004, 'bin.joint');
      // finger grip recess at the bottom of each door (dark scoop with a satin lip)
      b.setMaterial(mat([0.16, 0.16, 0.17], 0.45, 0.2));
      box(b, Math.min(sx * 0.962, sx * 0.9765), Math.max(sx * 0.962, sx * 0.9765), FLOOR + 1.648, FLOOR + 1.676, (z0 + z1) / 2 - 0.13, (z0 + z1) / 2 + 0.13, 'bin.grip');
      b.setMaterial(mat([0.62, 0.62, 0.62], 0.3, 0.6));
      box(b, Math.min(sx * 0.966, sx * 0.978), Math.max(sx * 0.966, sx * 0.978), FLOOR + 1.676, FLOOR + 1.681, (z0 + z1) / 2 - 0.13, (z0 + z1) / 2 + 0.13, 'bin.gripLip');
      // lower edge: grey bumper strip along the bin lip (the edge the eye follows down the cabin)
      b.setMaterial(mat([0.42, 0.42, 0.43], 0.45, 0));
      box(b, Math.min(sx * 0.968, sx * 0.984), Math.max(sx * 0.968, sx * 0.984), FLOOR + 1.626, FLOOR + 1.642, z0 + 0.008, z1 - 0.008, 'bin.edge');
      b.setMaterial(mat([0.55, 0.55, 0.56], 0.5, 0.1));
      zExtrude(b, m(psuProf), z0, z1, 'psu');
      // cove light (day strip static; the hideable night strip encloses it by 2 mm and covers it when shown)
      b.setMaterial(mat([0.95, 0.93, 0.88], 0.4, 0, EMISSIVE_CABIN(emissiveForNits(1200, 0.95))));
      zExtrude(b, m(coveDay), z0, z1, 'coveLight.day');
      b.setPart(P.lightNight).setMaterial(mat([1.0, 0.5, 0.22], 0.4, 0, EMISSIVE_CABIN(emissiveForNits(220, 1) / PHOTOMETRY.cabinLampNight)));
      zExtrude(b, m(coveNight), z0 - 0.002, z1 + 0.002, 'coveLight.night');
    }
  }
  // PSU per seat row: reading lights, gaspers, no-smoking / fasten-seat-belt sign, row number plate
  for (const row of ROWS) {
    const zp = Math.max(row.z - 0.45, zb0 + 0.17);
    for (const sx of [1, -1]) {
      b.setPart(piece(zp));
      const yb = (x: number) => binBottomY(x) - 0.016;
      for (const x of [1.07, 1.19, 1.31]) {
        b.setMaterial(mat([0.2, 0.2, 0.21], 0.4, 0.5));
        cylinder(b, [sx * x, yb(x) + 0.001, zp - 0.07], [sx * x, yb(x) - 0.012, zp - 0.07], 0.016, { segments: 8, name: 'psu.gasper' });
        // a few passengers have their reading light on (≈ 12 %)
        const on = ((Math.round(row.z * 100) * 7 + Math.round(x * 100) * 13 + (sx > 0 ? 5 : 0)) >>> 0) % 100 < 12;
        b.setMaterial(mat([0.9, 0.88, 0.8], 0.2, 0, on ? EMISSIVE_SIGN(emissiveForNits(12000, 0.9)) : 0));
        cylinder(b, [sx * x, yb(x) + 0.001, zp + 0.05], [sx * x, yb(x) - 0.004, zp + 0.05], 0.019, { segments: 10, name: 'psu.readingLight' });
      }
      b.setMaterial(mat([0.1, 0.1, 0.11], 0.4, 0, 0.0));
      box(b, Math.min(sx * 1.36, sx * 1.42), Math.max(sx * 1.36, sx * 1.42), yb(1.39) - 0.006, yb(1.39) + 0.001, zp - 0.08, zp + 0.08, 'psu.signs');
      b.setMaterial(mat([0.95, 0.9, 0.75], 0.3, 0, EMISSIVE_SIGN(emissiveForNits(80, 0.95))));
      for (const dz of [-0.04, 0.04]) box(b, Math.min(sx * 1.375, sx * 1.405), Math.max(sx * 1.375, sx * 1.405), yb(1.39) - 0.008, yb(1.39) - 0.005, zp + dz - 0.022, zp + dz + 0.022, 'psu.sign');
    }
  }
  // window shades (in the reveal, 4 cm outboard of the lining): a mix of open, half-drawn and closed
  {
    const shadeMat = mat([0.74, 0.72, 0.68], 0.6, 0);
    const frac = [0, 0, 0.4, 1, 0, 0.65, 0, 0, 0.2, 1, 0, 0.5, 0, 0, 0, 0.85];
    let n = 0;
    for (const zw of WINDOWS) for (const side of [-1, 1] as const) {
      const f = frac[(n++ * 7 + (side > 0 ? 3 : 0)) % frac.length];
      if (f <= 0) continue;
      const y1 = WIN.y1 + 0.012, y0 = WIN.y1 - (WIN.y1 - WIN.y0 + 0.02) * f;
      const zs = [zw - WIN.w / 2 + 0.004, zw, zw + WIN.w / 2 - 0.004];
      const psis = (z: number) => {
        const a = psiAtY(z, y1, SKIN_T - 0.04)!, c = psiAtY(z, y0, SKIN_T - 0.04)!;
        return side < 0 ? [a, (a + c) / 2, c] : [-c, -(a + c) / 2, -a];
      };
      b.setPart(piece(zw)).setMaterial(shadeMat);
      wallSlab(b, zs, psis, SKIN_T - 0.045, SKIN_T - 0.038, 'windowShade');
    }
  }
  // exit signs: green housing, white emissive "EXIT" lettering on both faces
  const exitSign = (x: number, y: number, z: number, facesZ: boolean) => {
    // real size (≈ 26 × 9 cm, 3 cm deep): unlit light-grey housing, a softly lit green legend panel on each face
    // (≈ 25 cd/m²) and the white EXIT legend (≈ 120 cd/m²) – a sign, not a lamp
    b.setPart(piece(z)).setMaterial(mat([0.62, 0.62, 0.6], 0.45, 0));
    const W2 = 0.13, H2 = 0.045, T2 = 0.015;
    if (facesZ) box(b, x - W2, x + W2, y - H2, y + H2, z - T2, z + T2, 'exitSign');
    else box(b, x - T2, x + T2, y - H2, y + H2, z - W2, z + W2, 'exitSign');
    b.setMaterial(mat([0.03, 0.42, 0.14], 0.3, 0, EMISSIVE_SIGN(emissiveForNits(25, 0.42))));
    const pw = W2 - 0.008, ph = H2 - 0.008;
    if (facesZ) box(b, x - pw, x + pw, y - ph, y + ph, z - T2 - 0.001, z + T2 + 0.001, 'exitSign.panel');
    else box(b, x - T2 - 0.001, x + T2 + 0.001, y - ph, y + ph, z - pw, z + pw, 'exitSign.panel');
    // hanger to the ceiling panel (or to the lining where there is no ceiling panel)
    b.setMaterial(mat([0.6, 0.6, 0.6], 0.4, 0.6));
    const top = z > zb0 && z < zb1 && Math.abs(x) < BIN.xTop ? ceilY(x) + 0.002 : halfWidthAt(z, 0, SKIN_T) > 0 ? Math.sqrt(Math.max(0, halfWidthAt(z, 0, SKIN_T) ** 2 - x * x)) - 0.01 : y + 0.3;
    for (const d of [-0.09, 0.09]) {
      const hx = facesZ ? x + d : x, hz = facesZ ? z : z + d;
      cylinder(b, [hx, y + H2 - 0.002, hz], [hx, top, hz], 0.005, { segments: 6, name: 'exitSign.hanger' });
    }
    b.setMaterial(mat([1, 1, 0.97], 0.3, 0, EMISSIVE_SIGN(emissiveForNits(120, 1))));
    // stroke segments of E X I T in sign units (u right, v up; letter cell 0.04 × 0.05)
    const segs: [number, number, number, number][] = [];
    const L = (u0: number, v0: number, u1: number, v1: number) => segs.push([u0, v0, u1, v1]);
    const cw = 0.04, gap = 0.014, h = 0.05;
    let u = -(4 * cw + 3 * gap) / 2;
    L(u, -h / 2, u, h / 2); L(u, h / 2, u + cw, h / 2); L(u, 0, u + cw * 0.8, 0); L(u, -h / 2, u + cw, -h / 2); u += cw + gap;
    L(u, -h / 2, u + cw, h / 2); L(u, h / 2, u + cw, -h / 2); u += cw + gap;
    L(u + cw / 2, -h / 2, u + cw / 2, h / 2); u += cw + gap;
    L(u, h / 2, u + cw, h / 2); L(u + cw / 2, h / 2, u + cw / 2, -h / 2);
    for (const face of [-1, 1]) {
      for (const [a0, b0, a1, b1] of segs) {
        const P0: V3 = facesZ ? [x + a0 * face, y + b0, z + face * (T2 + 0.003)] : [x + face * (T2 + 0.003), y + b0, z - a0 * face];
        const P1: V3 = facesZ ? [x + a1 * face, y + b1, z + face * (T2 + 0.003)] : [x + face * (T2 + 0.003), y + b1, z - a1 * face];
        tube(b, [P0, P1], 0.003, { segments: 4, caps: 'flat', name: 'exitSign.letter' });
      }
    }
  };
  for (const z of [Z_DOOR1 + 0.6, Z_DOOR4 - 0.6]) exitSign(0, ceilY(0) - 0.06, z, true);
  for (const z of Z_EXITS) for (const sx of [1, -1]) exitSign(sx * 0.6, ceilY(0.6) - 0.06, z, true);
  // floor proximity escape path marking: photoluminescent strips along both aisle edges
  b.setMaterial(mat([0.75, 0.82, 0.62], 0.5, 0, EMISSIVE_SIGN(emissiveForNits(0.8, 0.82))));
  for (const sx of [1, -1]) {
    for (const [za, zc] of [[-11.35, Z_EXITS[0] - 0.3], [Z_EXITS[1] + 0.3, 12.4]] as [number, number][]) {
      let z0 = za;
      while (z0 < zc - 0.01) {
        let z1 = Math.min(zc, z0 + 2.0);
        for (const c of CUTS) if (c > z0 + 0.01 && c < z1) z1 = c - 0.004;
        b.setPart(piece((z0 + z1) / 2));
        box(b, Math.min(sx * 0.27, sx * 0.3), Math.max(sx * 0.27, sx * 0.3), FLOOR, FLOOR + 0.004, z0 + 0.004, z1, 'floorPath');
        z0 = z1 + 0.008;
      }
    }
  }

  // ---- flight deck shells (own part: hidden in first person, where the detailed cockpit replaces them)
  const fd = FLIGHT_DECK;
  b.setPart(P.flightDeck).setMaterial(mat([0.11, 0.115, 0.125], 0.7, 0.1));
  sideExtrude(b, [[-15.8, FLOOR + 0.42], [fd.panel.bottom[0], fd.panel.bottom[1]], [fd.panel.top[0], fd.panel.top[1]], [-15.74, 0.28]], fd.panel.x[0], fd.panel.x[1], 'fd.panel');
  b.setMaterial(mat([0.035, 0.035, 0.04], 0.85));
  sideExtrude(b, [[-15.78, 0.27], [-15.47, 0.29], [-15.44, 0.36], [-15.72, 0.4]], -0.92, 0.92, 'fd.glareshield', 0.01);
  b.setMaterial(mat([0.11, 0.115, 0.125], 0.7, 0.1));
  sideExtrude(b, [[fd.pedestal.z[0], FLOOR], [fd.pedestal.z[1], FLOOR], [fd.pedestal.z[1], FLOOR + 0.62], [-14.9, FLOOR + 0.72], [fd.pedestal.z[0], FLOOR + 0.42]], fd.pedestal.x[0], fd.pedestal.x[1], 'fd.pedestal', 0.01);
  sideExtrude(b, [[-15.0, 0.8], [-14.25, 1.15], [-14.25, 1.23], [-15.0, 0.88]], -0.42, 0.42, 'fd.overhead', 0.01);
  for (const sx of [1, -1]) {
    box(b, Math.min(sx * 1.02, sx * 1.32), Math.max(sx * 1.02, sx * 1.32), FLOOR, FLOOR + 0.72, -15.3, -14.15, 'fd.console', 0.01);
    // sidestick on the outboard console
    b.setMaterial(mat([0.03, 0.03, 0.03], 0.6));
    cylinder(b, [sx * 1.16, FLOOR + 0.72, -14.95], [sx * 1.16, FLOOR + 0.82, -14.93], 0.025, { segments: 8, name: 'fd.sidestick' });
    cylinder(b, [sx * 1.16, FLOOR + 0.8, -14.93], [sx * 1.16, FLOOR + 0.95, -14.95], 0.03, { r2: 0.024, segments: 8, name: 'fd.sidestick.grip' });
    b.setMaterial(mat([0.11, 0.115, 0.125], 0.7, 0.1));
  }
  // pilot seats
  for (const hip of [fd.captainHip, fd.foHip]) {
    b.setMaterial(mat([0.06, 0.06, 0.065], 0.8));
    const hz = hip[2], hy = hip[1];
    sideExtrude(b, [[hz - 0.3, hy - 0.1], [hz + 0.12, hy - 0.12], [hz + 0.2, hy + 0.7], [hz + 0.22, hy + 0.92], [hz + 0.08, hy + 0.92], [hz + 0.06, hy + 0.02], [hz - 0.3, hy + 0.0]], hip[0] - 0.25, hip[0] + 0.25, 'fd.seat', 0.02);
    b.setMaterial(mat([0.3, 0.3, 0.31], 0.4, 0.8));
    box(b, hip[0] - 0.12, hip[0] + 0.12, FLOOR, hy - 0.12, hz - 0.15, hz + 0.1, 'fd.seat.base');
  }
  // pilots (body + head separately for the look animation)
  const pilot = (hip: V3, body: number, head: number) => {
    b.push().translate(hip[0], hip[1], hip[2]);
    const r = bakeFigure(b, SEATED_POSE, { ...PILOT_FIGURE.airline, bodyPart: body, headPart: head, segments: 12 });
    b.pop();
    return r.headPivot;
  };
  const capHead = pilot(fd.captainHip, P.capBody, P.capHead);
  const foHead = pilot(fd.foHip, P.foBody, P.foHead);

  // ---- seated passengers (sparse, hideable)
  const paxSeats: { name: string; hip: V3 }[] = [];
  const seatX = (letter: string) => ({ A: -1.47, B: -0.99, C: -0.51, D: 0.51, E: 0.99, F: 1.47 } as Record<string, number>)[letter];
  const hipOf = (row: number, letter: string): V3 => [seatX(letter), FLOOR + 0.5, ROWS[row - 1].z - 0.2];
  for (const s of ['1A', '5C', '12F', '20D', '28A']) paxSeats.push({ name: 'seat' + s, hip: hipOf(+s.slice(0, -1), s.slice(-1)) });
  if (opts.passengers) {
    const occupied = ['2F', '3C', '4A', '4B', '6D', '7F', '9C', '10E', '13A', '14D', '16F', '18B', '21C', '23E', '24A', '26D', '27F', '29C'];
    occupied.forEach((s, k) => {
      const hip = hipOf(+s.slice(0, -1), s.slice(-1));
      b.push().translate(hip[0], hip[1], hip[2]).rotateY(((k % 5) - 2) * 0.05);
      bakeFigure(b, PASSENGER_POSE, { ...passengerFigure(k * 7 + 3), bodyPart: P.pax, segments: opts.paxSegments, scale: 0.92 + 0.08 * ((k * 37) % 7) / 6 });
      b.pop();
    });
  }

  // ---- passenger doors (plug doors, slab between skin and lining) + overwing hatches
  const plug = (name: string, part: number) => {
    const op = OPENINGS.find((o) => o.name === name)!;
    const cell = shell.cells.get(name);
    const g = 0.006, gp = 0.004;
    const z0 = op.z0 + g, z1 = op.z1 - g;
    const zs: number[] = [];
    for (let k = 0; k <= 6; k++) zs.push(z0 + ((z1 - z0) * k) / 6);
    const range = (z: number): [number, number] => {
      if (cell) return [shell.psi(cell.c0, z) + gp, shell.psi(cell.c1 + 1, z) - gp];
      const a = psiAtY(z, op.y1)!, c = op.y0 < FLOOR ? thetaL(z) : psiAtY(z, op.y0)!;
      return op.side < 0 ? [a + gp, c - gp] : [-c + gp, -a - gp];
    };
    const psis = (z: number) => { const [a, c] = range(z); return Array.from({ length: 9 }, (_, k) => a + ((c - a) * k) / 8); };
    b.setPart(part).setMaterial({ color: [0.82, 0.82, 0.82], roughness: 0.32, metallic: 0, emissive: 0, livery: 1 });
    wallSlab(b, zs, psis, cell ? 0 : -0.004, SKIN_T, name);
    // door window, handle recess (doors only)
    const zc = (op.z0 + op.z1) / 2;
    if (name.startsWith('door')) {
      const yw = FLOOR + 1.42, pw = psiAtY(zc, yw)! * -op.side * -1;
      b.setMaterial(mat([0.03, 0.035, 0.04], 0.08, 0, EMISSIVE_CABIN(emissiveForNits(5, 0.04) / PHOTOMETRY.cabinLampNight)));
      const ps = op.side < 0 ? pw : -psiAtY(zc, yw)!;
      skinPatch(b, [[zc - 0.1, ps - 0.06], [zc + 0.1, ps - 0.06], [zc + 0.1, ps + 0.06], [zc - 0.1, ps + 0.06]], 0.003, 2, 2);
      const yh = FLOOR + 1.05, ph = op.side < 0 ? psiAtY(zc, yh)! : -psiAtY(zc, yh)!;
      b.setMaterial(mat([0.08, 0.08, 0.085], 0.5, 0.4));
      skinPatch(b, [[zc + 0.12, ph - 0.03], [zc + 0.3, ph - 0.03], [zc + 0.3, ph + 0.03], [zc + 0.12, ph + 0.03]], 0.003, 1, 1);
    }
  };
  plug('door1L', P.door1L); plug('door1R', P.door1R); plug('door4L', P.door4L); plug('door4R', P.door4R);
  plug('exit1L', P.exitL); plug('exit2L', P.exitL); plug('exit1R', P.exitR); plug('exit2R', P.exitR);

  // ---- deployable stairs at door 1L (rest pose = deployed)
  b.setPart(P.stairs);
  {
    const S = STAIRS, a = (S.angle * Math.PI) / 180;
    const rise = FLOOR - GROUND_Y, run = rise / Math.tan(a);
    const x0 = S.landingX, x1 = S.landingX - run, z0 = Z_DOOR1 - S.width / 2, z1 = Z_DOOR1 + S.width / 2;
    b.setMaterial(mat([0.75, 0.75, 0.74], 0.4, 0.7));
    box(b, S.landingX, S.topX, FLOOR - 0.08, FLOOR - 0.01, z0, z1, 'stairs.landing');
    const steps = Math.round(rise / 0.2);
    for (let k = 1; k < steps; k++) {
      const y = FLOOR - (rise * k) / steps, x = x0 - (run * k) / steps;
      box(b, x - 0.05, x + run / steps + 0.02, y - 0.05, y - 0.01, z0 + 0.04, z1 - 0.04, 'stairs.tread');
    }
    b.setMaterial(mat([0.55, 0.56, 0.58], 0.45, 0.6));
    for (const z of [z0 + 0.02, z1 - 0.02]) {
      tube(b, [[x0 + 0.05, FLOOR - 0.04, z], [x1, GROUND_Y + 0.1, z]], 1, { section: [[-0.12, -0.02], [0.12, -0.02], [0.12, 0.02], [-0.12, 0.02]], normal: [Math.sin(a), Math.cos(a), 0], name: 'stairs.stringer' });
      tube(b, [[S.topX - 0.05, FLOOR + 0.95, z], [x0, FLOOR + 0.95, z], [x1 + 0.3, GROUND_Y + 0.95, z]], 0.025, { segments: 8, name: 'stairs.rail' });
      for (const t of [0, 0.5, 0.92]) { const x = x0 + (x1 + 0.3 - x0) * t, y = FLOOR + (GROUND_Y - FLOOR) * t; cylinder(b, [x, y - 0.05, z], [x, y + 0.95, z], 0.02, { segments: 6, name: 'stairs.post' }); }
    }
    b.setMaterial(MATERIALS.rubber());
    for (const z of [z0 + 0.1, z1 - 0.1]) cylinder(b, [x1 + 0.15, GROUND_Y + 0.08, z - 0.03], [x1 + 0.15, GROUND_Y + 0.08, z + 0.03], 0.08, { segments: 10, name: 'stairs.wheel' });
  }
  // ---- passenger windows from inside: moulded window bezel (lining colour) with a rounded opening, a reveal tunnel
  // out to the skin and a clear inner pane (glass mesh: drawn as thin transparent glass in the interior view). The
  // aircraft shader cuts the outer skin / exterior pane inside cabinWindowOutline() while the camera is in the cabin
  // (AircraftModel.cabin.windows), so the view outside is real.
  {
    const t0 = b.triangleCount;
    const outline = cabinWindowOutline(0, 6);
    const outer = cabinWindowOutline(0.05, 6);
    const at = (zw: number, side: number, [dz, y]: V2, inset: number): V3 => {
      const ps = psiAtY(zw + dz, y, inset) ?? 0;
      return surf(zw + dz, side < 0 ? ps : -ps, inset);
    };
    for (const zw of WINDOWS) for (const side of [-1, 1] as const) {
      b.setPart(piece(zw));
      const axis: V3 = [-side, 0, 0];
      // bezel: ring between the opening and the outer rounded rect, 4 mm proud of the lining
      b.setMaterial(mat([0.8, 0.79, 0.76], 0.55, 0));
      const iIn = outline.map((q) => { const p3 = at(zw, side, q, SKIN_T + 0.004); return b.vertex(p3[0], p3[1], p3[2]); });
      const iOut = outer.map((q) => { const p3 = at(zw, side, q, SKIN_T + 0.004); return b.vertex(p3[0], p3[1], p3[2]); });
      for (let i = 0; i < outline.length; i++) { const j = (i + 1) % outline.length; quadTo(b, iIn[i], iIn[j], iOut[j], iOut[i], axis); }
      // bezel edge lip (back to the lining) so it reads as a moulded part
      const iOutL = outer.map((q) => { const p3 = at(zw, side, q, SKIN_T - 0.002); return b.vertex(p3[0], p3[1], p3[2]); });
      for (let i = 0; i < outer.length; i++) {
        const j = (i + 1) % outer.length;
        const m = at(zw, side, [(outer[i][0] + outer[j][0]) / 2, (outer[i][1] + outer[j][1]) / 2], SKIN_T + 0.004);
        const c = at(zw, side, [0, (WIN.y0 + WIN.y1) / 2], SKIN_T + 0.004);
        quadTo(b, iOut[i], iOut[j], iOutL[j], iOutL[i], sub(m, c));
      }
      // reveal tunnel from the bezel opening to just inside the skin (faces towards the window axis)
      b.setMaterial(mat([0.72, 0.71, 0.68], 0.6, 0));
      const iSkin = outline.map((q) => { const p3 = at(zw, side, q, 0.004); return b.vertex(p3[0], p3[1], p3[2]); });
      const ctr = at(zw, side, [0, (WIN.y0 + WIN.y1) / 2], SKIN_T * 0.5);
      for (let i = 0; i < outline.length; i++) {
        const j = (i + 1) % outline.length;
        const m = at(zw, side, [(outline[i][0] + outline[j][0]) / 2, (outline[i][1] + outline[j][1]) / 2], SKIN_T * 0.5);
        quadTo(b, iIn[i], iIn[j], iSkin[j], iSkin[i], sub(ctr, m));
      }
      // inner (scratch) pane, 3 cm inboard of the skin
      glass.setPart(piece(zw)).setMaterial({ color: [0.03, 0.034, 0.034], roughness: 0.04, metallic: 0, emissive: 0, livery: 0 });
      const gc = at(zw, side, [0, (WIN.y0 + WIN.y1) / 2], 0.03);
      const gId = glass.vertex(gc[0], gc[1], gc[2]);
      const gIds = outline.map((q) => { const p3 = at(zw, side, q, 0.03); return glass.vertex(p3[0], p3[1], p3[2]); });
      for (let i = 0; i < gIds.length; i++) triTo(glass, gId, gIds[i], gIds[(i + 1) % gIds.length], axis);
    }
    b.computeNormals(35, t0);
    b.markChunk('cabinWindow.bezel', t0, false);
  }

  // ---- walk surfaces (rest pose; names with "cabin" mark the fuselage as hollow for the character system)
  const W: WalkSurface[] = [];
  const quadW = (name: string, part: number, x0: number, x1: number, z0: number, z1: number, y = FLOOR) =>
    W.push({ name, part, corners: [[x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0]], normal: [0, 1, 0], grip: 1 });
  // The lining curves inwards above the shoulders, so the usable half width is set by the HEAD, not by the floor:
  // a standing person (1.78 m, 0.25 m clearance) must stay inside the lining at foot and head height.
  const HEAD_H = 1.78, WALL_GAP = 0.25;
  const safeHW = (z: number, y = FLOOR) => Math.min(halfWidthAt(z, y + 0.05, SKIN_T), halfWidthAt(z, y + HEAD_H, SKIN_T)) - WALL_GAP;
  /** Floor strip between z0 and z1 whose half width follows the wall (sub-trapezoids every 0.3 m, clipped where it gets too narrow). */
  const strip = (name: string, part: number, z0: number, z1: number, wMax = Infinity) => {
    const n = Math.max(1, Math.ceil((z1 - z0) / 0.3));
    let first = true;
    for (let k = 0; k < n; k++) {
      const za = z0 + ((z1 - z0) * k) / n, zb = z0 + ((z1 - z0) * (k + 1)) / n;
      const wa = Math.min(wMax, safeHW(za)), wb = Math.min(wMax, safeHW(zb));
      if (wa < 0.2 || wb < 0.2) continue; // nose / tail taper: no floor where a person would not fit
      W.push({ name: first ? name : `${name}~${k}`, part, corners: [[-wa, FLOOR, za], [-wb, FLOOR, zb], [wb, FLOOR, zb], [wa, FLOOR, za]], normal: [0, 1, 0], grip: 1 });
      first = false;
    }
  };
  /** Narrowest safe half width over a z range. */
  const minHW = (z0: number, z1: number) => { let m = Infinity; for (let k = 0; k <= 8; k++) m = Math.min(m, safeHW(z0 + ((z1 - z0) * k) / 8)); return Math.max(0.2, m); };
  strip('cabinFloorFD', piece(-14.5), -15.45, -13.58);
  quadW('cabinFloorFDdoor', piece(-13.6), -0.36, 0.36, -13.62, -13.5);
  quadW('cabinFloorFwdAisle', piece(-13), -0.4, 0.4, -13.55, -12.5);
  const dW = minHW(Z_DOOR1 - 0.4, Z_DOOR1 + 0.4);
  strip('cabinFloorDoor1', piece(-12), -12.55, -11.35);
  quadW('cabinAisleFwd', piece(-8), -0.26, 0.26, -11.4, Z_EXITS[0] - 0.22);
  for (let k = 0; k < Z_EXITS.length; k++) {
    const ze = Z_EXITS[k];
    strip(`cabinExitRow${k + 1}`, piece(ze), ze - 0.24, ze + 0.24);
    if (k === 0) quadW('cabinAisleExits', piece(ze), -0.26, 0.26, ze + 0.22, Z_EXITS[1] - 0.22);
  }
  quadW('cabinAisleAft', piece(5), -0.26, 0.26, Z_EXITS[1] + 0.22, 12.5);
  quadW('cabinFloorAftLavs', piece(13), -0.4, 0.4, 12.4, 13.8);
  const aW = minHW(Z_DOOR4 - 0.4, Z_DOOR4 + 0.4);
  strip('cabinFloorDoor4', piece(14.5), 13.75, 15.36);
  // door 1L threshold + stairs (the door opening itself is cut into the lining: no wall clearance needed there)
  const sill = halfWidthAt(Z_DOOR1, FLOOR, 0);
  quadW('cabinDoor1L', piece(Z_DOOR1), -sill - 0.02, -dW + 0.02, Z_DOOR1 - 0.38, Z_DOOR1 + 0.38);
  // door 4L threshold (aft cabin narrows: the strip runs from the galley floor out to the sill)
  {
    const s4 = halfWidthAt(Z_DOOR4 + 0.38, FLOOR + 0.05, 0) - 0.03;
    quadW('cabinDoor4L', piece(Z_DOOR4), -s4 - 0.02, -aW + 0.02, Z_DOOR4 - 0.38, Z_DOOR4 + 0.38);
  }
  quadW('stairsLanding1L', P.stairs, STAIRS.landingX, -sill - 0.02, Z_DOOR1 - 0.45, Z_DOOR1 + 0.45);
  {
    const run = (FLOOR - GROUND_Y) / Math.tan((STAIRS.angle * Math.PI) / 180), x0 = STAIRS.landingX, x1 = x0 - run;
    const z0 = Z_DOOR1 - 0.45, z1 = Z_DOOR1 + 0.45;
    W.push({ name: 'stairs1L', part: P.stairs, corners: [[x1, GROUND_Y, z0], [x1, GROUND_Y, z1], [x0, FLOOR, z1], [x0, FLOOR, z0]], normal: [Math.sin((STAIRS.angle * Math.PI) / 180), Math.cos((STAIRS.angle * Math.PI) / 180), 0], grip: 0.9 });
  }
  // overwing exit sills (step up to the hatch)
  for (const sx of [-1, 1]) {
    const x0 = halfWidthAt(Z_EXITS[0], EXIT.y0, SKIN_T) - 0.05, x1 = halfWidthAt(Z_EXITS[0], EXIT.y0, 0) + 0.04;
    const a = sx < 0 ? -x1 : x0, c = sx < 0 ? -x0 : x1;
    for (let k = 0; k < Z_EXITS.length; k++) quadW(`cabinExitSill${k + 1}${sx < 0 ? 'L' : 'R'}`, piece(Z_EXITS[k]), a, c, Z_EXITS[k] - 0.22, Z_EXITS[k] + 0.22, EXIT.y0);
  }
  return { walk: W, seatCount, capHead, foHead, paxSeats };
}
