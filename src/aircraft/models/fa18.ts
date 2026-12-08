// McDonnell Douglas F/A-18C Hornet (Swiss Air Force, J-5011) – fully procedural exterior model.
//
// Body frame: +X right, +Y up, −Z nose, origin at the CG (≈ 25 % MAC), same as src/sim/aircraft/fa18.ts.
// Public data: length 17.07 m, span 11.43 m over the tip rails (12.31 m with AIM-9), height 4.66 m,
// wing area 37.16 m², LE sweep 26.7°, twin 20°-canted fins, all-moving stabilators (2° anhedral).
// The wing planform is exactly the sim's (root chord 4.82 at the centreline, tip 1.68 at 5.715 m,
// root LE at z = −1.955) – the fuselage was laid out around it from 3-view proportions:
//   x_n = distance from the radome tip (z = NOSE_Z + x_n): radome joint 1.95, windscreen 2.95–3.5,
//   eye 3.82, canopy end 6.45, intake lips 6.45, LERX/wing LE junction 7.37, fin root LE 11.0,
//   stabilator root LE 13.9, nozzle exits 16.4, stabilator tip TE 17.07.
import type { AircraftState } from '../../sim/types';
import {
  bakeFigure, PILOT_FIGURE, canopy, cylinder, extrudeOutline, figureJointPosition, finalizeParts, hingeAnim, lathe, loft, MATERIALS,
  MeshBuilder, mHinge, mirrorDecal, mirrorHinge, mirrorPivot, mMul, naca6like, PartList, plate, SEATED_POSE, seq, sphere,
  superellipse, tube, tubProfile, NAV_GREEN, NAV_RED, NAV_WHITE, STROBE_WHITE, SOOT, OIL, vAdd, vCross, vDot, vNorm, vScale, vSub, wheel, wing,
  type AircraftModel, type Airfoil, type AnimContext, type DecalDef, type LightDef, type LoftResult, type Livery, type M4,
  type Material, type PaintRegion, type PartDef, type RGB, type SurfaceHinge, type V2, type V3, type WalkSurface, type WingResult,
} from '../lib';
import { emissiveForNits } from '../render/emission';
import { registerAircraftModel } from '../render/system';

const DEG = Math.PI / 180;
/** z of the radome tip; x_n (distance from the nose) → body z. */
const NOSE_Z = -8.42;
const X = (xn: number) => NOSE_Z + xn;

/** Key geometry in body coordinates (m). Reconciled with AIRCRAFT_INFO.fa18 in src/sim. */
export const FA18_GEOMETRY = {
  length: 17.07,
  /** Over the AIM-9 fins (bounding box); 11.43 over the tip launch rails. */
  span: 12.31,
  spanRails: 11.43,
  height: 4.66,
  /** Wheel contact points, gear fully extended (nose, left main, right main) – identical to the sim. */
  wheels: [[0, -2.0, -4.6], [-1.55, -2.0, 0.85], [1.55, -2.0, 0.85]] as [V3, V3, V3],
  wheelRadius: { nose: 0.28, main: 0.38 },
  /** Strut travel (m, vertical at the wheel) for gearCompression = 1 (sim: 0.45 / 0.38). */
  strutTravel: { nose: 0.45, main: 0.38 },
  groundY: -2.0,
  /** Pilot eye point (sim eyePoint). */
  eye: [0, 0.95, -4.6] as V3,
  noseZ: NOSE_Z,
  /** Nozzle exit centres and exit radius (mil power). */
  exhausts: [[-0.5, -0.15, 7.98], [0.5, -0.15, 7.98]] as [V3, V3],
  nozzleRadius: 0.34,
  wingtips: [[-5.6, -0.1, 2.55], [5.6, -0.1, 2.55]] as [V3, V3],
  /** Wing reference (sim): LE at the centreline, chords, semispan, sweep, dihedral (deg), area. */
  wing: { rootLE: [0, 0.2, -1.955] as V3, rootChord: 4.82, tipChord: 1.68, semispan: 5.715, sweepLE: 26.7, dihedral: -3, area: 37.16, mac: 3.51 },
} as const;

const G = FA18_GEOMETRY;
const GROUND_Y = G.groundY;
/**
 * Swiss two-tone grey (linear RGB): FS 36375 light ghost grey (sides / under surfaces), FS 36320 dark ghost grey
 * (upper surfaces). Both slightly blue: under warm low sun a neutral grey reads olive.
 */
const LIGHT_GREY: RGB = [0.228, 0.252, 0.288];
const DARK_GREY: RGB = [0.094, 0.108, 0.134];

// ---------------------------------------------------------------- station tables
// core fuselage: x_n, width, top, bottom, y of max width, nTop, nBottom, cockpit tub depth (0..1)
// The radome is a full, slightly drooped ogive (≈0.86 m wide at the 1.95 m joint) so the nose reads short and
// blunt; the cockpit sections are boxy at the top (high nTop) so the canopy sill is ≈0.8–0.9 m wide.
const CORE: number[][] = [
  [0.1, 0.16, -0.24, -0.42, -0.33, 2.0, 2.0, 0],
  [0.4, 0.4, -0.12, -0.55, -0.32, 2.0, 2.0, 0],
  [0.8, 0.58, 0.0, -0.64, -0.3, 2.1, 2.1, 0],
  [1.3, 0.72, 0.13, -0.71, -0.27, 2.2, 2.4, 0],
  [1.95, 0.84, 0.27, -0.78, -0.22, 2.4, 2.6, 0],
  [2.5, 0.93, 0.4, -0.83, -0.18, 2.7, 2.9, 0],
  [2.95, 1.0, 0.52, -0.86, -0.14, 3.4, 3.1, 0],
  // last closed section: the plain → tub transition (which sags the skin) is confined to 3.26–3.3, under the
  // glare shield
  [3.18, 1.04, 0.575, -0.875, -0.117, 5.0, 3.2, 0],
  [3.27, 1.046, 0.55, -0.879, -0.112, 5.4, 3.2, 0],
  [3.3,1.05, 0.61, -0.88, -0.11, 5.5, 3.2, 1],
  [3.9, 1.09, 0.63, -0.89, -0.09, 6.5, 3.3, 1],
  [4.6, 1.12, 0.63, -0.89, -0.08, 6.5, 3.4, 1],
  [5.3, 1.14, 0.63, -0.89, -0.08, 6.0, 3.4, 1],
  [5.8, 1.16, 0.63, -0.89, -0.08, 4.6, 3.4, 0],
  [6.4, 1.2, 0.64, -0.88, -0.08, 3.2, 3.4, 0],
  [7.3, 1.42, 0.6, -0.87, -0.08, 2.8, 3.6, 0],
  [8.2, 1.78, 0.54, -0.86, -0.07, 2.6, 3.8, 0],
  [9.2, 2.12, 0.48, -0.85, -0.05, 2.5, 4.0, 0],
  [10.3, 2.32, 0.44, -0.84, -0.04, 2.4, 4.0, 0],
  [11.5, 2.34, 0.42, -0.8, -0.03, 2.4, 4.0, 0],
  [12.7, 2.24, 0.38, -0.74, -0.03, 2.4, 3.6, 0],
  [13.9, 2.08, 0.32, -0.64, -0.06, 2.4, 3.2, 0],
  [14.9, 1.96, 0.25, -0.55, -0.1, 2.5, 3.0, 0],
  [15.65, 1.9, 0.18, -0.48, -0.14, 2.6, 2.8, 0],
];
const CUT_NOSE = X(1.95), CUT_FRONT = X(6.3), CUT_AFT = X(11.2);

// leading-edge root extension: x_n, half-width, edge y, thickness above / below the edge
const LERX: number[][] = [
  [1.9, 0.36, -0.02, 0.05, 0.05],
  [2.5, 0.5, 0.08, 0.07, 0.06],
  [3.2, 0.61, 0.2, 0.09, 0.07],
  [4.0, 0.7, 0.27, 0.1, 0.07],
  [5.0, 0.85, 0.29, 0.1, 0.07],
  [6.0, 1.07, 0.26, 0.09, 0.07],
  [6.7, 1.32, 0.21, 0.08, 0.06],
  [7.1, 1.55, 0.17, 0.065, 0.05],
  [7.4, 1.8, 0.14, 0.05, 0.04],
  [7.85, 1.78, 0.115, 0.03, 0.03],
];

// dorsal spine: x_n, width, top
const SPINE: number[][] = [
  [5.6, 0.4, 0.62], [6.4, 0.62, 0.74], [7.5, 0.68, 0.69], [9.0, 0.7, 0.63], [10.5, 0.72, 0.58],
  [12.0, 0.72, 0.53], [13.3, 0.66, 0.47], [14.4, 0.52, 0.38], [15.2, 0.3, 0.28],
];

// intake / nacelle (right): x_n, centre x, width, top, bottom
const INTAKE_XN = 6.45, DUCT_END_XN = 7.6;
const NACELLE: number[][] = [
  [INTAKE_XN, 1.0, 0.66, 0.205, -0.63],
  [7.0, 1.0, 0.7, 0.17, -0.72],
  [7.85, 0.99, 0.71, 0.11, -0.79],
  [9.0, 0.96, 0.66, 0.1, -0.82],
  [10.0, 0.93, 0.6, 0.1, -0.82],
  [11.0, 0.9, 0.52, 0.1, -0.8],
];

// canopy: x_n, sill y, top y, max half width (windscreen up to the bow at 3.5)
const BOW_XN = 3.5;
const CANOPY_T: number[][] = [
  [2.95, 0.44, 0.5, 0.3], [3.15, 0.5, 0.78, 0.38], [3.35, 0.55, 1.0, 0.44], [3.5, 0.55, 1.1, 0.47],
  [3.8, 0.55, 1.19, 0.49], [4.1, 0.55, 1.24, 0.5], [4.5, 0.55, 1.25, 0.5], [4.9, 0.55, 1.22, 0.5], [5.3, 0.55, 1.15, 0.48],
  [5.7, 0.55, 1.03, 0.44], [6.1, 0.55, 0.88, 0.38], [6.45, 0.58, 0.76, 0.32],
];
const CANOPY_PIVOT: V3 = [0, 0.68, X(6.38)];

// main gear (right): trunnion, knee, inner axle end, wheel centre; stowed wheel centre
const MG_T: V3 = [1.12, -0.62, 1.25];
const MG_K: V3 = [1.34, -1.42, 0.62];
const MG_H: V3 = [1.36, -1.62, 0.85];
const MG_A: V3 = [1.55, GROUND_Y + 0.38, 0.85];
// nose gear: trunnion and axle
const NG_T: V3 = [0, -0.66, -4.36];
const NG_A: V3 = [0, GROUND_Y + 0.28, -4.6];
const NG_RETRACT = 92 * DEG;

// nozzles
const NOZ_X = 0.5, NOZ_Y = -0.15, NOZ_Z0 = 7.3, NOZ_Z1 = 7.98, NOZ_RP = 0.4;

// pilot hip placed so that the figure's eye lands on the sim eye point
const HEAD_LOCAL = figureJointPosition(SEATED_POSE, 'head');
const HIP: V3 = [0, G.eye[1] - 0.12 - HEAD_LOCAL[1], G.eye[2] + 0.1 - HEAD_LOCAL[2]];

const thinAF = (t: number, camber = 0): Airfoil => naca6like({ thickness: t, maxThicknessAt: 0.4, camber, camberAt: 0.45 }, 61);

/** Piecewise-linear lookup in a table whose first column is the key. */
function lookup(tab: number[][], x: number, col: number): number {
  if (x <= tab[0][0]) return tab[0][col];
  for (let i = 1; i < tab.length; i++) {
    if (x <= tab[i][0]) { const t = (x - tab[i - 1][0]) / (tab[i][0] - tab[i - 1][0]); return tab[i - 1][col] + (tab[i][col] - tab[i - 1][col]) * t; }
  }
  return tab[tab.length - 1][col];
}

/** Half width of the (tub-free) core superellipse at x_n and height y, stations interpolated linearly. */
export function coreHalfWidthAnalytic(xn: number, y: number): number {
  const w = lookup(CORE, xn, 1), top = lookup(CORE, xn, 2), bot = lookup(CORE, xn, 3), yw = lookup(CORE, xn, 4);
  const up = y >= yw;
  const h = up ? top - yw : yw - bot, n = lookup(CORE, xn, up ? 5 : 6);
  const r = Math.min(1, Math.abs(y - yw) / h);
  return (w / 2) * Math.pow(1 - Math.pow(r, n), 1 / n);
}

/** Canopy glass half width at its sill for each CANOPY_T station (x_n, half width), as built. */
const CANOPY_HW: number[][] = CANOPY_T.map(([xn, sill, , hwMax]) => [xn, Math.max(0.2, Math.min(hwMax, coreHalfWidthAnalytic(xn, sill) - 0.006))]);

/** LERX section: flat lens with knife edges at ±hw (CCW from the top centre, points dense at the edges). */
function lerxProfile(hw: number, ye: number, ht: number, hb: number, n: number): V2[] {
  const f = (s: number) => Math.pow(Math.max(0, 1 - s * s), 0.75);
  const q = n / 4, pts: V2[] = [];
  for (let i = 0; i < q; i++) { const s = Math.sin((Math.PI / 2) * (i / q)); pts.push([-hw * s, ye + ht * f(s)]); }
  for (let i = 0; i < 2 * q; i++) { const s = -Math.cos(Math.PI * (i / (2 * q))); pts.push([hw * s, ye - hb * f(s)]); }
  for (let i = 0; i < q; i++) { const s = Math.cos((Math.PI / 2) * (i / q)); pts.push([hw * s, ye + ht * f(s)]); }
  return pts;
}

/** D-shaped intake / nacelle section (right side): flat-ish inboard side, round outboard (CCW from the top). */
function dShape(cx: number, w: number, top: number, bot: number, n: number, nIn = 7, nOut = 2.3, nV = 2.6): V2[] {
  const a = w / 2, cy = (top + bot) / 2, h = (top - bot) / 2;
  const pts: V2[] = [];
  for (let i = 0; i < n; i++) {
    const th = Math.PI / 2 + (2 * Math.PI * i) / n;
    const c = Math.cos(th), s = Math.sin(th);
    const e = c >= 0 ? nOut : nIn;
    pts.push([cx + a * Math.sign(c) * Math.pow(Math.abs(c), 2 / e), cy + h * Math.sign(s) * Math.pow(Math.abs(s), 2 / nV)]);
  }
  return pts;
}
const nacelleAt = (xn: number, n: number) => dShape(lookup(NACELLE, xn, 1), lookup(NACELLE, xn, 2), lookup(NACELLE, xn, 3), lookup(NACELLE, xn, 4), n);

/** Overwrite UVs (metres) of vertices from v0 on – plates/custom solids that are painted need panel-line UVs. */
function planarUV(b: MeshBuilder, v0: number, f: (x: number, y: number, z: number) => [number, number]) {
  for (let i = v0; i < b.vertexCount; i++) { const [u, v] = f(b.pos[i * 3], b.pos[i * 3 + 1], b.pos[i * 3 + 2]); b.uv[i * 2] = u; b.uv[i * 2 + 1] = v; }
}

/** Plate whose outer face points along `out`. */
function plateFacing(b: MeshBuilder, q: [V3, V3, V3, V3], out: V3, t: number, name: string) {
  const n = vCross(vSub(q[1], q[0]), vSub(q[3], q[0]));
  const qq: [V3, V3, V3, V3] = vDot(n, out) < 0 ? [q[3], q[2], q[1], q[0]] : q;
  const v0 = b.vertexCount;
  plate(b, qq, t, name);
  planarUV(b, v0, (x, y, z) => [x + y * 0.7, z]);
}

/** Thin light strip lying on a surface (centre, along direction, outward normal). */
function strip(b: MeshBuilder, c: V3, along: V3, nrm: V3, L: number, W: number, t = 0.006) {
  const a = vNorm(along), n = vNorm(nrm), s = vCross(n, a);
  const cc = vAdd(c, vScale(n, t * 0.6));
  const P = (i: number, j: number) => vAdd(cc, vAdd(vScale(a, (i * L) / 2), vScale(s, (j * W) / 2)));
  plate(b, [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)], t, 'slime');
}

/**
 * Closed annular intake: rounded lip (outer → inner), inner duct to zE, back wall, outer skin forward.
 * Profiles must correspond point by point (same generator / count).
 */
function ductSolid(b: MeshBuilder, oL: V2[], iL: V2[], oE: V2[], iE: V2[], zL: number, zE: number, lipSegs: number, along: number, matOut: Partial<Material>, matIn: Partial<Material>) {
  const n = oL.length;
  const t0 = b.triangleCount;
  const ids: number[][] = [];
  let u = 0;
  for (let i = 0; i < n; i++) {
    if (i > 0) u += Math.hypot(oL[i][0] - oL[i - 1][0], oL[i][1] - oL[i - 1][1]);
    const O = oL[i], I = iL[i], OE = oE[i], IE = iE[i];
    const M: V2 = [(O[0] + I[0]) / 2, (O[1] + I[1]) / 2];
    const d: V2 = [O[0] - M[0], O[1] - M[1]];
    const r = Math.max(0.004, Math.hypot(d[0], d[1]));
    const pts: [number, number, number, boolean][] = [];
    for (let k = 0; k <= lipSegs; k++) {
      const a = (Math.PI * k) / lipSegs;
      pts.push([M[0] + d[0] * Math.cos(a), M[1] + d[1] * Math.cos(a), zL + r - r * Math.sin(a), k <= lipSegs / 2]);
    }
    for (let k = 1; k <= along; k++) { const t = k / along; pts.push([I[0] + (IE[0] - I[0]) * t, I[1] + (IE[1] - I[1]) * t, zL + r + (zE - zL - r) * t, false]); }
    pts.push([(IE[0] + OE[0]) / 2, (IE[1] + OE[1]) / 2, zE, false]);
    pts.push([OE[0], OE[1], zE, true]);
    for (let k = 1; k < along; k++) { const t = k / along; pts.push([OE[0] + (O[0] - OE[0]) * t, OE[1] + (O[1] - OE[1]) * t, zE + (zL + r - zE) * t, true]); }
    ids.push(pts.map((p) => { b.setMaterial(p[3] ? matOut : matIn); return b.vertex(p[0], p[1], p[2], 0, 1, 0, u, p[2]); }));
  }
  const m = ids[0].length;
  for (let i = 0; i < n; i++) {
    const a = ids[i], c = ids[(i + 1) % n];
    for (let k = 0; k < m; k++) { const k1 = (k + 1) % m; b.quad(a[k], c[k], c[k1], a[k1]); }
  }
  b.markChunk('intake.duct', t0, true);
  b.computeNormals(50, t0);
}

/**
 * Closed angular sector of a cone shell (nozzle petal): angles at the base and exit, inner/outer radii at base and exit.
 * Built as 4 separate faces + 2 end caps (hard edges, own materials).
 */
function sectorSolid(b: MeshBuilder, cx: number, cy: number, z0: number, z1: number, aBase: [number, number], aExit: [number, number], rIn: [number, number], rOut: [number, number], m: number, matOut: Partial<Material>, matIn: Partial<Material>) {
  const t0 = b.triangleCount;
  const P = (r: number, a: number, z: number): V3 => [cx + r * Math.cos(a), cy + r * Math.sin(a), z];
  const corner = (k: number, j: number): V3 => {
    const t = j / m;
    const a0 = aBase[0] + (aBase[1] - aBase[0]) * t, a1 = aExit[0] + (aExit[1] - aExit[0]) * t;
    switch (k % 4) {
      case 0: return P(rOut[0], a0, z0);
      case 1: return P(rOut[1], a1, z1);
      case 2: return P(rIn[1], a1, z1);
      default: return P(rIn[0], a0, z0);
    }
  };
  for (let k = 0; k < 4; k++) {
    b.setMaterial(k < 2 ? matOut : matIn);
    const A: number[] = [], B: number[] = [];
    for (let j = 0; j <= m; j++) { const p = corner(k, j), q = corner(k + 1, j); A.push(b.vertex(p[0], p[1], p[2])); B.push(b.vertex(q[0], q[1], q[2])); }
    for (let j = 0; j < m; j++) b.quad(A[j], A[j + 1], B[j + 1], B[j]);
  }
  b.setMaterial(matOut);
  const cap = (j: number, rev: boolean) => {
    const ids = [0, 1, 2, 3].map((k) => { const p = corner(k, j); return b.vertex(p[0], p[1], p[2]); });
    if (rev) b.quad(ids[3], ids[2], ids[1], ids[0]); else b.quad(ids[0], ids[1], ids[2], ids[3]);
  };
  cap(0, false);
  cap(m, true);
  b.markChunk('nozzle.petal', t0, true);
  b.computeNormals(35, t0);
}

/** Main-gear retraction kinematics (right side): hinge axis/angle at the trunnion and the wheel twist about T→A. */
function mainGearKinematics() {
  const TA = vSub(MG_A, MG_T);
  const L = Math.hypot(TA[0], TA[1], TA[2]);
  // stowed wheel centre: inboard/up in the nacelle bottom, aft of the trunnion, same distance from T
  const dx = 0.75 - MG_T[0], dy = -0.5 - MG_T[1];
  const S: V3 = [0.75, -0.5, MG_T[2] + Math.sqrt(Math.max(0.01, L * L - dx * dx - dy * dy))];
  const TS = vSub(S, MG_T);
  const axis = vNorm(vCross(TA, TS));
  const angle = Math.acos(Math.max(-1, Math.min(1, vDot(TA, TS) / (L * L))));
  // twist about the T→A line so the stowed wheel lies flat (axle vertical)
  const uTA = vNorm(TA);
  const rot = (v: V3, ax: V3, a: number): V3 => {
    const c = Math.cos(a), s = Math.sin(a), d = vDot(ax, v), cr = vCross(ax, v);
    return [v[0] * c + cr[0] * s + ax[0] * d * (1 - c), v[1] * c + cr[1] * s + ax[1] * d * (1 - c), v[2] * c + cr[2] * s + ax[2] * d * (1 - c)];
  };
  let best = 0, bestY = -1;
  for (let k = -180; k <= 180; k++) {
    const a = k * DEG;
    const ax = rot(rot([1, 0, 0], uTA, a), axis, angle);
    const y = Math.abs(ax[1]) - 0.002 * Math.abs(k) / 180;
    if (y > bestY) { bestY = y; best = a; }
  }
  return { axis, angle, twist: best, uTA, stow: S };
}
const MGK = mainGearKinematics();

/** Part indices of the F/A-18 (stable; use names via model.parts for other code). */
function makeParts() {
  const pl = new PartList();
  const Z: V3 = [0, 0, 0], AX: V3 = [1, 0, 0];
  const S = (name: string, parent: string, mass: number, extra: Partial<PartDef> = {}) => pl.add({ name, parent, pivot: Z, axis: AX, mass, ...extra });
  const B = { breakable: true };
  const P = {
    fusNose: S('fuselageNose', 'root', 90, B),
    fusFront: S('fuselageFront', 'root', 1500, B),
    fusCentre: S('fuselageCentre', 'root', 2700, B),
    fusAft: S('fuselageAft', 'root', 3300, B),
    wingInnerR: S('wingInnerR', 'fuselageCentre', 620, B),
    wingOuterR: S('wingOuterR', 'wingInnerR', 210, B),
    wingInnerL: S('wingInnerL', 'fuselageCentre', 620, B),
    wingOuterL: S('wingOuterL', 'wingInnerL', 210, B),
    lefInnerR: S('lefInnerR', 'wingInnerR', 40, B),
    lefOuterR: S('lefOuterR', 'wingOuterR', 30, B),
    lefInnerL: S('lefInnerL', 'wingInnerL', 40, B),
    lefOuterL: S('lefOuterL', 'wingOuterL', 30, B),
    flapR: S('flapR', 'wingInnerR', 60, B),
    flapL: S('flapL', 'wingInnerL', 60, B),
    aileronR: S('aileronR', 'wingOuterR', 35, B),
    aileronL: S('aileronL', 'wingOuterL', 35, B),
    aim9R: S('aim9R', 'wingOuterR', 85, { breakable: true, tags: ['store'] }),
    aim9L: S('aim9L', 'wingOuterL', 85, { breakable: true, tags: ['store'] }),
    stabR: S('stabR', 'fuselageAft', 180, B),
    stabL: S('stabL', 'fuselageAft', 180, B),
    finR: S('finR', 'fuselageAft', 150, B),
    finL: S('finL', 'fuselageAft', 150, B),
    rudderR: S('rudderR', 'finR', 25, B),
    rudderL: S('rudderL', 'finL', 25, B),
    canopy: S('canopy', 'fuselageFront', 120, B),
    speedBrake: S('speedBrake', 'fuselageAft', 40, B),
    noseLeg: S('noseLeg', 'fuselageFront', 80, { breakable: true, tags: ['gear'] }),
    noseSteer: S('noseSteer', 'noseLeg', 5, { tags: ['gear'] }),
    noseSlider: S('noseSlider', 'noseSteer', 25, { tags: ['gear'] }),
    noseWheel: S('noseWheel', 'noseSlider', 20, { tags: ['gear'] }),
    noseDoorL: S('noseDoorL', 'fuselageFront', 8, B),
    noseDoorR: S('noseDoorR', 'fuselageFront', 8, B),
    mainLegR: S('mainLegR', 'fuselageCentre', 120, { breakable: true, tags: ['gear'] }),
    mainSliderR: S('mainSliderR', 'mainLegR', 40, { tags: ['gear'] }),
    mainWheelR: S('mainWheelR', 'mainSliderR', 45, { tags: ['gear'] }),
    mainDoorR: S('mainDoorR', 'fuselageCentre', 12, B),
    mainLegL: S('mainLegL', 'fuselageCentre', 120, { breakable: true, tags: ['gear'] }),
    mainSliderL: S('mainSliderL', 'mainLegL', 40, { tags: ['gear'] }),
    mainWheelL: S('mainWheelL', 'mainSliderL', 45, { tags: ['gear'] }),
    mainDoorL: S('mainDoorL', 'fuselageCentre', 12, B),
    petalsR: [0, 1, 2, 3].map((k) => S('nozzlePetalsR' + k, 'fuselageAft', 10, { tags: ['nozzle'] })),
    petalsL: [0, 1, 2, 3].map((k) => S('nozzlePetalsL' + k, 'fuselageAft', 10, { tags: ['nozzle'] })),
    hook: S('hook', 'fuselageAft', 40, B),
    ladder: S('ladder', 'fuselageFront', 8),
    tank: S('centreTank', 'fuselageCentre', 250, { breakable: true, tags: ['store'] }),
    wingTankR: S('wingTankR', 'wingInnerR', 250, { breakable: true, tags: ['store'] }),
    wingTankL: S('wingTankL', 'wingInnerL', 250, { breakable: true, tags: ['store'] }),
    stick: S('stick', 'fuselageFront', 0.5),
    /** Exterior stand-ins of cockpit items (glare shield, panel, pedestal, HUD, seat handle): hidden in first person. */
    cockpitExt: S('cockpitExterior', 'fuselageFront', 15),
    pilotBody: S('pilotBody', 'fuselageFront', 85, { tags: ['pilot', 'seat:pilot'] }),
    pilotHead: S('pilotHead', 'pilotBody', 5, { tags: ['pilot', 'seat:pilot'] }),
  };
  return { pl, P };
}
type Parts = ReturnType<typeof makeParts>['P'];

interface BuildOut {
  b: MeshBuilder;
  glass: MeshBuilder;
  hinges: Record<string, SurfaceHinge>;
  headPivot: V3;
  walk: WalkSurface[];
  core: LoftResult;
  lerx: LoftResult;
  spine: LoftResult;
  nacelle: LoftResult;
  wr: WingResult;
  fr: WingResult;
  wingPoint: (x: number, chord: number, side: 'upper' | 'lower') => V3;
  stabPivot: V3;
  stabAxis: V3;
  speedBrakeHinge: V3;
  noseDoorHinge: { y: number; x: number; z: number };
  mainDoorHinge: V3;
  ladderHinge: V3;
  lights: { navR: V3; tailR: V3; strobeR: V3; slime: { pos: V3; part: 'nose' | 'fin' | 'wing' }[]; landing: V3; taxi: V3 };
}

/** Build the meshes at a level of detail (1 = hero, ~0.45 = LOD1). */
function buildMeshes(detail: number, P: Parts, opts: { centreTank: boolean; wingTanks: boolean }): BuildOut {
  const d = (n: number, min = 3) => Math.max(min, Math.round(n * detail));
  const even = (n: number) => 2 * Math.max(4, Math.round((n * detail) / 2));
  const quad4 = (n: number) => 4 * Math.max(3, Math.round((n * detail) / 4));
  const b = new MeshBuilder();
  const glass = new MeshBuilder();
  const paint = (g: number): Partial<Material> => ({ ...MATERIALS.paint(g) });
  const darkMetal: Partial<Material> = { color: [0.12, 0.11, 0.1], roughness: 0.5, metallic: 0.85, emissive: 0, livery: 0 };
  const gearWhite: Partial<Material> = { color: [0.62, 0.62, 0.6], roughness: 0.45, metallic: 0, emissive: 0, livery: -1 };
  const ductWhite: Partial<Material> = { color: [0.5, 0.5, 0.49], roughness: 0.55, metallic: 0, emissive: 0, livery: -1 };
  const black: Partial<Material> = MATERIALS.blackMatte();
  // electroluminescent formation strips ("slime lights"): a few cd/m² – a soft green line at night, nothing by day
  const slimeMat: Partial<Material> = { color: [0.42, 0.62, 0.3], roughness: 0.35, metallic: 0, emissive: emissiveForNits(3, 0.62), livery: 0 };
  const hinges: Record<string, SurfaceHinge> = {};

  // ------------------------------------------------------------ core fuselage (nose / front / centre / aft pieces)
  const ring = quad4(128);
  b.setPart(P.fusNose).setMaterial(paint(1));
  const core = loft(b, CORE.map(([xn, w, top, bot, yw, nT, nB, tub]) => {
    const base = { width: w, heightTop: top - yw, heightBottom: yw - bot, nTop: nT, nBottom: nB, yOffset: yw, n: ring };
    return { z: X(xn), profile: tub > 0 ? tubProfile({ ...base, tubHalfWidth: 0.41, floorY: -0.2, depth: tub, wall: 0.02 }) : superellipse(base) };
  }), {
    segments: d(5, 2), start: { type: 'round', length: 0.12, segments: d(5, 3) }, end: { type: 'flat' }, name: 'fuselage', smoothAngle: 42,
    capMaterial: { color: [0.05, 0.05, 0.05], roughness: 0.6, metallic: 0.4, livery: 0 },
    cuts: [{ z: CUT_NOSE, part: P.fusFront, name: 'fuselage.front' }, { z: CUT_FRONT, part: P.fusCentre, name: 'fuselage.centre' }, { z: CUT_AFT, part: P.fusAft, name: 'fuselage.aft' }],
  });
  const coreTop = (z: number, x = 0) => core.topAt(z, x) ?? 0;
  const coreBottom = (z: number, x = 0) => core.bottomAt(z, x) ?? -0.8;
  const coreHW = (z: number, y: number) => core.halfWidthAt(z, y) ?? 0.3;

  // dorsal spine
  b.setPart(P.fusFront).setMaterial(paint(1));
  const spine = loft(b, SPINE.map(([xn, w, top]) => {
    const yc = top - 0.18;
    return { z: X(xn), profile: superellipse({ width: w, heightTop: top - yc, heightBottom: 0.25, nTop: 2.5, nBottom: 2, yOffset: yc, n: even(56) }) };
  }), {
    segments: d(4, 2), start: { type: 'point', length: 0.3, segments: 3 }, end: { type: 'point', length: 0.35, segments: d(4, 3) }, name: 'spine', smoothAngle: 45,
    cuts: [{ z: CUT_FRONT, part: P.fusCentre, name: 'spine.centre' }, { z: CUT_AFT, part: P.fusAft, name: 'spine.aft' }],
  });

  // leading-edge root extensions (one lens-shaped loft through the fuselage, both sides)
  b.setPart(P.fusFront).setMaterial(paint(5));
  const lerx = loft(b, LERX.map(([xn, hw, ye, ht, hb]) => ({ z: X(xn), profile: lerxProfile(hw, ye, ht, hb, quad4(112)) })), {
    segments: d(5, 2), start: { type: 'flat' }, end: { type: 'flat' }, name: 'lerx', smoothAngle: 55,
    cuts: [{ z: CUT_FRONT, part: P.fusCentre, name: 'lerx.centre' }],
  });

  // ------------------------------------------------------------ cockpit (instrument panel, seat, stick, pilot)
  // Everything the first-person cockpit (cockpit/cockpits/fa18.ts) duplicates lives in 'cockpitExterior', which
  // the CockpitSystem hides in first person (hideExteriorParts) – no exterior HUD/glare shield shining through.
  b.setPart(P.cockpitExt).setMaterial(black);
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, bevel = 0.01, name = 'cockpit.box') => {
    b.push().translate((x0 + x1) / 2, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[z0, y0], [z1, y0], [z1, y1], [z0, y1]], x1 - x0, { bevel, name });
    b.pop();
  };
  // glare shield: lofted so its upper corners stay inside the windscreen (a plain box pokes through the glass)
  {
    const inside = 0.025;
    loft(b, [3.0, 3.12, 3.25, 3.38].map((xn) => {
      const sill = lookup(CANOPY_T, xn, 1), top = lookup(CANOPY_T, xn, 2);
      const hw = lookup(CANOPY_HW, xn, 1);
      const hb = Math.min(0.4, hw - inside);
      const yt = Math.min(0.6, top - 0.03);
      const ry = Math.max(0, (yt - sill) / (top - sill));
      const ht = Math.max(0.05, hw * Math.pow(1 - Math.pow(ry, 2.2), 1 / 2.2) - inside);
      const ys = Math.min(sill, yt - 0.01);
      const prof: V2[] = [[-hb, 0.3], [hb, 0.3], [hb, ys], [ht, yt], [-ht, yt], [-hb, ys]];
      return { z: X(xn), profile: prof };
    }), { segments: 1, tension: 1, start: { type: 'flat' }, end: { type: 'flat' }, smoothAngle: 30, name: 'glareshield' });
  }
  box(-0.36, 0.36, -0.05, 0.36, X(2.95), X(3.28), 0.02, 'instrumentPanel');
  box(-0.1, 0.1, -0.15, 0.22, X(3.2), X(3.6), 0.02, 'centrePedestal');
  // HUD frame + combiner glass
  b.setMaterial({ color: [0.04, 0.04, 0.045], roughness: 0.5, metallic: 0.3, emissive: 0, livery: 0 });
  box(-0.085, 0.085, 0.6, 0.66, X(3.25), X(3.37), 0.01, 'hud.base');
  glass.setPart(P.cockpitExt).setMaterial({ color: [0.05, 0.08, 0.06], roughness: 0.05, metallic: 0, emissive: 0, livery: 0 });
  // 15 × 15 cm combiner leaning back 25° (as the cockpit HUD)
  plate(glass, [[-0.075, 0.66, X(3.34)], [0.075, 0.66, X(3.34)], [0.075, 0.796, X(3.403)], [-0.075, 0.796, X(3.403)]], 0.006, 'hud.combiner');
  // ejection seat (SJU-5/6 silhouette: bucket + tall head box + rails) – stays visible in first person (the
  // cockpit has no seat of its own); only the lower firing handle is duplicated by the cockpit
  {
    const hy = HIP[1], hz = HIP[2];
    b.setPart(P.cockpitExt).setMaterial({ color: [0.5, 0.36, 0.04], roughness: 0.6, metallic: 0, emissive: 0, livery: 0 });
    cylinder(b, [0, hy - 0.05, hz - 0.32], [0, hy + 0.03, hz - 0.33], 0.02, { segments: 8, name: 'seat.lowerHandle' });
    b.setPart(P.fusFront);
    b.setMaterial({ color: [0.045, 0.045, 0.045], roughness: 0.7, metallic: 0.15, emissive: 0, livery: 0 });
    b.push().basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[hz + 0.08, hy - 0.2], [hz + 0.38, hy - 0.2], [hz + 0.4, hy + 0.62], [hz + 0.2, hy + 0.62], [hz + 0.17, hy + 0.05], [hz - 0.34, hy + 0.02], [hz - 0.34, hy - 0.12]], 0.5, { bevel: 0.02, name: 'seat' });
    extrudeOutline(b, [[hz + 0.18, hy + 0.55], [hz + 0.4, hy + 0.55], [hz + 0.38, hy + 0.92], [hz + 0.2, hy + 0.92]], 0.34, { bevel: 0.02, name: 'seat.headbox' });
    b.pop();
    b.setMaterial({ color: [0.5, 0.36, 0.04], roughness: 0.6, metallic: 0, emissive: 0, livery: 0 });
    cylinder(b, [-0.07, hy + 0.93, hz + 0.24], [0.07, hy + 0.93, hz + 0.24], 0.018, { segments: 8, name: 'seat.firingHandle' });
    b.setMaterial({ color: [0.25, 0.25, 0.24], roughness: 0.4, metallic: 0.8, emissive: 0, livery: 0 });
    for (const sx of [-1, 1]) cylinder(b, [sx * 0.2, hy - 0.2, hz + 0.42], [sx * 0.2, hy + 0.88, hz + 0.42], 0.022, { segments: 8, name: 'seat.rail' });
  }
  // control stick (centre)
  b.setPart(P.stick).setMaterial(black);
  const stickBase: V3 = [0, HIP[1] - 0.06, HIP[2] - 0.42];
  cylinder(b, stickBase, [0, stickBase[1] + 0.32, stickBase[2] + 0.04], 0.015, { segments: 8, name: 'stick' });
  cylinder(b, [0, stickBase[1] + 0.29, stickBase[2] + 0.035], [0, stickBase[1] + 0.42, stickBase[2] + 0.06], 0.024, { segments: 8, name: 'stick.grip' });
  b.setMaterial({ color: [0.03, 0.03, 0.03], roughness: 0.9, metallic: 0, emissive: 0, livery: 0 });
  cylinder(b, [0, stickBase[1] - 0.02, stickBase[2]], [0, stickBase[1] + 0.04, stickBase[2]], 0.055, { r2: 0.02, segments: 10, name: 'stick.boot' });
  // pilot (body baked in the seated pose, head separate)
  b.push().translate(HIP[0], HIP[1], HIP[2]);
  const fig = bakeFigure(b, SEATED_POSE, { ...PILOT_FIGURE.fighter, bodyPart: P.pilotBody, headPart: P.pilotHead, segments: even(16) });
  b.pop();

  // ------------------------------------------------------------ canopy: fixed one-piece windscreen + clamshell
  // half width from the analytic station superellipse (the lofted tub sags between 2.95 and 3.3, so the loft's
  // halfWidthAt is not usable there)
  const canSt = (x0: number, x1: number) => CANOPY_T.filter(([xn]) => xn >= x0 - 1e-9 && xn <= x1 + 1e-9).map(([xn, sill, top]) => {
    const z = X(xn);
    return { z, halfWidth: lookup(CANOPY_HW, xn, 1), sillY: sill, height: top - sill, exponent: 2.2 };
  });
  const frameMat: Partial<Material> = { color: [0.09, 0.1, 0.11], roughness: 0.5, metallic: 0.2, emissive: 0, livery: 0 };
  glass.setMaterial({ color: [0.06, 0.07, 0.065], roughness: 0.04, metallic: 0, emissive: 0, livery: 0 });
  b.setPart(P.fusFront);
  canopy(b, glass, { stations: canSt(2.95, BOW_XN), ring: d(30, 10), segments: d(4, 2), frames: [{ z: X(BOW_XN) - 0.012, width: 0.05, thickness: 0.03 }], frameMaterial: frameMat, glassPart: P.fusFront });
  b.setPart(P.canopy);
  canopy(b, glass, {
    stations: canSt(BOW_XN, 6.45), ring: d(30, 10), segments: d(4, 2),
    frames: [{ z: X(BOW_XN) + 0.03, width: 0.06, thickness: 0.035 }, { z: X(6.4), width: 0.08, thickness: 0.04 }],
    rails: { width: 0.05, thickness: 0.035 }, frameMaterial: frameMat, glassPart: P.canopy,
  });
  // canopy hinge fairing behind the glass
  b.setPart(P.fusFront).setMaterial(darkMetal);
  cylinder(b, [-0.12, CANOPY_PIVOT[1], CANOPY_PIVOT[2]], [0.12, CANOPY_PIVOT[1], CANOPY_PIVOT[2]], 0.035, { segments: 10, name: 'canopy.hinge' });

  // ------------------------------------------------------------ nose details: gun muzzle, antennas
  b.setPart(P.fusFront).setMaterial(black);
  const gunZ = X(2.25), gunY = coreTop(gunZ, 0);
  sphere(b, [0, gunY - 0.005, gunZ], [0.045, 0.022, 0.06], d(12, 8), 'gun.muzzle');
  b.setMaterial({ ...MATERIALS.greyPaint(0.3) });
  const blade = (z: number, y: number, h: number, down: boolean, len = 0.22, x = 0, t = 0.014) => {
    b.push().translate(x, y, z).basis([0, 0, 0], [0, 0, 1], [0, down ? -1 : 1, 0], [down ? 1 : -1, 0, 0]);
    extrudeOutline(b, [[-len / 2, -0.03], [len / 2, -0.03], [len * 0.3, h], [-len * 0.05, h]], t, { bevel: Math.min(0.004, t * 0.3), name: 'antenna' });
    b.pop();
  };
  // AN/APX-111 "bird slicer" IFF interrogator blades in a row across the upper nose ahead of the windscreen
  for (const x of [-0.27, -0.09, 0.09, 0.27]) {
    const z = X(2.6);
    blade(z, coreTop(z, x) + 0.005, 0.075, false, 0.09, x, 0.008);
  }
  blade(X(7.2), spine.topAt(X(7.2)) ?? 0.69, 0.16, false);
  blade(X(4.8), coreBottom(X(4.8)) + 0.02, 0.14, true);
  b.setPart(P.fusCentre);
  blade(X(9.4), coreBottom(X(9.4)) + 0.02, 0.18, true, 0.3);
  b.setPart(P.fusAft);
  blade(X(14.0), spine.topAt(X(14.0)) ?? 0.4, 0.12, false, 0.18);

  // ------------------------------------------------------------ dorsal speed brake (between the fins)
  const sbZ0 = X(11.9), sbZ1 = X(13.2), sbHW = 0.27;
  const sTop = (x: number, z: number) => (spine.topAt(z, x) ?? 0.5) + 0.006;
  b.setPart(P.fusAft).setMaterial({ color: [0.03, 0.03, 0.03], roughness: 0.8, metallic: 0.2, emissive: 0, livery: 0 });
  plateFacing(b, [[-sbHW + 0.02, sTop(-sbHW + 0.02, sbZ0 + 0.02) - 0.004, sbZ0 + 0.02], [-sbHW + 0.02, sTop(-sbHW + 0.02, sbZ1 - 0.02) - 0.004, sbZ1 - 0.02], [sbHW - 0.02, sTop(sbHW - 0.02, sbZ1 - 0.02) - 0.004, sbZ1 - 0.02], [sbHW - 0.02, sTop(sbHW - 0.02, sbZ0 + 0.02) - 0.004, sbZ0 + 0.02]], [0, 1, 0], 0.004, 'speedBrake.well');
  b.setPart(P.speedBrake).setMaterial(paint(1));
  plateFacing(b, [[-sbHW, sTop(-sbHW, sbZ0), sbZ0], [-sbHW, sTop(-sbHW, sbZ1), sbZ1], [sbHW, sTop(sbHW, sbZ1), sbZ1], [sbHW, sTop(sbHW, sbZ0), sbZ0]], [0, 1, 0], 0.016, 'speedBrake');
  const speedBrakeHinge: V3 = [0, sTop(0, sbZ0) - 0.008, sbZ0];

  // ------------------------------------------------------------ arrestor hook + centre fairing between the nozzles
  b.setPart(P.fusAft).setMaterial(paint(1));
  loft(b, [
    { z: 5.9, profile: superellipse({ width: 0.11, heightTop: 0.18, heightBottom: 0.2, nTop: 2.2, nBottom: 2.2, yOffset: -0.25, n: even(20) }) },
    { z: 7.0, profile: superellipse({ width: 0.1, heightTop: 0.16, heightBottom: 0.16, nTop: 2.2, nBottom: 2.2, yOffset: -0.27, n: even(20) }) },
    { z: 7.55, profile: superellipse({ width: 0.08, heightTop: 0.1, heightBottom: 0.12, nTop: 2.2, nBottom: 2.2, yOffset: -0.3, n: even(20) }) },
  ], { segments: d(3, 2), start: { type: 'flat' }, end: { type: 'point', length: 0.25, segments: 3 }, name: 'tailFairing' });
  b.setPart(P.hook).setMaterial({ color: [0.55, 0.55, 0.53], roughness: 0.5, metallic: 0.3, emissive: 0, livery: -1 });
  tube(b, [[0, -0.36, 5.6], [0, -0.43, 6.6], [0, -0.48, 7.42]], [0.035, 0.032, 0.03], { segments: 8, caps: 'flat', name: 'hook.shank' });
  b.setMaterial({ color: [0.04, 0.04, 0.04], roughness: 0.5, metallic: 0.6, emissive: 0, livery: 0 });
  b.push().translate(0, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
  extrudeOutline(b, [[7.38, -0.45], [7.62, -0.5], [7.66, -0.56], [7.56, -0.58], [7.5, -0.53], [7.36, -0.51]], 0.07, { bevel: 0.01, name: 'hook.point' });
  b.pop();

  // ------------------------------------------------------------ boarding ladder (under the left LERX)
  const ladderHinge: V3 = [-0.86, 0.12, X(5.55)];
  b.setPart(P.ladder).setMaterial({ color: [0.62, 0.62, 0.6], roughness: 0.4, metallic: 0.6, emissive: 0, livery: 0 });
  {
    const top = ladderHinge, foot: V3 = [-1.02, GROUND_Y + 0.05, X(5.35)];
    for (const off of [-0.17, 0.17]) tube(b, [[top[0], top[1], top[2] + off], [foot[0], foot[1], foot[2] + off]], 0.018, { segments: 6, name: 'ladder.rail' });
    const nR = 7;
    for (let k = 1; k <= nR; k++) {
      const t = k / (nR + 1);
      const p: V3 = [top[0] + (foot[0] - top[0]) * t, top[1] + (foot[1] - top[1]) * t, top[2] + (foot[2] - top[2]) * t];
      cylinder(b, [p[0], p[1], p[2] - 0.17], [p[0], p[1], p[2] + 0.17], 0.014, { segments: 6, name: 'ladder.rung' });
    }
  }

  // ------------------------------------------------------------ nose gear (twin wheels, forward retracting) + doors
  {
    const T = NG_T, A = NG_A;
    const u = vNorm(vSub(T, A)); // up along the strut
    b.setPart(P.noseLeg).setMaterial(gearWhite);
    cylinder(b, [-0.1, T[1], T[2]], [0.1, T[1], T[2]], 0.05, { segments: d(12, 6), name: 'noseGear.trunnion' });
    // outer cylinder (leg) + chrome piston (slider) + torque links
    const crown = vAdd(A, vScale(u, 0.1));
    oleoStrut(b, T, crown, 0.075, 0.05, P.noseLeg, P.noseSlider, d(14, 6));
    // drag strut stub towards the bay (leg)
    b.setPart(P.noseLeg).setMaterial(gearWhite);
    tube(b, [vAdd(T, vScale(u, -0.35)), [0, T[1] - 0.05, T[2] - 0.5]], 0.03, { segments: 8, name: 'noseGear.drag' });
    // landing + taxi lights on the strut front
    b.setMaterial(black);
    const lp = vAdd(T, vScale(u, -0.42));
    for (const [sx, dy] of [[-0.075, 0], [0.075, -0.06]] as [number, number][]) {
      cylinder(b, [sx, lp[1] + dy, lp[2] - 0.04], [sx, lp[1] + dy, lp[2] - 0.1], 0.04, { segments: 12, name: 'noseGear.lightHousing' });
    }
    b.setMaterial(MATERIALS.lens([1, 0.95, 0.85], false));
    for (const [sx, dy] of [[-0.075, 0], [0.075, -0.06]] as [number, number][]) {
      cylinder(b, [sx, lp[1] + dy, lp[2] - 0.098], [sx, lp[1] + dy, lp[2] - 0.106], 0.034, { segments: 12, name: 'noseGear.lightLens' });
    }
    // axle, launch bar (slider)
    b.setPart(P.noseSlider).setMaterial(gearWhite);
    cylinder(b, [-0.27, A[1], A[2]], [0.27, A[1], A[2]], 0.03, { segments: 10, name: 'noseGear.axle' });
    tube(b, [vAdd(crown, [0, 0.02, -0.06]), [0, A[1] + 0.32, A[2] - 0.42], [0, A[1] + 0.36, A[2] - 0.62]], [0.03, 0.028, 0.025], { segments: 8, caps: 'round', name: 'noseGear.launchBar' });
    // twin wheels
    b.setPart(P.noseWheel);
    for (const sx of [-0.155, 0.155]) {
      b.push().translate(sx, A[1], A[2]);
      wheel(b, { radius: G.wheelRadius.nose, width: 0.16, segments: d(32, 12), grooves: 2 });
      b.pop();
    }
    // bay doors hinged along their outer edges
    for (const [part, sx] of [[P.noseDoorR, 1], [P.noseDoorL, -1]] as [number, number][]) {
      b.setPart(part).setMaterial(paint(6));
      const xo = 0.2 * sx, z0 = X(2.75), z1 = X(4.0);
      const yb = (x: number, z: number) => coreBottom(z, x) - 0.006;
      plateFacing(b, [[0.004 * sx, yb(0, z0), z0], [xo, yb(xo, z0), z0], [xo, yb(xo, z1), z1], [0.004 * sx, yb(0, z1), z1]], [0, -1, 0], 0.012, 'noseGear.door');
    }
  }
  const noseDoorHinge = { x: 0.2, y: coreBottom(X(3.4), 0.2) - 0.006, z: X(3.4) };

  // ------------------------------------------------------------ centreline tank (optional store)
  if (opts.centreTank) {
    b.setPart(P.tank).setMaterial(paint(6));
    b.push().translate(0, -1.37, -1.6);
    lathe(b, [[0, 0], [0.1, 0.1], [0.2, 0.32], [0.29, 0.7], [0.33, 1.2], [0.33, 2.7], [0.3, 3.2], [0.2, 3.62], [0.08, 3.88], [0, 3.95]], { segments: d(28, 12), name: 'tank' });
    b.pop();
    b.setMaterial(paint(6));
    b.push().basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[-0.55, -1.1], [0.95, -1.1], [0.75, coreBottom(0.5) + 0.04], [-0.35, coreBottom(-0.2) + 0.04]], 0.1, { bevel: 0.02, name: 'tank.pylon' });
    b.pop();
  }

  // gun gas purge vents aft of the muzzle (centre line, upper nose)
  b.setPart(P.fusFront).setMaterial({ color: [0.03, 0.03, 0.032], roughness: 0.75, metallic: 0.3, emissive: 0, livery: 0 });
  for (const [x, z] of [[-0.07, X(2.42)], [0.07, X(2.42)], [0, X(2.5)]] as [number, number][]) {
    plateFacing(b, [[x - 0.025, coreTop(z - 0.04, x - 0.025) + 0.001, z - 0.04], [x + 0.025, coreTop(z - 0.04, x + 0.025) + 0.001, z - 0.04], [x + 0.025, coreTop(z + 0.04, x + 0.025) + 0.001, z + 0.04], [x - 0.025, coreTop(z + 0.04, x - 0.025) + 0.001, z + 0.04]], [0, 1, 0], 0.003, 'gun.vent');
  }

  // ============================================================ RIGHT-HAND SIDE (mirrored for the left)
  const vR = b.vertexCount, tR = b.triangleCount;

  // ---- intake: lip + duct solid, nacelle, splitter plate
  const nN = quad4(48);
  const zL = X(INTAKE_XN), zE = X(DUCT_END_XN);
  b.setPart(P.fusCentre);
  ductSolid(b, nacelleAt(INTAKE_XN, nN), dShape(1.0, 0.58, 0.17, -0.59, nN), nacelleAt(DUCT_END_XN, nN), dShape(0.96, 0.5, 0.1, -0.5, nN), zL, zE, d(8, 4), d(5, 2), paint(1), ductWhite);
  b.setMaterial(paint(1));
  const nacelle = loft(b, [DUCT_END_XN, 7.85, 9.0, 10.0, 11.0].map((xn) => ({ z: X(xn), profile: nacelleAt(xn, nN) })), {
    segments: d(4, 2), start: { type: 'flat' }, end: { type: 'flat' }, name: 'nacelle', smoothAngle: 50,
    capMaterial: { color: [0.06, 0.06, 0.065], roughness: 0.5, metallic: 0.6, livery: 0 },
  });
  // engine face hub hint
  b.setMaterial({ color: [0.1, 0.1, 0.1], roughness: 0.4, metallic: 0.8, emissive: 0, livery: 0 });
  sphere(b, [0.97, -0.2, zE - 0.002], [0.09, 0.09, 0.05], d(12, 8), 'engine.hub');
  // splitter plate (stands off the fuselage side ahead of the inlet)
  b.setMaterial(paint(1));
  {
    const v0 = b.vertexCount;
    b.push().translate(0.668, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[X(5.95), 0.19], [X(7.25), 0.19], [X(7.25), -0.6], [X(6.32), -0.6]], 0.022, { bevel: 0.006, name: 'splitter' });
    b.pop();
    planarUV(b, v0, (x, y, z) => [y, z]);
  }
  // LEX fence (late-production C)
  {
    const fz0 = X(6.45), fz1 = X(7.15), fx = 0.98;
    const ly = (z: number) => (lerx.topAt(z, fx) ?? 0.2) - 0.015;
    b.push().translate(fx, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[fz0, ly(fz0)], [fz1, ly(fz1)], [fz1 - 0.05, ly(fz1) + 0.2], [fz0 + 0.25, ly(fz0) + 0.12]], 0.012, { bevel: 0.003, name: 'lexFence' });
    b.pop();
  }

  // ---- louvred vents: LERX boundary-layer bleed exhaust (top of the LERX next to the fuselage) and the
  // avionics / ECS exhaust grilles on the spine sides aft of the canopy (dark recessed plates with raised slats)
  const louvre = (part: number, x0: number, x1: number, z0: number, z1: number, top: (x: number, z: number) => number, slats: number) => {
    b.setPart(part).setMaterial({ color: [0.035, 0.037, 0.04], roughness: 0.7, metallic: 0.3, emissive: 0, livery: 0 });
    const y = (x: number, z: number) => top(x, z) + 0.002;
    plateFacing(b, [[x0, y(x0, z0), z0], [x1, y(x1, z0), z0], [x1, y(x1, z1), z1], [x0, y(x0, z1), z1]], [0, 1, 0], 0.004, 'vent');
    b.setMaterial({ color: [0.12, 0.135, 0.16], roughness: 0.6, metallic: 0, emissive: 0, livery: 0 });
    for (let k = 0; k < slats; k++) {
      const z = z0 + ((z1 - z0) * (k + 0.5)) / slats;
      const xa = x0 + 0.006, xb = x1 - 0.006;
      cylinder(b, [xa, y(xa, z) + 0.004, z], [xb, y(xb, z) + 0.004, z], 0.005, { segments: 5, name: 'vent.slat' });
    }
  };
  louvre(P.fusFront, 0.66, 0.8, X(5.94), X(6.26), (x, z) => lerx.topAt(z, x) ?? 0.25, 6);
  louvre(P.fusCentre, 0.2, 0.31, X(8.0), X(8.5), (x, z) => (spine.topAt(z, x) ?? 0.6), 7);

  // ---- slime light on the forward fuselage side
  b.setMaterial(slimeMat);
  const slimeNoseZ = X(2.7), slimeNoseY = 0.02;
  const slimeNoseX = coreHW(slimeNoseZ, slimeNoseY);
  strip(b, [slimeNoseX, slimeNoseY, slimeNoseZ], [0, 0.18, -1], [1, 0, 0.0], 0.42, 0.035);

  // ---- pitot probes + AoA vane
  b.setMaterial(MATERIALS.chrome());
  {
    const z = X(2.45), y = -0.12, x = coreHW(z, y) - 0.01;
    tube(b, [[x, y, z], [x + 0.1, y, z + 0.01], [x + 0.11, y, z - 0.08], [x + 0.11, y, z - 0.36]], [0.016, 0.014, 0.012, 0.008], { segments: 8, caps: 'round', name: 'pitot' });
    b.setMaterial(black);
    const zv = X(3.05), yv = -0.32, xv = coreHW(zv, yv) - 0.005;
    b.push().translate(xv, yv, zv).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[0, -0.01], [0.09, -0.01], [0.03, 0.06]], 0.012, { bevel: 0.003, name: 'aoaVane' });
    b.pop();
  }

  // ---- wing (inner/outer, LEF, TEF, aileron) – exact sim planform
  const W = G.wing;
  const tanLE = Math.tan(W.sweepLE * DEG);
  const x0 = 0.85, xTip = 5.6;
  const cosD = Math.cos(W.dihedral * DEG), tanD = Math.tan(W.dihedral * DEG);
  const chordAtX = (x: number) => W.rootChord + (W.tipChord - W.rootChord) * (x / W.semispan);
  const sOf = (x: number) => (x - x0) / (xTip - x0);
  const xFold = 3.4;
  b.setPart(P.wingInnerR).setMaterial(paint(2));
  const wr = wing(b, {
    name: 'wing', root: [x0, W.rootLE[1] + x0 * tanD, W.rootLE[2] + x0 * tanLE], rootChord: chordAtX(x0), tipChord: chordAtX(xTip), span: (xTip - x0) / cosD,
    sweepLE: Math.atan(tanLE * cosD) / DEG, dihedral: W.dihedral, twist: -2.5, incidence: 0,
    airfoilRoot: thinAF(0.05, 0.008), airfoilTip: thinAF(0.035, 0.004), tipShape: 'square', sections: d(14, 4), chordPoints: d(44, 12),
    surfaces: [
      { name: 'lefInnerR', kind: 'slat', spanStart: sOf(1.8), spanEnd: sOf(xFold), chord: 0.17, part: P.lefInnerR, gap: 0.006 },
      { name: 'lefOuterR', kind: 'slat', spanStart: sOf(xFold), spanEnd: sOf(5.5), chord: 0.17, part: P.lefOuterR, gap: 0.006 },
      { name: 'flapR', kind: 'flap', spanStart: sOf(1.2), spanEnd: sOf(xFold), chord: 0.28, part: P.flapR },
      { name: 'aileronR', kind: 'aileron', spanStart: sOf(xFold), spanEnd: sOf(5.4), chord: 0.24, part: P.aileronR },
    ],
    breaks: [{ span: sOf(xFold), part: P.wingOuterR, name: 'wingOuterR' }],
  });
  for (const h of wr.surfaces) hinges[h.name] = h;
  const wingPoint = (x: number, chord: number, side: 'upper' | 'lower') => {
    const sx = x < 0 ? -1 : 1;
    const p = wr.point(sOf(Math.abs(x)), chord, side);
    return [sx * p[0], p[1], p[2]] as V3;
  };

  // wingtip launch rail (LAU-7) + AIM-9 (X fins)
  const tipLE = wr.point(1, 0), tipTE = wr.point(1, 1);
  b.setPart(P.wingOuterR).setMaterial({ ...MATERIALS.greyPaint(0.24) });
  // LAU-7 tip rail + adapter (wing tip x 5.6 → 5.86); the AIM-9 hangs against its outer face so the span over
  // the missile fins is the published 12.31 m
  const railX0 = xTip - 0.01, railX1 = 5.86, ty = tipLE[1];
  {
    b.push().translate((railX0 + railX1) / 2, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[tipLE[2] - 0.55, ty - 0.02], [tipLE[2] - 0.3, ty + 0.05], [tipTE[2] - 0.05, ty + 0.05], [tipTE[2] - 0.05, ty - 0.08], [tipLE[2] - 0.35, ty - 0.08]], railX1 - railX0, { bevel: 0.02, name: 'tipRail' });
    b.pop();
  }
  b.setPart(P.aim9R);
  aim9(b, 5.93, ty - 0.015, tipLE[2] - 1.15, detail);
  // nav light (right: green) in a clear fairing on top of the rail nose, facing forward/outboard; strobes sit
  // on the fins
  b.setPart(P.wingOuterR).setMaterial(MATERIALS.lens(NAV_GREEN));
  const navR: V3 = [railX1 - 0.07, ty + 0.05 + 0.012, tipLE[2] - 0.28];
  sphere(b, [navR[0], navR[1] - 0.004, navR[2]], [0.03, 0.024, 0.065], d(12, 8), 'navLens');
  // slime light near the tip (upper surface, chordwise)
  b.setMaterial(slimeMat);
  const slimeWing = wingPoint(5.3, 0.5, 'upper');
  strip(b, slimeWing, [0, 0, 1], [0.052, 1, 0], 0.4, 0.035);

  // ---- underwing pylons (SUU-62/63 style): inboard (station 7) on the inner wing, outboard (station 8) on the
  // outer panel; the top edge is buried in the lower skin. Optional 330 gal tank on the inboard pylon.
  const pylon = (x: number, c0: number, c1: number, depth: number, part: number) => {
    const top: V2[] = [];
    for (let k = 0; k <= 4; k++) { const p = wr.point(sOf(x), c0 + ((c1 - c0) * k) / 4, 'lower'); top.push([p[2], p[1] + 0.025]); }
    const yb = Math.min(...top.map((t) => t[1])) - depth;
    const zf = top[0][0], za = top[4][0];
    const outline: V2[] = [[zf - 0.32, yb + 0.06], [zf - 0.2, yb], [za - 0.12, yb], [za, yb + depth * 0.55], ...top.slice().reverse()];
    b.setPart(part).setMaterial(paint(2));
    const v0 = b.vertexCount;
    b.push().translate(x, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, outline, 0.11, { bevel: 0.015, name: 'pylon' });
    b.pop();
    planarUV(b, v0, (_x, y, z) => [y, z]);
    // sway braces / ejector hooks under the pylon
    b.setMaterial(darkMetal);
    for (const dz of [0.25, (za - zf) - 0.45]) cylinder(b, [x, yb + 0.01, zf - 0.2 + dz], [x, yb - 0.03, zf - 0.2 + dz], 0.022, { segments: 8, name: 'pylon.hook' });
    return { yb, zMid: (zf + za) / 2 };
  };
  const pyIn = pylon(2.4, 0.2, 0.66, 0.3, P.wingInnerR);
  pylon(4.0, 0.22, 0.66, 0.26, P.wingOuterR);
  if (opts.wingTanks) {
    b.setPart(P.wingTankR).setMaterial(paint(6));
    b.push().translate(2.4, pyIn.yb - 0.31, pyIn.zMid - 1.95);
    lathe(b, [[0, 0], [0.1, 0.1], [0.2, 0.32], [0.29, 0.7], [0.33, 1.2], [0.33, 2.7], [0.3, 3.2], [0.2, 3.62], [0.08, 3.88], [0, 3.95]], { segments: d(28, 12), name: 'wingTank' });
    b.pop();
  }

  // ---- ALE-47 chaff/flare dispenser doors flush under the centre fuselage (right of the keel)
  b.setPart(P.fusCentre).setMaterial({ color: [0.05, 0.05, 0.055], roughness: 0.7, metallic: 0.3, emissive: 0, livery: 0 });
  {
    const yb = (x: number, z: number) => coreBottom(z, x) - 0.004;
    const x0 = 0.16, x1 = 0.36, z0 = 3.35, z1 = 3.75;
    plateFacing(b, [[x0, yb(x0, z0), z0], [x1, yb(x1, z0), z0], [x1, yb(x1, z1), z1], [x0, yb(x0, z1), z1]], [0, -1, 0], 0.008, 'dispenser');
  }

  // ---- main gear (right): kinked levered leg, retracts aft rotating flat into the nacelle bottom
  {
    const T = MG_T, K = MG_K, H = MG_H, A = MG_A;
    const u = vNorm(vSub(T, K));
    b.setPart(P.mainLegR).setMaterial(gearWhite);
    cylinder(b, [T[0] - 0.12, T[1], T[2]], [T[0] + 0.12, T[1], T[2]], 0.07, { segments: d(12, 6), name: 'mainGear.trunnion' });
    const sleeveEnd = vAdd(T, vScale(vSub(K, T), 0.62));
    cylinder(b, T, sleeveEnd, 0.085, { segments: d(14, 6), name: 'mainGear.strut' });
    cylinder(b, vAdd(sleeveEnd, vScale(u, 0.04)), vAdd(sleeveEnd, vScale(u, -0.01)), 0.1, { segments: d(14, 6), name: 'mainGear.collar' });
    // side brace stub
    tube(b, [vAdd(T, vScale(vSub(K, T), 0.35)), [T[0] - 0.25, T[1] - 0.05, T[2] - 0.2]], 0.032, { segments: 8, name: 'mainGear.brace' });
    // leg fairing door (outboard face of the strut)
    b.setMaterial(paint(6));
    const o: V3 = [0.11, 0, 0];
    const p0 = vAdd(T, o), p1 = vAdd(vAdd(T, vScale(vSub(K, T), 0.55)), o);
    plateFacing(b, [vAdd(p0, [0, 0, -0.16]), vAdd(p0, [0, 0, 0.16]), vAdd(p1, [0, 0, 0.14]), vAdd(p1, [0, 0, -0.14])], [1, 0, 0], 0.012, 'mainGear.legDoor');
    // slider: chrome piston, kinked trailing arm, shock link, axle
    b.setPart(P.mainSliderR).setMaterial(MATERIALS.chrome());
    cylinder(b, vAdd(sleeveEnd, vScale(u, 0.25)), K, 0.06, { segments: d(14, 6), name: 'mainGear.piston' });
    b.setMaterial(gearWhite);
    sphere(b, K, 0.085, d(14, 8), 'mainGear.knee');
    tube(b, [K, vAdd(vScale(vAdd(K, H), 0.5), [0.01, -0.01, 0]), H], [0.07, 0.065, 0.06], { segments: d(12, 6), caps: 'round', name: 'mainGear.arm' });
    tube(b, [vAdd(K, vScale(u, 0.3)), vAdd(vScale(vAdd(K, H), 0.5), [0.06, 0, 0])], 0.03, { segments: 8, name: 'mainGear.link' });
    cylinder(b, [H[0] - 0.03, H[1], H[2]], [A[0] + 0.05, A[1], A[2]], 0.045, { segments: 10, name: 'mainGear.axle' });
    // carbon brake stack housing on the inboard side of the wheel, brake line down the leg
    b.setMaterial({ color: [0.16, 0.155, 0.15], roughness: 0.45, metallic: 0.85, emissive: 0, livery: 0 });
    cylinder(b, [A[0] - 0.19, A[1], A[2]], [A[0] - 0.135, A[1], A[2]], 0.2, { segments: d(24, 10), name: 'mainGear.brake' });
    b.setMaterial({ color: [0.55, 0.06, 0.04], roughness: 0.5, metallic: 0, emissive: 0, livery: 0 });
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2;
      cylinder(b, [A[0] - 0.2, A[1] + Math.sin(a) * 0.14, A[2] + Math.cos(a) * 0.14], [A[0] - 0.185, A[1] + Math.sin(a) * 0.14, A[2] + Math.cos(a) * 0.14], 0.018, { segments: 6, name: 'mainGear.brakePiston' });
    }
    b.setMaterial({ color: [0.03, 0.03, 0.03], roughness: 0.55, metallic: 0, emissive: 0, livery: 0 });
    tube(b, [vAdd(K, [-0.07, 0.04, -0.06]), vAdd(vScale(vAdd(K, H), 0.5), [-0.06, 0.0, -0.05]), [A[0] - 0.21, A[1] + 0.12, A[2] - 0.08]], 0.008, { segments: 6, caps: 'round', name: 'mainGear.brakeLine' });
    b.setPart(P.mainLegR);
    tube(b, [vAdd(T, [-0.09, -0.05, -0.07]), vAdd(sleeveEnd, [-0.09, 0.0, -0.07])], 0.008, { segments: 6, caps: 'round', name: 'mainGear.hydLine' });
    b.setPart(P.mainWheelR);
    b.push().translate(A[0], A[1], A[2]);
    wheel(b, { radius: G.wheelRadius.main, width: 0.29, segments: d(40, 14), grooves: 3 });
    b.pop();
    // well door on the nacelle bottom, hinged at its outboard edge
    b.setPart(P.mainDoorR).setMaterial(paint(6));
    const dx0 = 0.5, dx1 = 1.2, dz0 = 1.42, dz1 = 2.95;
    const yb = (x: number, z: number) => Math.min(coreBottom(z, x), nacelle.bottomAt(z, x) ?? 0) - 0.006;
    plateFacing(b, [[dx0, yb(dx0, dz0), dz0], [dx1, yb(dx1, dz0), dz0], [dx1, yb(dx1, dz1), dz1], [dx0, yb(dx0, dz1), dz1]], [0, -1, 0], 0.012, 'mainGear.door');
  }
  const mainDoorHinge: V3 = [1.2, Math.min(coreBottom(2.2, 1.2), nacelle.bottomAt(2.2, 1.2) ?? 0) - 0.006, 2.2];

  // ---- vertical tail (canted 20° outboard) + rudder
  const finX = 1.0, finZ = X(11.0), finRoot = 2.6, finTip = 0.86, finCant = 20;
  let finY = Infinity;
  for (let k = 0; k <= 10; k++) { const z = finZ + (finRoot * k) / 10; finY = Math.min(finY, core.topAt(z, finX) ?? 0.1); }
  finY -= 0.03;
  const finSpan = (G.groundY + G.height - finY) / Math.sin((90 - finCant) * DEG) - 0.01;
  b.setPart(P.finR).setMaterial(paint(3));
  const fr = wing(b, {
    name: 'fin', root: [finX, finY, finZ], rootChord: finRoot, tipChord: finTip, span: finSpan, sweepLE: 40, dihedral: 90 - finCant,
    airfoilRoot: thinAF(0.045), airfoilTip: thinAF(0.04), tipShape: 'square', sections: d(8, 3), chordPoints: d(28, 10),
    surfaces: [{ name: 'rudderR', kind: 'rudder', spanStart: 0.05, spanEnd: 0.62, chord: 0.3, part: P.rudderR }],
  });
  hinges.rudderR = fr.surfaces[0];
  // tip lights: strobe (white, outer) and tail position light (white, TE)
  b.setPart(P.finR).setMaterial(MATERIALS.lens(STROBE_WHITE, false));
  const strobeR = fr.point(1, 0.45, 'lower');
  sphere(b, strobeR, [0.035, 0.035, 0.07], d(10, 6), 'strobeLens');
  const tailR = fr.point(1, 0.97, 'camber');
  sphere(b, [tailR[0], tailR[1] - 0.03, tailR[2]], [0.025, 0.025, 0.04], d(10, 6), 'tailLens');
  // slime light on the outer fin face near the top (parallel to the LE)
  b.setMaterial(slimeMat);
  const slimeFin = fr.point(0.8, 0.3, 'lower');
  strip(b, slimeFin, fr.spanDir, [Math.cos(finCant * DEG), -Math.sin(finCant * DEG), 0], 0.45, 0.035);

  // ---- stabilator (all-moving, 2° anhedral)
  const stabX = 0.95, stabY = -0.03, stabLE = 5.47, stabRoot = 2.5, stabTipC = 1.0, stabSweep = 43;
  const stabSpan = (3.31 - stabX) / Math.cos(2 * DEG);
  b.setPart(P.stabR).setMaterial(paint(4));
  const sr = wing(b, {
    name: 'stab', root: [stabX, stabY, stabLE], rootChord: stabRoot, tipChord: stabTipC, span: stabSpan, sweepLE: stabSweep, dihedral: -2,
    airfoilRoot: thinAF(0.045), airfoilTip: thinAF(0.035), tipShape: 'square', sections: d(7, 3), chordPoints: d(28, 10),
  });
  // static dischargers: thin rods trailing from the aileron, stabilator and rudder trailing edges
  const discharger = (part: number, p: V3, len = 0.13) => {
    b.setPart(part).setMaterial({ color: [0.04, 0.04, 0.042], roughness: 0.5, metallic: 0.3, emissive: 0, livery: 0 });
    cylinder(b, [p[0], p[1], p[2] - 0.03], [p[0], p[1], p[2] + len], 0.0045, { r2: 0.0025, segments: 5, name: 'discharger' });
  };
  for (const x of [4.55, 4.95, 5.3]) discharger(P.aileronR, wr.point(sOf(x), 0.985, 'camber'));
  for (const sp of [0.7, 0.92]) discharger(P.stabR, sr.point(sp, 0.98, 'camber'));
  discharger(P.rudderR, fr.point(0.58, 0.985, 'camber'), 0.1);
  // fin-tip antenna cap (dark, dielectric) over the forward tip, ahead of the strobe
  b.setPart(P.finR).setMaterial({ color: [0.07, 0.075, 0.08], roughness: 0.6, metallic: 0, emissive: 0, livery: 0 });
  {
    const c = fr.point(1, 0.17, 'camber');
    sphere(b, [c[0], c[1] - 0.012, c[2]], [0.028, 0.03, 0.17], d(12, 8), 'fin.tipCap');
  }
  b.setPart(P.stabR);
  const stabPivot: V3 = [stabX, stabY, stabLE + 1.0];
  const stabAxis: V3 = [Math.cos(2 * DEG), -Math.sin(2 * DEG), 0];
  b.setMaterial(darkMetal);
  cylinder(b, [stabX - 0.12, stabY, stabPivot[2]], [stabX + 0.02, stabY, stabPivot[2]], 0.07, { segments: d(12, 6), name: 'stab.spindle' });

  // ---- nozzle (right engine): shroud, liner, flame holder, 12 petals in 4 animated quadrants
  b.setPart(P.fusAft);
  b.push().translate(NOZ_X, NOZ_Y, 0);
  b.setMaterial({ ...MATERIALS.paint(1) });
  lathe(b, [[0.38, 5.9], [0.425, 6.4], [0.44, 6.9], [0.435, 7.25], [0.42, 7.34], [0.39, 7.34], [0.375, 6.9], [0.36, 5.9]], { segments: d(40, 14), loop: true, name: 'nozzle.shroud' });
  b.setMaterial({ color: [0.05, 0.045, 0.04], roughness: 0.7, metallic: 0.6, emissive: 0, livery: 0 });
  lathe(b, [[0.37, 6.55], [0.37, 7.42], [0.345, 7.42], [0.345, 6.55]], { segments: d(32, 12), loop: true, name: 'nozzle.liner' });
  b.setMaterial({ color: [0.08, 0.075, 0.07], roughness: 0.6, metallic: 0.7, emissive: 0, livery: 0 });
  lathe(b, [[0, 6.6], [0.36, 6.6], [0.36, 6.66], [0.12, 6.72], [0, 6.85]], { segments: d(32, 12), name: 'nozzle.turbine' });
  b.setMaterial({ color: [0.18, 0.17, 0.16], roughness: 0.5, metallic: 0.8, emissive: 0, livery: 0 });
  lathe(b, [[0.2, 6.92], [0.215, 6.9], [0.23, 6.92], [0.215, 6.94]], { segments: d(24, 10), loop: true, name: 'nozzle.flameHolder' });
  b.pop();
  const petalOut: Partial<Material> = { color: [0.33, 0.31, 0.29], roughness: 0.42, metallic: 0.9, emissive: 0, livery: 0 };
  const petalIn: Partial<Material> = { color: [0.16, 0.14, 0.12], roughness: 0.6, metallic: 0.7, emissive: 0, livery: 0 };
  const sealOut: Partial<Material> = { color: [0.2, 0.185, 0.17], roughness: 0.55, metallic: 0.85, emissive: 0, livery: 0 };
  const ribMat: Partial<Material> = { color: [0.42, 0.4, 0.37], roughness: 0.38, metallic: 0.9, emissive: 0, livery: 0 };
  // F404 convergent/divergent nozzle: 12 external flaps with a stiffening rib (separate petals with visible
  // gaps), 12 darker seals recessed in the gaps, in 4 animated quadrants of 3 flaps + 3 seals each
  for (let q = 0; q < 4; q++) {
    b.setPart(P.petalsR[q]);
    for (let p = 0; p < 3; p++) {
      const ac = (q * Math.PI) / 2 + ((p - 1) * Math.PI) / 6;
      sectorSolid(b, NOZ_X, NOZ_Y, NOZ_Z0, NOZ_Z1, [ac - 13.2 * DEG, ac + 13.2 * DEG], [ac - 10.6 * DEG, ac + 10.6 * DEG], [0.392, 0.342], [0.418, 0.365], d(4, 2), petalOut, petalIn);
      sectorSolid(b, NOZ_X, NOZ_Y, NOZ_Z0 + 0.04, NOZ_Z1 - 0.03, [ac - 1.1 * DEG, ac + 1.1 * DEG], [ac - 1.1 * DEG, ac + 1.1 * DEG], [0.414, 0.36], [0.428, 0.371], 1, ribMat, ribMat);
      const as = ac + Math.PI / 12;
      sectorSolid(b, NOZ_X, NOZ_Y, NOZ_Z0 + 0.01, NOZ_Z1 - 0.01, [as - 4.2 * DEG, as + 4.2 * DEG], [as - 3.6 * DEG, as + 3.6 * DEG], [0.382, 0.334], [0.398, 0.346], d(2, 1), sealOut, petalIn);
    }
  }
  // actuator / hinge ring at the petal roots (fixed)
  b.setPart(P.fusAft).setMaterial({ color: [0.24, 0.225, 0.21], roughness: 0.45, metallic: 0.85, emissive: 0, livery: 0 });
  b.push().translate(NOZ_X, NOZ_Y, 0);
  lathe(b, [[0.43, NOZ_Z0 - 0.05], [0.437, NOZ_Z0 - 0.02], [0.432, NOZ_Z0 + 0.03], [0.4, NOZ_Z0 + 0.03], [0.4, NOZ_Z0 - 0.05]], { segments: d(40, 14), loop: true, name: 'nozzle.hingeRing' });
  b.pop();

  // ---- mirror the right side
  const LR: Record<number, number> = {
    [P.wingInnerR]: P.wingInnerL, [P.wingOuterR]: P.wingOuterL, [P.lefInnerR]: P.lefInnerL, [P.lefOuterR]: P.lefOuterL,
    [P.flapR]: P.flapL, [P.aileronR]: P.aileronL, [P.aim9R]: P.aim9L, [P.stabR]: P.stabL, [P.finR]: P.finL, [P.rudderR]: P.rudderL,
    [P.mainLegR]: P.mainLegL, [P.mainSliderR]: P.mainSliderL, [P.mainWheelR]: P.mainWheelL, [P.mainDoorR]: P.mainDoorL,
    [P.wingTankR]: P.wingTankL,
  };
  P.petalsR.forEach((pr, k) => { LR[pr] = P.petalsL[k]; });
  const vEndR = b.vertexCount;
  b.mirrorX({ fromVertex: vR, fromTri: tR, partMap: (p) => LR[p] ?? p, suffix: '.L' });
  // left nav lens is red: recolour mirrored green lens vertices (bright emissive marks lenses, slime strips are dim)
  for (let i = vEndR; i < b.vertexCount; i++) if (b.mat[i * 4 + 2] > 0.05 && b.col[i * 3 + 1] > 0.5 && b.col[i * 3] < 0.5) { b.col[i * 3] = NAV_RED[0]; b.col[i * 3 + 1] = NAV_RED[1]; b.col[i * 3 + 2] = NAV_RED[2]; }
  for (const n of ['lefInner', 'lefOuter', 'flap', 'aileron', 'rudder']) hinges[n + 'L'] = mirrorHinge(hinges[n + 'R'], (P as unknown as Record<string, number>)[n + 'L'], n + 'L');

  // ---- asymmetric details (right side only): APU exhaust grille, retractable refuelling probe door outline
  b.setPart(P.fusAft).setMaterial({ color: [0.025, 0.024, 0.022], roughness: 0.8, metallic: 0.5, emissive: 0, livery: 0 });
  {
    const z = X(12.9), x = 0.55, y = (spine.topAt(z, x) ?? coreTop(z, x)) + 0.002;
    sphere(b, [x, y - 0.012, z], [0.06, 0.02, 0.1], d(12, 8), 'apu.exhaust');
  }
  b.setPart(P.fusFront).setMaterial(paint(1));
  {
    const x0 = 0.16, x1 = 0.3, z0 = X(2.0), z1 = X(2.48);
    const y = (x: number, z: number) => coreTop(z, x) - 0.001;
    plateFacing(b, [[x0, y(x0, z0), z0], [x1, y(x1, z0), z0], [x1, y(x1, z1), z1], [x0, y(x0, z1), z1]], [0, 1, 0], 0.004, 'refuelDoor');
  }

  // ------------------------------------------------------------ walk surfaces (LERX tops, wing roots)
  const walk: WalkSurface[] = [];
  for (const sx of [1, -1]) {
    const lt = (x: number, z: number): V3 => [sx * x, (lerx.topAt(z, x) ?? 0.3), z];
    let q: [V3, V3, V3, V3] = [lt(0.6, X(4.4)), lt(0.6, X(6.1)), lt(0.98, X(6.1)), lt(0.72, X(4.4))];
    if (sx < 0) q = [q[3], q[2], q[1], q[0]];
    walk.push({ name: sx > 0 ? 'lerxR' : 'lerxL', part: sx > 0 ? P.fusFront : P.fusFront, corners: q, normal: [0, 1, 0], grip: 0.8 });
    const wp = (x: number, c: number): V3 => { const p = wr.point(sOf(x), c, 'upper'); return [sx * p[0], p[1], p[2]]; };
    let w: [V3, V3, V3, V3] = [wp(1.9, 0.2), wp(1.9, 0.6), wp(2.6, 0.6), wp(2.6, 0.2)];
    if (sx < 0) w = [w[3], w[2], w[1], w[0]];
    walk.push({ name: sx > 0 ? 'wingRootR' : 'wingRootL', part: sx > 0 ? P.wingInnerR : P.wingInnerL, corners: w, normal: [0, 1, 0], grip: 0.8 });
  }

  return {
    b, glass, hinges, headPivot: fig.headPivot, walk, core, lerx, spine, nacelle, wr, fr, wingPoint,
    stabPivot, stabAxis, speedBrakeHinge, noseDoorHinge, mainDoorHinge, ladderHinge,
    lights: {
      navR, tailR, strobeR,
      slime: [{ pos: [slimeNoseX + 0.01, slimeNoseY, slimeNoseZ], part: 'nose' }, { pos: slimeFin, part: 'fin' }, { pos: slimeWing, part: 'wing' }],
      landing: vAdd(vAdd(NG_T, vScale(vNorm(vSub(NG_T, NG_A)), -0.42)), [-0.075, 0, -0.11]),
      taxi: vAdd(vAdd(NG_T, vScale(vNorm(vSub(NG_T, NG_A)), -0.42)), [0.075, -0.06, -0.11]),
    },
  };
}

/** Oleo strut: outer cylinder (upper part) + chrome piston (lower part) + torque links pointing forward. */
function oleoStrut(b: MeshBuilder, top: V3, bottom: V3, rOuter: number, rInner: number, upper: number, lower: number, seg: number) {
  const dir = vNorm(vSub(bottom, top));
  const L = Math.hypot(bottom[0] - top[0], bottom[1] - top[1], bottom[2] - top[2]);
  const outerEnd = vAdd(top, vScale(dir, L * 0.55));
  b.setPart(upper).setMaterial({ color: [0.62, 0.62, 0.6], roughness: 0.45, metallic: 0, emissive: 0, livery: -1 });
  cylinder(b, top, outerEnd, rOuter, { segments: seg, name: 'oleo.outer' });
  cylinder(b, vSub(outerEnd, vScale(dir, 0.04)), vAdd(outerEnd, vScale(dir, 0.006)), rOuter * 1.15, { segments: seg, name: 'oleo.collar' });
  b.setPart(lower).setMaterial(MATERIALS.chrome());
  cylinder(b, vSub(outerEnd, vScale(dir, 0.3)), bottom, rInner, { segments: seg, name: 'oleo.piston' });
  // torque links (knee forward)
  const fwd: V3 = [0, 0, -1];
  const side = vNorm(vCross(dir, fwd));
  const mid = vAdd(vScale(vAdd(outerEnd, bottom), 0.5), vScale(fwd, rOuter * 2.4));
  const sec: V2[] = [[-0.014, -0.022], [0.014, -0.022], [0.014, 0.022], [-0.014, 0.022]];
  b.setMaterial({ ...MATERIALS.greyPaint(0.45) });
  b.setPart(upper);
  tube(b, [vAdd(vSub(outerEnd, vScale(dir, 0.02)), vScale(fwd, rOuter)), mid], 1, { section: sec, normal: side, name: 'oleo.link.upper' });
  b.setPart(lower);
  tube(b, [vAdd(mid, vScale(dir, 0.01)), vAdd(vSub(bottom, vScale(dir, 0.05)), vScale(fwd, rInner))], 1, { section: sec, normal: side, name: 'oleo.link.lower' });
}

/** AIM-9 Sidewinder along +Z from its nose at (mx, my, zn), fins in X configuration. */
function aim9(b: MeshBuilder, mx: number, my: number, zn: number, detail: number) {
  const L = 2.87, R = 0.0635;
  const seg = Math.max(10, Math.round(24 * detail));
  b.push().translate(mx, my, zn);
  b.setMaterial({ color: [0.62, 0.63, 0.62], roughness: 0.4, metallic: 0.1, emissive: 0, livery: 0 });
  lathe(b, [[0, 0.04], [0.03, 0.05], [0.05, 0.075], [0.06, 0.11], [R, 0.16], [R, L - 0.03], [0.052, L], [0, L]], { segments: seg, name: 'aim9.body' });
  b.setMaterial({ color: [0.03, 0.035, 0.04], roughness: 0.05, metallic: 0.3, emissive: 0, livery: 0 });
  sphere(b, [0, 0, 0.075], [0.047, 0.047, 0.075], seg, 'aim9.seeker');
  b.setMaterial({ color: [0.75, 0.55, 0.02], roughness: 0.5, metallic: 0, emissive: 0, livery: 0 });
  cylinder(b, [0, 0, 0.62], [0, 0, 0.66], R + 0.0015, { segments: seg, name: 'aim9.band' });
  b.setMaterial({ color: [0.25, 0.15, 0.06], roughness: 0.5, metallic: 0, emissive: 0, livery: 0 });
  cylinder(b, [0, 0, 1.2], [0, 0, 1.24], R + 0.0015, { segments: seg, name: 'aim9.band' });
  b.setMaterial({ color: [0.58, 0.59, 0.58], roughness: 0.45, metallic: 0.1, emissive: 0, livery: 0 });
  for (const a of [45, 135, 225, 315]) {
    const r: V3 = [Math.cos(a * DEG), Math.sin(a * DEG), 0], up: V3 = [0, 0, 1];
    b.push().basis([0, 0, 0], r, up, vCross(r, up));
    extrudeOutline(b, [[R - 0.006, 0.36], [R - 0.006, 0.6], [0.235, 0.585], [0.235, 0.545]], 0.008, { bevel: 0.002, name: 'aim9.canard' });
    extrudeOutline(b, [[R - 0.006, L - 0.4], [R - 0.006, L - 0.03], [0.315, L - 0.06], [0.315, L - 0.17]], 0.008, { bevel: 0.002, name: 'aim9.fin' });
    b.pop();
  }
  b.pop();
}

// ---------------------------------------------------------------- animation wiring
function wireAnimation(parts: PartDef[], P: Parts, o: BuildOut) {
  const set = (i: number, h: { pivot: V3; axis: V3 }, animate: PartDef['animate']) => { parts[i].pivot = [...h.pivot] as V3; parts[i].axis = [...h.axis] as V3; parts[i].animate = animate; };
  const H = o.hinges;
  const flapDeg = 45;
  // ailerons (+ droop with flaps), trailing-edge flaps
  set(P.aileronR, H.aileronR, hingeAnim((c) => c.state.aileronRight + c.state.flaps * 22 * DEG));
  set(P.aileronL, H.aileronL, hingeAnim((c) => c.state.aileronLeft + c.state.flaps * 22 * DEG));
  set(P.flapR, H.flapR, hingeAnim((c) => c.state.flaps * flapDeg * DEG));
  set(P.flapL, H.flapL, hingeAnim((c) => c.state.flaps * flapDeg * DEG));
  // leading-edge flaps: AoA schedule (sim lefSchedule k = 1.35, max 34°), 12° with flaps down; smoothed
  // (each part keeps its own smoothed copy – identical inputs give identical values)
  const lef = (key: string) => (c: AnimContext) => {
    const s = c.state;
    const target = Math.min(34 * DEG, Math.max(s.onGround ? 0 : 1.35 * s.aoa, s.flaps * 12 * DEG, 0));
    const prev = c.smooth[key] ?? target;
    const v = prev + (target - prev) * Math.min(1, c.dt * 4);
    c.smooth[key] = v;
    return -v; // slat hinge: + = LE up
  };
  for (const n of ['lefInnerR', 'lefOuterR', 'lefInnerL', 'lefOuterL'] as const) set(P[n], H[n], hingeAnim(lef(n)));
  // rudders: + = nose right (TE to +X on both); toe-in on the take-off roll with flaps down
  const toe = (c: AnimContext) => (c.state.onGround ? 25 * DEG * seq(c.state.flaps, 0.2, 0.5) * (1 - seq(c.state.ias, 45, 70)) * (c.state.engineRunning ? 1 : 0) : 0);
  set(P.rudderR, H.rudderR, hingeAnim((c) => c.state.rudder - toe(c)));
  set(P.rudderL, H.rudderL, hingeAnim((c) => -c.state.rudder - toe(c)));
  // stabilators: symmetric pitch (+ elevator = TE up) + differential roll
  set(P.stabR, { pivot: o.stabPivot, axis: o.stabAxis }, hingeAnim((c) => -c.state.elevator + 0.5 * c.state.aileronRight));
  set(P.stabL, mirrorPivot(o.stabPivot, o.stabAxis), hingeAnim((c) => -c.state.elevator + 0.5 * c.state.aileronLeft));
  // canopy: hinged at the aft end, opens upward
  set(P.canopy, { pivot: CANOPY_PIVOT, axis: [1, 0, 0] }, hingeAnim((c) => c.canopyOpen * 52 * DEG));
  // dorsal speed brake: TE up
  set(P.speedBrake, { pivot: o.speedBrakeHinge, axis: [1, 0, 0] }, hingeAnim((c) => -c.state.speedBrake * 60 * DEG));
  // boarding ladder: swings down from under the left LERX (hidden when stowed)
  set(P.ladder, { pivot: o.ladderHinge, axis: [0, 0, 1] }, hingeAnim((c) => (1 - c.doorOpen) * 80 * DEG));
  parts[P.ladder].visibility = (c) => (c.doorOpen > 0.02 ? 1 : 0);
  // nozzle petals: open at idle, closed at mil, wide open in afterburner
  const nozzle = (c: AnimContext) => {
    const s = c.state;
    const run = s.engineRunning ? 1 : 0;
    return (4 - 10 * seq(s.throttle, 0.2, 0.85) * run + 14 * s.afterburner * run) * DEG;
  };
  for (let q = 0; q < 4; q++) {
    const a = (q * Math.PI) / 2;
    const pivot: V3 = [NOZ_X + NOZ_RP * Math.cos(a), NOZ_Y + NOZ_RP * Math.sin(a), NOZ_Z0];
    const axis: V3 = [-Math.sin(a), Math.cos(a), 0];
    set(P.petalsR[q], { pivot, axis }, hingeAnim(nozzle));
    set(P.petalsL[q], mirrorPivot(pivot, axis), hingeAnim(nozzle));
  }

  // gear: doors open 0–15 %, legs swing 15–85 %, doors close 85–100 % (symmetric for retraction)
  const retract = (c: AnimContext) => 1 - seq(c.state.gear, 0.15, 0.85);
  const doorOpen = (c: AnimContext) => seq(c.state.gear, 0.0, 0.15) * (1 - seq(c.state.gear, 0.85, 1.0));
  return { retract, doorOpen };
}

const DEFAULT_LIVERY = (): Livery => {
  const paint: PaintRegion[] = [
    // base: light ghost grey everywhere painted
    { group: 0, color: LIGHT_GREY, shape: { type: 'box', min: [-20, -20, -20], max: [20, 20, 20] } },
    // fuselage upper surfaces / spine: dark ghost grey (aft of the radome)
    { group: 1, color: DARK_GREY, shape: { type: 'above', curve: [0.325, -0.035, 0, 0], zMin: X(1.95) }, soft: 0.03 },
    // radome: slightly different grey
    { group: 1, color: [0.205, 0.225, 0.25], roughness: 0.4, shape: { type: 'box', min: [-2, -2, -20], max: [2, 2, X(1.95)] } },
    // cockpit tub interior
    { group: 1, color: [0.035, 0.037, 0.04], roughness: 0.8, shape: { type: 'box', min: [-0.43, -0.25, X(2.9)], max: [0.43, 0.575, X(5.95)] } },
    // wing / LERX / stabilator upper surfaces
    { group: 2, color: DARK_GREY, shape: { type: 'slab', normal: [-Math.tan(G.wing.dihedral * DEG), 1, 0], d0: G.wing.rootLE[1], d1: 50 }, mirrorX: true },
    { group: 5, color: DARK_GREY, shape: { type: 'above', curve: [0.07, -0.0468, 0, 0] } },
    { group: 4, color: DARK_GREY, shape: { type: 'slab', normal: [Math.tan(2 * DEG), 1, 0], d0: -0.03 + 0.95 * Math.tan(2 * DEG), d1: 50 }, mirrorX: true },
    // fins all dark ghost grey
    { group: 3, color: DARK_GREY, shape: { type: 'box', min: [-20, -20, -20], max: [20, 20, 20] } },
    // walkway lines on the LERX (outer edge + aft edge) and the wing root
    { group: 5, color: [0.02, 0.02, 0.022], roughness: 0.8, shape: { type: 'box', min: [0.66, 0.2, X(4.3)], max: [0.685, 2, X(6.15)] }, mirrorX: true },
    { group: 5, color: [0.02, 0.02, 0.022], roughness: 0.8, shape: { type: 'box', min: [0.58, 0.17, X(6.15) - 0.025], max: [1.05, 2, X(6.15)] }, mirrorX: true },
    { group: 2, color: [0.02, 0.02, 0.022], roughness: 0.8, shape: { type: 'box', min: [2.62, 0.105, -1.0], max: [2.645, 2, 1.0] }, mirrorX: true },
  ];
  return {
    name: 'Swiss Air Force J-5011', paint, decals: [], stains: [], weathering: 0.42,
    // matte tactical paint: prominent panel lines and touch-up patches of slightly different grey
    panelLines: { spacingU: 0.6, spacingV: 0.9, width: 0.0035, strength: 0.42, rivetSpacing: 0.05, variation: 1.0 },
    // matte low-observable grey: very little gloss
    clearcoat: 0.1,
    atlas: [
      {
        key: 'swiss', kind: 'custom', width: 128, height: 128,
        draw: (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#c8241a';
          ctx.beginPath(); ctx.arc(w / 2, h / 2, w * 0.48, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#f4f4f2';
          const a = w * 0.96 * 0.186, s = (a * 10) / 3;
          ctx.fillRect(w / 2 - a / 2, h / 2 - s / 2, a, s);
          ctx.fillRect(w / 2 - s / 2, h / 2 - a / 2, s, a);
        },
      },
      { key: 'serial', kind: 'text', width: 320, height: 96, text: 'J-5011', color: '#272b30', font: 'bold 76px sans-serif' },
      // maintenance / safety stencils (low-visibility black, red for the danger markings)
      {
        key: 'rescue', kind: 'custom', width: 256, height: 96,
        draw: (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.strokeStyle = '#1d1f22'; ctx.fillStyle = '#1d1f22'; ctx.lineWidth = 4;
          ctx.font = 'bold 30px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('RESCUE', w * 0.42, h * 0.3);
          ctx.beginPath(); ctx.moveTo(w * 0.12, h * 0.68); ctx.lineTo(w * 0.78, h * 0.68); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(w * 0.9, h * 0.68); ctx.lineTo(w * 0.76, h * 0.55); ctx.lineTo(w * 0.76, h * 0.81); ctx.closePath(); ctx.fill();
          ctx.font = 'bold 13px sans-serif';
          ctx.fillText('CANOPY JETTISON', w * 0.42, h * 0.9);
        },
      },
      {
        key: 'danger', kind: 'custom', width: 256, height: 96,
        draw: (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.strokeStyle = '#8c1410'; ctx.lineWidth = 5; ctx.strokeRect(4, 4, w - 8, h - 8);
          ctx.fillStyle = '#8c1410'; ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('DANGER', w / 2, h * 0.36);
          ctx.font = 'bold 15px sans-serif'; ctx.fillText('JET INTAKE  -  KEEP CLEAR', w / 2, h * 0.72);
        },
      },
      {
        key: 'eject', kind: 'custom', width: 128, height: 112,
        draw: (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.fillStyle = '#8c1410';
          ctx.beginPath(); ctx.moveTo(w / 2, 4); ctx.lineTo(w - 4, h - 4); ctx.lineTo(4, h - 4); ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#c9a227';
          ctx.beginPath(); ctx.moveTo(w / 2, 22); ctx.lineTo(w - 20, h - 14); ctx.lineTo(20, h - 14); ctx.closePath(); ctx.fill();
          ctx.fillStyle = '#16181a'; ctx.font = 'bold 15px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('EJECTION', w / 2, h * 0.62); ctx.font = 'bold 11px sans-serif'; ctx.fillText('SEAT', w / 2, h * 0.76);
        },
      },
      { key: 'nostep', kind: 'text', width: 192, height: 48, text: 'NO STEP', color: '#1d1f22', font: 'bold 34px sans-serif' },
      {
        key: 'fuel', kind: 'custom', width: 160, height: 64,
        draw: (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.strokeStyle = '#1d1f22'; ctx.lineWidth = 3; ctx.strokeRect(3, 3, w - 6, h - 6);
          ctx.fillStyle = '#1d1f22'; ctx.font = 'bold 22px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('FUEL  JP-8', w / 2, h * 0.38); ctx.font = 'bold 12px sans-serif'; ctx.fillText('NATO F-34  GND', w / 2, h * 0.75);
        },
      },
    ],
  };
};

export interface FA18Options {
  /** Carry the 330 gal centreline tank (default true). */
  centreTank?: boolean;
  /** Carry 330 gal tanks on the inboard wing pylons (default false; the pylons are always fitted). */
  wingTanks?: boolean;
}

/** Raw builders (for validation tools/tests): LOD at `detail`. */
export function fa18Builders(detail = 1, opts: FA18Options = {}) {
  const { P } = makeParts();
  return buildMeshes(detail, P, { centreTank: opts.centreTank ?? true, wingTanks: opts.wingTanks ?? false });
}

/** Build the F/A-18C model (LOD0 + LOD1). */
export function buildFA18(opts: FA18Options = {}): AircraftModel {
  const { pl, P } = makeParts();
  const parts = pl.parts;
  const o = { centreTank: opts.centreTank ?? true, wingTanks: opts.wingTanks ?? false };
  const lod0 = buildMeshes(1, P, o);
  const lod1 = buildMeshes(0.55, P, o);
  const { retract, doorOpen } = wireAnimation(parts, P, lod0);

  // ---- main gear: leg swings aft about the trunnion, slider twists the wheel flat and carries the stroke
  for (const [leg, slider, wheelP, door, sx, gi] of [[P.mainLegR, P.mainSliderR, P.mainWheelR, P.mainDoorR, 1, 2], [P.mainLegL, P.mainSliderL, P.mainWheelL, P.mainDoorL, -1, 1]] as [number, number, number, number, number, number][]) {
    const m = (v: V3): V3 => [v[0] * sx, v[1], v[2]];
    const legH = sx > 0 ? { pivot: MG_T, axis: MGK.axis } : mirrorPivot(MG_T, MGK.axis);
    parts[leg].pivot = [...legH.pivot] as V3; parts[leg].axis = legH.axis;
    parts[leg].animate = hingeAnim((c) => retract(c) * MGK.angle);
    const tw = sx > 0 ? { pivot: MG_A, axis: MGK.uTA } : mirrorPivot(MG_A, MGK.uTA);
    const up = vNorm(vSub(m(MG_T), m(MG_K)));
    const travelAlong = G.strutTravel.main / up[1];
    parts[slider].pivot = [...tw.pivot] as V3; parts[slider].axis = up;
    parts[slider].animate = (c, out) => {
      mHinge(out, tw.pivot, tw.axis, MGK.twist * seq(retract(c), 0.05, 0.6));
      const dd = (c.state.gearCompression?.[gi] ?? 0) * travelAlong;
      out[12] += up[0] * dd; out[13] += up[1] * dd; out[14] += up[2] * dd;
    };
    parts[wheelP].pivot = m(MG_A); parts[wheelP].axis = [1, 0, 0];
    parts[wheelP].animate = hingeAnim((c) => -(c.state.wheelRotation?.[gi] ?? 0));
    const dh = sx > 0 ? { pivot: lod0.mainDoorHinge, axis: [0, 0, 1] as V3 } : mirrorPivot(lod0.mainDoorHinge, [0, 0, 1]);
    parts[door].pivot = [...dh.pivot] as V3; parts[door].axis = dh.axis;
    parts[door].animate = hingeAnim((c) => doorOpen(c) * 88 * DEG);
  }
  // ---- nose gear: forward retraction, steering, stroke
  const nUp = vNorm(vSub(NG_T, NG_A));
  parts[P.noseLeg].pivot = [...NG_T] as V3; parts[P.noseLeg].axis = [1, 0, 0];
  parts[P.noseLeg].animate = hingeAnim((c) => retract(c) * NG_RETRACT);
  parts[P.noseSteer].pivot = [...NG_A] as V3; parts[P.noseSteer].axis = nUp;
  parts[P.noseSteer].animate = hingeAnim((c) => -(c.state.steering ?? 0) * (1 - retract(c)));
  parts[P.noseSlider].pivot = [...NG_A] as V3; parts[P.noseSlider].axis = nUp;
  const nTravel = G.strutTravel.nose / nUp[1];
  parts[P.noseSlider].animate = (c, out) => {
    const dd = (c.state.gearCompression?.[0] ?? 0) * nTravel;
    out.fill(0); out[0] = out[5] = out[10] = out[15] = 1;
    out[12] = nUp[0] * dd; out[13] = nUp[1] * dd; out[14] = nUp[2] * dd;
  };
  parts[P.noseWheel].pivot = [...NG_A] as V3; parts[P.noseWheel].axis = [1, 0, 0];
  parts[P.noseWheel].animate = hingeAnim((c) => -(c.state.wheelRotation?.[0] ?? 0));
  for (const [door, sx] of [[P.noseDoorR, 1], [P.noseDoorL, -1]] as [number, number][]) {
    const h = lod0.noseDoorHinge;
    parts[door].pivot = [h.x * sx, h.y, h.z];
    parts[door].axis = sx > 0 ? [0, 0, 1] : [0, 0, -1];
    parts[door].animate = hingeAnim((c) => doorOpen(c) * 85 * DEG);
  }

  // ---- stick and pilot head
  {
    const base: V3 = [0, HIP[1] - 0.06, HIP[2] - 0.42];
    parts[P.stick].pivot = base; parts[P.stick].axis = [1, 0, 0];
    const tmp = new Float64Array(16);
    parts[P.stick].animate = (c, out, p) => {
      mHinge(out, p.pivot, [1, 0, 0], (c.state.controls?.pitch ?? 0) * 0.25);
      mMul(out, out, mHinge(tmp, p.pivot, [0, 0, 1], -(c.state.controls?.roll ?? 0) * 0.25));
    };
  }
  {
    const tmp = new Float64Array(16);
    parts[P.pilotHead].pivot = lod0.headPivot;
    parts[P.pilotHead].animate = (c: AnimContext, out: M4, p: PartDef) => {
      const s = c.state;
      const k = Math.min(1, c.dt * 2.5);
      const yawT = -(s.controls?.roll ?? 0) * 0.5 - (s.controls?.yaw ?? 0) * 0.2 + 0.2 * Math.sin(c.time * 0.19) * Math.sin(c.time * 0.07);
      const pitT = -(s.controls?.pitch ?? 0) * 0.15 + (s.onGround ? -0.05 : 0.05) + 0.05 * Math.sin(c.time * 0.13);
      const yaw = (c.smooth.hy = (c.smooth.hy ?? 0) + (yawT - (c.smooth.hy ?? 0)) * k);
      const pit = (c.smooth.hp = (c.smooth.hp ?? 0) + (pitT - (c.smooth.hp ?? 0)) * k);
      mHinge(out, p.pivot, [0, 1, 0], yaw);
      mMul(out, out, mHinge(tmp, p.pivot, [1, 0, 0], pit));
    };
  }

  finalizeParts(parts, lod0.b);

  // ---- lights
  const Lt = lod0.lights;
  const mx = (v: V3): V3 => [-v[0], v[1], v[2]];
  const slimeGreen: RGB = [0.35, 1, 0.3];
  const slimePart = (k: 'nose' | 'fin' | 'wing', sx: number) => (k === 'nose' ? P.fusFront : k === 'fin' ? (sx > 0 ? P.finR : P.finL) : sx > 0 ? P.wingOuterR : P.wingOuterL);
  const lights: LightDef[] = [
    { name: 'navLeft', type: 'nav', position: mx(Lt.navR), part: P.wingOuterL, color: NAV_RED, intensity: 160, size: 0.07, direction: vNorm([-Math.sin(55 * DEG), 0, -Math.cos(55 * DEG)]), sectorDeg: 58, pattern: 'steady' },
    { name: 'navRight', type: 'nav', position: Lt.navR, part: P.wingOuterR, color: NAV_GREEN, intensity: 160, size: 0.07, direction: vNorm([Math.sin(55 * DEG), 0, -Math.cos(55 * DEG)]), sectorDeg: 58, pattern: 'steady' },
    { name: 'navTailLeft', type: 'nav', position: mx(Lt.tailR), part: P.finL, color: NAV_WHITE, intensity: 110, size: 0.05, direction: [0, 0, 1], sectorDeg: 72, pattern: 'steady' },
    { name: 'navTailRight', type: 'nav', position: Lt.tailR, part: P.finR, color: NAV_WHITE, intensity: 110, size: 0.05, direction: [0, 0, 1], sectorDeg: 72, pattern: 'steady' },
    { name: 'strobeLeft', type: 'strobe', position: mx(Lt.strobeR), part: P.finL, color: STROBE_WHITE, intensity: 1800, size: 0.1, pattern: 'double', period: 1.2, phase: 0 },
    { name: 'strobeRight', type: 'strobe', position: Lt.strobeR, part: P.finR, color: STROBE_WHITE, intensity: 1800, size: 0.1, pattern: 'double', period: 1.2, phase: 0.05 },
    { name: 'landing', type: 'landing', position: Lt.landing, part: P.noseLeg, color: [1, 0.93, 0.82], intensity: 1600, size: 0.06, direction: vNorm([0, -Math.tan(7 * DEG), -1]), sectorDeg: 75, coneDeg: 8, coneLength: 60, pattern: 'steady' },
    { name: 'taxi', type: 'taxi', position: Lt.taxi, part: P.noseLeg, color: [1, 0.93, 0.82], intensity: 900, size: 0.05, direction: vNorm([0, -0.12, -1]), sectorDeg: 75, coneDeg: 16, coneLength: 25, pattern: 'steady' },
  ];
  for (const s of Lt.slime) {
    for (const sx of [1, -1]) {
      lights.push({ name: `formation.${s.part}${sx > 0 ? 'R' : 'L'}`, type: 'formation', position: sx > 0 ? s.pos : mx(s.pos), part: slimePart(s.part, sx), color: slimeGreen, intensity: 6, size: 0.12, pattern: 'steady' });
    }
  }

  // ---- livery decals / stains
  const livery = DEFAULT_LIVERY();
  const up: V3 = [0, 1, 0];
  const wu = lod0.wingPoint(4.35, 0.42, 'upper'), wl = lod0.wingPoint(4.35, 0.42, 'lower');
  const rz = X(7.55), ry = -0.28;
  const rx = lod0.nacelle.halfWidthAt(rz, ry) ?? 1.3;
  const finC = lod0.fr.point(0.45, 0.5, 'lower');
  const nz = X(3.0), ny = -0.42, nx = lod0.core.halfWidthAt(nz, ny) ?? 0.5;
  // stencil anchors: canopy rescue arrow (fuselage side under the sill), intake danger box (above the lip),
  // ejection seat triangle (below the windscreen), NO STEP on the LERX edges, fuel panel on the spine
  const sz = X(4.4), sy = 0.42, sxs = lod0.core.halfWidthAt(sz, sy) ?? 0.55;
  const dz = X(6.9), dy = 0.08, dxs = lod0.nacelle.halfWidthAt(dz, dy) ?? 1.3;
  const ez = X(3.35), ey = 0.36, exs = lod0.core.halfWidthAt(ez, ey) ?? 0.5;
  const lz = X(5.6), lxs = 0.86, ly = lod0.lerx.topAt(lz, lxs) ?? 0.3;
  const fz = X(8.4), fy = lod0.spine.topAt(fz) ?? 0.66;
  const outSide = (x: number, y: number, z: number, h: (z: number, y: number) => number | null): V3 => {
    const e = 0.02, gx = ((h(z, y + e) ?? x) - (h(z, y - e) ?? x)) / (2 * e);
    return vNorm([1, -gx, 0]);
  };
  const sideUp = (n: V3): V3 => vNorm(vCross(n, [0, 0, -1]));
  const nRescue = outSide(sxs, sy, sz, (z, y) => lod0.core.halfWidthAt(z, y));
  const nDanger = outSide(dxs, dy, dz, (z, y) => lod0.nacelle.halfWidthAt(z, y));
  const decals: DecalDef[] = [
    { source: 'swiss', center: wu, right: [1, 0, 0], up: [0, 0, -1], width: 0.7, height: 0.7, depth: 0.1, group: 2 },
    { source: 'swiss', center: wl, right: [-1, 0, 0], up: [0, 0, -1], width: 0.7, height: 0.7, depth: 0.1, group: 2 },
    { source: 'swiss', center: [rx, ry, rz], right: [0, 0, -1], up, width: 0.42, height: 0.42, depth: 0.15, group: 1 },
    { source: 'serial', center: finC, right: [0, 0, -1], up: lod0.fr.spanDir, width: 0.75, height: 0.22, depth: 0.08, group: 3 },
    { source: 'serial', center: [nx, ny, nz], right: [0, 0, -1], up, width: 0.5, height: 0.15, depth: 0.12, group: 1 },
    { source: 'rescue', center: [sxs, sy, sz], right: [0, 0, -1], up: sideUp(nRescue), width: 0.42, height: 0.16, depth: 0.08, group: 1 },
    { source: 'danger', center: [dxs, dy, dz], right: [0, 0, -1], up: sideUp(nDanger), width: 0.36, height: 0.135, depth: 0.1, group: 1 },
    { source: 'eject', center: [exs, ey, ez], right: [0, 0, -1], up: sideUp(outSide(exs, ey, ez, (z, y) => lod0.core.halfWidthAt(z, y))), width: 0.13, height: 0.115, depth: 0.06, group: 1 },
    { source: 'nostep', center: [lxs, ly, lz], right: [0, 0, -1], up: [-1, 0, 0], width: 0.3, height: 0.075, depth: 0.08, group: 5 },
  ];
  livery.decals = [...decals, ...decals.map(mirrorDecal), { source: 'fuel', center: [0, fy, fz], right: [1, 0, 0], up: [0, 0, -1], width: 0.24, height: 0.096, depth: 0.08, group: 1 }];
  const gunZ = X(2.25);
  const mgBay = lod0.mainDoorHinge;
  livery.stains = [
    // exhaust soot: shroud / boat-tail, the fairing between the nozzles and the stabilator roots
    { start: [NOZ_X, NOZ_Y + 0.05, 6.5], dir: [0.05, 0, 1], length: 1.3, radius: 0.42, strength: 0.55, mirrorX: true, color: SOOT },
    { start: [NOZ_X, NOZ_Y - 0.1, 6.9], dir: [0, 0, 1], length: 0.9, radius: 0.5, strength: 0.45, mirrorX: true, color: SOOT, roughness: 0.85 },
    { start: [0, -0.25, 6.3], dir: [0, -0.05, 1], length: 1.4, radius: 0.22, strength: 0.5, color: SOOT, roughness: 0.85 },
    { start: [1.0, -0.03, 6.4], dir: [0.3, 0, 1], length: 1.6, radius: 0.3, strength: 0.3, mirrorX: true, color: SOOT },
    // gun gas
    { start: [0, (lod0.core.topAt(gunZ) ?? 0.3) + 0.01, gunZ], dir: [0, -0.12, 1], length: 1.0, radius: 0.07, strength: 0.6, color: SOOT },
    // hydraulic / oil streaks running aft from the main and nose gear bays (glossy)
    { start: [0.8, mgBay[1] - 0.02, 2.85], dir: [0, 0.04, 1], length: 1.8, radius: 0.16, strength: 0.4, mirrorX: true, color: OIL, roughness: 0.22 },
    { start: [0, (lod0.core.bottomAt(X(4.0)) ?? -0.89) - 0.01, X(4.0)], dir: [0, 0.03, 1], length: 1.5, radius: 0.1, strength: 0.3, color: OIL, roughness: 0.25 },
    // engine bay drains under the nacelles
    { start: [0.75, -0.84, X(10.6)], dir: [0, 0.05, 1], length: 2.2, radius: 0.09, strength: 0.3, mirrorX: true, color: OIL, roughness: 0.3 },
    // gun gas fan over the upper nose aft of the muzzle (wide, faint)
    { start: [0, (lod0.core.topAt(gunZ + 0.2) ?? 0.35) + 0.01, gunZ + 0.2], dir: [0, -0.05, 1], length: 1.6, radius: 0.16, strength: 0.28, color: SOOT, roughness: 0.8 },
    // stabilator spindle / fin root grime and the APU exhaust (right side of the aft fuselage)
    { start: [1.05, 0.05, 5.0], dir: [0.1, 0, 1], length: 1.2, radius: 0.18, strength: 0.3, mirrorX: true, color: SOOT, roughness: 0.75 },
    { start: [0.55, 0.3, X(12.9)], dir: [0.3, -0.1, 1], length: 1.1, radius: 0.12, strength: 0.4, color: SOOT, roughness: 0.8 },
    // refuelling probe door / fuel vent drip on the right upper nose
    { start: [0.24, (lod0.core.topAt(X(2.5), 0.24) ?? 0.4) + 0.005, X(2.5)], dir: [0.15, -0.1, 1], length: 0.9, radius: 0.06, strength: 0.25, color: OIL, roughness: 0.3 },
  ];
  // analytic AO: intake mouths, LEX / wing root junction, gear bays, deck between the fins, nozzle gap
  livery.occluders = [
    { center: [1.0, -0.2, X(6.62)], radii: [0.42, 0.52, 0.55], strength: 0.65, mirrorX: true },
    { center: [0.82, 0.12, X(6.2)], radii: [0.3, 0.2, 1.4], strength: 0.4, mirrorX: true },
    { center: [1.18, 0.05, 0.4], radii: [0.32, 0.28, 2.4], strength: 0.35, mirrorX: true },
    { center: [0.85, -0.82, 2.2], radii: [0.5, 0.32, 1.1], strength: 0.55, mirrorX: true },
    { center: [0, -0.84, X(3.4)], radii: [0.28, 0.3, 0.85], strength: 0.5 },
    { center: [0, 0.3, 5.5], radii: [0.85, 0.45, 2.1], strength: 0.3 },
    { center: [0, -0.15, 7.4], radii: [0.22, 0.4, 1.0], strength: 0.45 },
    { center: [0.95, -0.03, 6.3], radii: [0.28, 0.25, 1.0], strength: 0.3, mirrorX: true },
    // LERX / fuselage-side junction, fin roots, inboard pylon and centreline tank pylon
    { center: [0.62, 0.3, X(5.2)], radii: [0.16, 0.14, 1.6], strength: 0.3, mirrorX: true },
    { center: [1.0, 0.42, X(12.0)], radii: [0.22, 0.2, 1.5], strength: 0.32, mirrorX: true },
    { center: [2.4, -0.05, 0.3], radii: [0.18, 0.14, 1.0], strength: 0.3, mirrorX: true },
    { center: [0, -0.98, -1.4], radii: [0.2, 0.16, 1.3], strength: 0.35 },
  ];

  // ---- build mesh data
  // LOD0 down to ~60 px radius (≈ 85 m at 720p / 60° FOV): chase views at 15–60 m always get the hero mesh
  const L0 = { mesh: lod0.b.build(), glass: lod0.glass.build(), minPixels: 60 };
  const L1 = { mesh: lod1.b.build(), glass: lod1.glass.build(), minPixels: 0 };
  const bounds = L0.mesh.bounds;
  const radius = Math.max(...[0, 1, 2].map((k) => Math.max(Math.abs(bounds.min[k]), Math.abs(bounds.max[k])))) * 1.05;

  const pilotParts = parts.map((p, i) => (p.tags?.includes('seat:pilot') ? i : -1)).filter((i) => i >= 0);
  const exhaustDir: V3 = [0, 0, 1];
  const lerxTop = (x: number, z: number) => lod0.lerx.topAt(z, x) ?? 0.3;
  return {
    id: 'fa18',
    name: 'F/A-18C Hornet',
    parts,
    lods: [L0, L1],
    lightsOnlyPixels: 4,
    lights,
    anchors: {
      exhausts: G.exhausts.map((p, i) => ({ name: i ? 'exhaustR' : 'exhaustL', position: p, direction: exhaustDir, radius: G.nozzleRadius, kind: 'jet' as const, part: P.fusAft, length: 6.5 })),
      props: [],
      wheels: [
        // attached to the non-rotating slider parts (the wheel parts spin about the axle)
        { name: 'nose', contact: G.wheels[0], radius: G.wheelRadius.nose, part: P.noseSlider },
        { name: 'left', contact: G.wheels[1], radius: G.wheelRadius.main, part: P.mainSliderL },
        { name: 'right', contact: G.wheels[2], radius: G.wheelRadius.main, part: P.mainSliderR },
      ],
      wingtips: [{ position: G.wingtips[0], part: P.wingOuterL }, { position: G.wingtips[1], part: P.wingOuterR }],
      // flap outboard edges, then the LERX vortex cores (vapour over the LERX at high AoA)
      flapEdges: [
        { position: [-3.4, 0.0, 2.75], part: P.flapL }, { position: [3.4, 0.0, 2.75], part: P.flapR },
        { position: [-1.3, lerxTop(1.0, X(6.6)) + 0.08, X(6.6)], part: P.fusCentre }, { position: [1.3, lerxTop(1.0, X(6.6)) + 0.08, X(6.6)], part: P.fusCentre },
      ],
      contrails: G.exhausts.map((p) => ({ position: p, part: P.fusAft })),
    },
    livery,
    walk: {
      surfaces: lod0.walk,
      exits: [
        { name: 'cockpitLeft', position: [-0.75, lerxTop(0.75, X(4.9)) + 0.02, X(4.9)], outward: [-1, 0, 0], part: P.canopy, channel: 'canopy', seats: ['pilot'] },
        { name: 'ladderLeft', position: [-1.25, GROUND_Y, X(5.4)], outward: [-1, 0, 0], part: P.ladder, channel: 'door', seats: ['pilot'] },
      ],
      seats: [{ name: 'pilot', eye: eyeOf(lod0.headPivot), seat: [...HIP] as V3, exit: 'cockpitLeft', pilotParts }],
    },
    interiorVolume: { center: [0, 0.85, -4.25], radii: [0.45, 0.48, 1.25] },
    bounds,
    radius,
  };
}

/** Register the model factory under 'fa18' (call once at start-up, e.g. from main.ts). */
export function registerFA18() { registerAircraftModel('fa18', () => buildFA18()); }

/** Eye point from the baked head pivot (visor centre). */
function eyeOf(head: V3): V3 { return [head[0], head[1] + 0.12, head[2] - 0.1]; }

/** Convenience for tests: a neutral AircraftState-like object. */
export function fa18RestState(): AircraftState {
  return {
    id: 'fa18', position: new Float64Array(3), orientation: new Float64Array([0, 0, 0, 1]), velocity: new Float64Array(3), angularVelocity: new Float64Array(3), gForce: new Float64Array([0, 1, 0]),
    ias: 0, tas: 0, mach: 0, groundSpeed: 0, altitude: 0, agl: 0, verticalSpeed: 0, heading: 0, pitch: 0, roll: 0, aoa: 0, sideslip: 0,
    windAtAircraft: new Float64Array(3), airDensity: 1.225, throttle: 0, afterburner: 0, engineN: 0, propRpm: 0, thrust: 0, fuel: 4930, fuelFlow: 0, fuelCapacity: 4930, engineRunning: false,
    aileronLeft: 0, aileronRight: 0, elevator: 0, rudder: 0, flaps: 0, gear: 1, speedBrake: 0, gearCompression: [0, 0, 0], wheelRotation: [0, 0, 0], steering: 0,
    onGround: true, onWater: false, floatImmersion: 0, stalled: false, buffet: 0, overspeed: false, crashed: false, crash: null, occupied: true,
    controls: { pitch: 0, roll: 0, yaw: 0, throttle: 0, trim: 0, flaps: 0, gearDown: true, brake: 0, parkingBrake: false, speedBrake: 0, engineOn: false, navLights: true, landingLights: false, strobes: true, autopilot: false },
  };
}
