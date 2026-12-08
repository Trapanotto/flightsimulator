// Cessna 172S Skyhawk SP ('c172') and the same airframe on Wipline-2350-style amphibious floats ('c172f').
//
// Body frame: +X right, +Y up, −Z nose, origin at the CG reference of src/sim/aircraft/c172.ts.
// Public data (172S POH): length 8.28 m, span 11.00 m (36 ft 1 in), height 2.72 m, wing area 16.2 m²,
// NACA 2412, 1.63 m constant-chord inner panels tapering to 1.13 m, 1.7° dihedral, 75" McCauley 2-blade prop.
//
// Fuselage stations (derived from the side / top / front silhouettes, ground = main-wheel contact y = −1.30):
//   spinner tip  z −2.32 | cowl face −1.93 | firewall / instrument panel −1.06…−0.98 | door −0.93…0.12
//   B-post 0.12…0.18 | rear side window 0.18…1.04 | C-post 1.04…1.12 | Omni-Vision window 1.12…1.75
//   baggage bulkhead ≈1.70 | tail cone 1.75…5.95 | rudder TE ≈5.97.
//   Cabin: belly −0.66, floor −0.45, beltline 0.22, roof (headliner) 0.79, wing root chord line 0.95,
//   outer max width 1.10 m (inside ≈1.04 m).
import type { AircraftId, AircraftState } from '../../sim/types';
import {
  bakeFigure, PILOT_FIGURE, canopy, cylinder, extrudeOutline, finalizeParts, floatHull, floatStruts, hingeAnim, hingeSlideAnim, intakeLip, loft,
  MATERIALS, MeshBuilder, mHinge, mirrorDecal, mirrorHinge, mirrorPivot, mMul, oleo, PartList, propeller, seq, slideAnim, sphere,
  spinner, superellipse, tube, wheel, wing,
  type AircraftModel, type AnimContext, type DecalDef, type FigurePose, type LightDef, type Livery, type LoftStation, type M4,
  type Material, type PaintRegion, type PartDef, type RGB, type SurfaceHinge, type V2, type V3, type WalkSurface,
} from '../lib';
import { BEACON_RED, NAV_GREEN, NAV_RED, NAV_WHITE, STROBE_WHITE } from '../lib/model';
import { OIL } from '../lib/livery';

const DEG = Math.PI / 180;

/** Key geometry in body coordinates (m) – landplane. Reconciled with AIRCRAFT_INFO.c172 in src/sim. */
export const C172_GEOMETRY = {
  length: 8.28,
  span: 11.0,
  height: 2.72,
  /** Wheel contact points, struts fully extended (nose, left main, right main) = sim WheelDef.pos. */
  wheels: [[0, -1.33, -1.2], [-1.27, -1.3, 0.48], [1.27, -1.3, 0.48]] as [V3, V3, V3],
  wheelRadius: { nose: 0.16, main: 0.19 },
  /** Strut travel (m) for gearCompression = 1 (nose oleo; main = spring-steel leg deflection at the axle). */
  strutTravel: { nose: 0.15, main: 0.11 },
  groundY: -1.3,
  propCenter: [0, -0.05, -2.05] as V3,
  propRadius: 0.9525,
  propBlades: 2,
  exhaust: [0.21, -0.67, -1.2] as V3,
  /** Wing: root reference (LE of the root chord line), chords, panel break, dihedral, incidence (root/tip). */
  wing: { rootLE: [0, 0.95, -0.4575] as V3, rootChord: 1.63, tipChord: 1.13, innerSpan: 2.55, panelTip: 5.33, tipLength: 0.12, dihedral: 1.73, incidenceRoot: 1.5, incidenceTip: -1.5 },
  /** Horizontal tail (root LE) and fin (root LE). */
  stab: { rootLE: [0, 0.12, 4.21] as V3, rootChord: 1.36, tipChord: 0.98, semispan: 1.72 },
  fin: { rootLE: [0, 0.18, 4.33] as V3, rootChord: 1.6, tipChord: 0.74, span: 1.19, sweepLE: 37 },
  /** Front-left seat hip reference. */
  pilotHip: [-0.25, -0.1, -0.2] as V3,
} as const;

/** Seaplane (amphibian) geometry – floats and float wheels, = sim FloatDef / WheelDef of 'c172f'. */
export const C172F_GEOMETRY = {
  length: 9.72,
  span: 11.0,
  /** Contact points (gear down): the sim uses one centreline bow wheel; the model has twin bow wheels at x = ±1.25 whose mid point is wheels[0]. */
  wheels: [[0, -2.02, -2.55], [-1.25, -2.02, 0.42], [1.25, -2.02, 0.42]] as [V3, V3, V3],
  bowWheels: [[-1.25, -2.02, -2.55], [1.25, -2.02, -2.55]] as [V3, V3],
  wheelRadius: { nose: 0.15, main: 0.18 },
  groundY: -2.02,
  float: { x: 1.25, bowZ: -3.75, sternZ: 3.35, length: 7.1, beam: 0.66, depth: 0.62, keelY: -1.75, sternKeelY: -1.28, deckY: -1.13, stepZ: 0.45, stepHeight: 0.12, deadrise: 22 },
} as const;

/** Water-effect emitter anchor (seaplane): bow spray, step spray (planing), stern wake. Follows `part`. */
export interface WaterAnchor { name: string; kind: 'bow' | 'step' | 'stern'; position: V3; part: number }
export type C172Model = AircraftModel & { water: WaterAnchor[] };

const RED: RGB = [0.62, 0.015, 0.02];
const BLUE: RGB = [0.012, 0.03, 0.13];
const FLOOR = -0.45;
const BELT = 0.22;
const SILL = -0.4;
const WALL = 0.03;
const ROOF = 0.79;
const DOOR_Z0 = -0.93, DOOR_Z1 = 0.12;

// ------------------------------------------------------------------ fuselage outer surface (analytic)
/** Monotone cubic (Fritsch–Carlson) through [x, y] points; clamped outside. */
function mono(pts: [number, number][]) {
  const n = pts.length, x = pts.map((p) => p[0]), y = pts.map((p) => p[1]);
  const d: number[] = [];
  for (let k = 0; k < n - 1; k++) d.push((y[k + 1] - y[k]) / (x[k + 1] - x[k]));
  const m = new Array<number>(n).fill(0);
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let k = 1; k < n - 1; k++) m[k] = d[k - 1] * d[k] <= 0 ? 0 : (d[k - 1] + d[k]) / 2;
  for (let k = 0; k < n - 1; k++) {
    if (d[k] === 0) { m[k] = 0; m[k + 1] = 0; continue; }
    const a = m[k] / d[k], b = m[k + 1] / d[k], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[k] = t * a * d[k]; m[k + 1] = t * b * d[k]; }
  }
  return (z: number) => {
    if (z <= x[0]) return y[0];
    if (z >= x[n - 1]) return y[n - 1];
    let k = 0;
    while (k < n - 2 && x[k + 1] < z) k++;
    const h = x[k + 1] - x[k], t = (z - x[k]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y[k] + (t3 - 2 * t2 + t) * h * m[k] + (-2 * t3 + 3 * t2) * y[k + 1] + (t3 - t2) * h * m[k + 1];
  };
}

const F_A = mono([[-1.93, 0.34], [-1.75, 0.43], [-1.5, 0.485], [-1.2, 0.515], [-1.0, 0.53], [-0.5, 0.55], [0.4, 0.55], [1.0, 0.53], [1.4, 0.49], [1.75, 0.43], [2.5, 0.33], [3.5, 0.21], [4.5, 0.125], [5.3, 0.085], [5.95, 0.05]]);
const F_TOP = mono([[-1.93, 0.2], [-1.75, 0.29], [-1.5, 0.35], [-1.25, 0.395], [-1.06, 0.43], [-0.98, 0.8], [1.1, 0.8], [1.3, 0.79], [1.5, 0.77], [1.75, 0.72], [2.5, 0.6], [3.5, 0.45], [4.3, 0.32], [5.0, 0.275], [5.95, 0.22]]);
const F_BOT = mono([[-1.93, -0.27], [-1.75, -0.42], [-1.5, -0.52], [-1.2, -0.59], [-1.0, -0.63], [-0.5, -0.66], [0.5, -0.66], [1.2, -0.6], [2.0, -0.47], [3.0, -0.3], [4.0, -0.15], [5.0, -0.02], [5.95, 0.08]]);
const F_YC = mono([[-1.93, -0.04], [-1.0, -0.04], [1.0, 0.0], [2.0, 0.08], [3.5, 0.1], [5.95, 0.15]]);
const F_NT = mono([[-1.93, 2.6], [-1.06, 3.0], [-0.98, 4.5], [1.1, 4.5], [1.75, 3.0], [5.95, 2.4]]);
const F_NB = mono([[-1.93, 2.4], [-1.06, 2.8], [-0.98, 3.4], [1.1, 3.4], [1.75, 2.8], [5.95, 2.3]]);

interface Outer { a: number; top: number; bot: number; yc: number; nT: number; nB: number }
const outerAt = (z: number): Outer => ({ a: F_A(z), top: F_TOP(z), bot: F_BOT(z), yc: F_YC(z), nT: F_NT(z), nB: F_NB(z) });
function sePoint(o: Outer, th: number): V2 {
  const c = Math.cos(th), s = Math.sin(th);
  const n = s >= 0 ? o.nT : o.nB, h = s >= 0 ? o.top - o.yc : o.yc - o.bot;
  return [o.a * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), o.yc + h * Math.sign(s) * Math.pow(Math.abs(s), 2 / n)];
}
/** Outer half width of the (virtual, uncut) fuselage at height y. */
function halfW(o: Outer, y: number) {
  const up = y >= o.yc, h = up ? o.top - o.yc : o.yc - o.bot, n = up ? o.nT : o.nB;
  const r = Math.min(1, Math.abs(y - o.yc) / h);
  return o.a * Math.pow(1 - Math.pow(r, n), 1 / n);
}
/** Superellipse angle (left side, π/2 … 3π/2) of the point at height y. */
function thetaAtY(o: Outer, y: number) {
  if (y >= o.yc) return Math.PI - Math.asin(Math.pow(Math.min(1, (y - o.yc) / (o.top - o.yc)), o.nT / 2));
  return Math.PI + Math.asin(Math.pow(Math.min(1, (o.yc - y) / (o.yc - o.bot)), o.nB / 2));
}
/** Belt / sill height of the cabin tub at z (null = closed full section). */
function tubBelt(z: number): number | null {
  if (z < -1.0 || z > 1.7) return null;
  if (z >= DOOR_Z0 - 1e-6 && z <= DOOR_Z1 + 1e-6) return SILL;
  if (z <= 1.1) return BELT;
  return mono([[1.1, 0.22], [1.3, 0.32], [1.5, 0.45], [1.65, 0.58]])(z);
}
/** Split height between the upper and lower point groups of closed stations. */
const closedSplit = (z: number, o: Outer) => (z > 1.7 && z < 1.8 ? 0.65 : Math.min(BELT, o.yc + 0.6 * (o.top - o.yc)));

/**
 * Fuselage cross-section with a fixed point layout (so stations correspond point by point): upper group kU points
 * (outer top curve for closed stations; cabin tub floor → inner wall → wall top for tub stations), lower group kL
 * points around the bottom. CCW from the top centre.
 */
function fuselageSection(z: number, kU: number, kL: number): V2[] {
  const o = outerAt(z);
  const belt = tubBelt(z);
  const split = belt ?? closedSplit(z, o);
  const thS = thetaAtY(o, split);
  const left: V2[] = [];
  if (belt === null) {
    for (let i = 0; i < kU; i++) left.push(sePoint(o, Math.PI / 2 + ((thS - Math.PI / 2) * i) / kU));
  } else {
    const xo = halfW(o, split), xi = xo - WALL;
    const kA = Math.round(kU * 0.4), kB = Math.round(kU * 0.3);
    const corners: V2[] = [[0, FLOOR], [-xi, FLOOR], [-xi, split], [-xo, split]];
    const counts = [kA, kB, kU - kA - kB];
    for (let s = 0; s < 3; s++) for (let i = 0; i < counts[s]; i++) {
      const t = i / counts[s], p = corners[s], q = corners[s + 1];
      left.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    }
  }
  for (let i = 0; i < kL; i++) left.push(sePoint(o, thS + ((1.5 * Math.PI - thS) * i) / kL));
  left.push([0, o.bot]);
  const H = left.length - 1;
  const out = left.slice();
  for (let k = H - 1; k >= 1; k--) out.push([-left[k][0], left[k][1]]);
  return out;
}

/** Window glass plane: outer half width at the beltline with a slight tumblehome. */
const glassX = (z: number, y: number) => halfW(outerAt(Math.min(1.1, Math.max(-0.98, z))), BELT) - 0.006 - 0.07 * (y - BELT);
/** Windshield post (A-pillar) line: z at height y. */
const aPillarZ = (y: number) => -0.95 + ((y - BELT) * 0.49) / (ROOF + 0.01 - BELT);

// ------------------------------------------------------------------ parts
function makeParts(floats: boolean) {
  const pl = new PartList();
  const Z: V3 = [0, 0, 0], AX: V3 = [1, 0, 0];
  const S = (name: string, parent: string, mass: number, extra: Partial<PartDef> = {}) => pl.add({ name, parent, pivot: Z, axis: AX, mass, ...extra });
  const P = {
    fusFront: S('fuselageFront', 'root', 230, { breakable: true, tags: ['engine'] }),
    cabin: S('cabin', 'root', 260, { breakable: true }),
    tail: S('tailCone', 'root', 45, { breakable: true }),
    wingInnerR: S('wingInnerR', 'cabin', 55, { breakable: true }),
    wingOuterR: S('wingOuterR', 'wingInnerR', 30, { breakable: true }),
    wingInnerL: S('wingInnerL', 'cabin', 55, { breakable: true }),
    wingOuterL: S('wingOuterL', 'wingInnerL', 30, { breakable: true }),
    flapR: S('flapR', 'wingInnerR', 6, { breakable: true }),
    flapL: S('flapL', 'wingInnerL', 6, { breakable: true }),
    aileronR: S('aileronR', 'wingOuterR', 5, { breakable: true }),
    aileronL: S('aileronL', 'wingOuterL', 5, { breakable: true }),
    strutR: S('strutR', 'cabin', 7, { breakable: true }),
    strutL: S('strutL', 'cabin', 7, { breakable: true }),
    stabR: S('stabR', 'tailCone', 9, { breakable: true }),
    stabL: S('stabL', 'tailCone', 9, { breakable: true }),
    elevR: S('elevatorR', 'stabR', 4, { breakable: true }),
    elevL: S('elevatorL', 'stabL', 4, { breakable: true }),
    trimTab: S('trimTabR', 'elevatorR', 0.3),
    fin: S('fin', 'tailCone', 9, { breakable: true }),
    rudder: S('rudder', 'fin', 4, { breakable: true }),
    hub: S('propHub', 'fuselageFront', 10, { breakable: true }),
    blades: [0, 1].map((k) => S('blade' + k, 'propHub', 6, { breakable: true, tags: ['blade'] })),
    doorL: S('doorL', 'cabin', 7, { breakable: true, tags: ['door'] }),
    doorR: S('doorR', 'cabin', 7, { breakable: true, tags: ['door'] }),
    yokeL: S('yokeL', 'cabin', 0.5),
    yokeR: S('yokeR', 'cabin', 0.5),
    /** Instrument panel / glare-shield blocks seen through the windows; hidden in first person (the cockpit replaces them). */
    flightDeck: S('flightDeck', 'cabin', 6),
    pilotBody: S('pilotBody', 'cabin', 80, { tags: ['pilot', 'seat:front'] }),
    pilotHead: S('pilotHead', 'pilotBody', 5, { tags: ['pilot', 'seat:front'] }),
  };
  const G = floats
    ? null
    : {
        noseLeg: S('noseLeg', 'fuselageFront', 8, { breakable: true, tags: ['gear'] }),
        noseSteer: S('noseSteer', 'noseLeg', 1, { tags: ['gear'] }),
        noseSlider: S('noseSlider', 'noseSteer', 4, { tags: ['gear'] }),
        noseWheel: S('noseWheel', 'noseSlider', 4, { tags: ['gear'] }),
        mainLegR: S('mainLegR', 'cabin', 12, { breakable: true, tags: ['gear'] }),
        mainWheelR: S('mainWheelR', 'mainLegR', 6, { tags: ['gear'] }),
        mainLegL: S('mainLegL', 'cabin', 12, { breakable: true, tags: ['gear'] }),
        mainWheelL: S('mainWheelL', 'mainLegL', 6, { tags: ['gear'] }),
      };
  const FL = floats
    ? {
        floatR: S('floatR', 'cabin', 75, { breakable: true, tags: ['float'] }),
        floatL: S('floatL', 'cabin', 75, { breakable: true, tags: ['float'] }),
        waterRudderR: S('waterRudderR', 'floatR', 1),
        waterRudderL: S('waterRudderL', 'floatL', 1),
        noseGearR: S('noseGearR', 'floatR', 4, { tags: ['gear'] }),
        noseWheelR: S('noseWheelR', 'noseGearR', 3, { tags: ['gear'] }),
        noseGearL: S('noseGearL', 'floatL', 4, { tags: ['gear'] }),
        noseWheelL: S('noseWheelL', 'noseGearL', 3, { tags: ['gear'] }),
        mainGearR: S('mainGearR', 'floatR', 6, { tags: ['gear'] }),
        mainWheelR: S('mainWheelR', 'mainGearR', 5, { tags: ['gear'] }),
        mainGearL: S('mainGearL', 'floatL', 6, { tags: ['gear'] }),
        mainWheelL: S('mainWheelL', 'mainGearL', 5, { tags: ['gear'] }),
      }
    : null;
  return { pl, P, G, FL };
}
type Parts = ReturnType<typeof makeParts>;

interface FloatGearLeg { part: number; wheel: number; pivot: V3; axle: V3; retract: number }
interface BuildOut {
  b: MeshBuilder;
  glass: MeshBuilder;
  hinges: Record<string, SurfaceHinge>;
  headPivot: V3;
  walk: WalkSurface[];
  wingPoint: (x: number, chord: number, side: 'upper' | 'lower' | 'camber') => V3;
  navLens: { left: V3; right: V3 };
  finTop: V3;
  doorHinge: V3;
  noseGear: { top: V3; axle: V3 } | null;
  mainGear: { root: V3; axle: V3 } | null;
  floatGear: FloatGearLeg[];
  waterRudders: { R: { pivot: V3; axis: V3 }; L: { pivot: V3; axis: V3 } } | null;
  yokeHub: { L: V3; R: V3 };
  landingLights: [V3, V3];
}

// a seated, civilian pilot reaching for the yoke
const PILOT_POSE: FigurePose = {
  joints: {
    torso: [-10 * DEG, 0, 0],
    upperLegL: [82 * DEG, 0, 4 * DEG], upperLegR: [82 * DEG, 0, -4 * DEG],
    lowerLegL: [-42 * DEG, 0, 0], lowerLegR: [-42 * DEG, 0, 0],
    upperArmR: [46 * DEG, 0, -9 * DEG], lowerArmR: [34 * DEG, 0, 0],
    upperArmL: [46 * DEG, 0, 9 * DEG], lowerArmL: [34 * DEG, 0, 0],
  },
};

// ------------------------------------------------------------------ geometry
function buildMeshes(detail: number, parts: Parts, floats: boolean): BuildOut {
  const { P, G, FL } = parts;
  const d = (n: number, min = 3) => Math.max(min, Math.round(n * detail));
  const hi = detail >= 0.99;
  const b = new MeshBuilder();
  const glass = new MeshBuilder();
  const paint = (g: number): Partial<Material> => ({ ...MATERIALS.paint(g) });
  const darkMetal: Partial<Material> = { color: [0.1, 0.09, 0.085], roughness: 0.55, metallic: 0.8, emissive: 0, livery: 0 };
  const steelGear: Partial<Material> = { ...MATERIALS.greyPaint(0.62), livery: -1 };
  const fabric: Partial<Material> = { color: [0.05, 0.055, 0.07], roughness: 0.92, metallic: 0, emissive: 0, livery: 0 };
  const glassMat: Partial<Material> = { color: [0.06, 0.07, 0.07], roughness: 0.04, metallic: 0, emissive: 0, livery: 0 };
  const frameMat: Partial<Material> = { ...MATERIALS.paint(1) };
  glass.setMaterial(glassMat);

  /** Axis-aligned bevelled box. */
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, bevel = 0.008, name = 'box') => {
    b.push().translate((x0 + x1) / 2, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[z0, y0], [z1, y0], [z1, y1], [z0, y1]], x1 - x0, { bevel, name });
    b.pop();
  };
  /** Side-profile outline (z, y) extruded symmetric about x = xc with thickness t. */
  const sideShape = (xc: number, outline: V2[], t: number, bevel = 0.01, name = 'shape') => {
    b.push().translate(xc, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, outline, t, { bevel, name });
    b.pop();
  };
  /** Flat glass polygon (CCW seen from outside), single sided. */
  const glassPoly = (pts: V3[], name: string) => {
    const t0 = glass.triangleCount;
    const u: V3 = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]];
    const w: V3 = [pts[pts.length - 1][0] - pts[0][0], pts[pts.length - 1][1] - pts[0][1], pts[pts.length - 1][2] - pts[0][2]];
    const n = norm([u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]);
    const ids = pts.map((p) => glass.vertex(p[0], p[1], p[2], n[0], n[1], n[2], p[2], p[1]));
    for (let i = 1; i < pts.length - 1; i++) glass.tri(ids[0], ids[i], ids[i + 1]);
    glass.markChunk(name, t0, false);
  };
  /** Rectangular-section bar along a polyline. */
  const bar = (path: V3[], w: number, t: number, normal: V3, name: string) =>
    tube(b, path, 1, { section: [[-t / 2, -w / 2], [t / 2, -w / 2], [t / 2, w / 2], [-t / 2, w / 2]], normal, name });

  // ================================================================ fuselage (engine / cabin / tail cone pieces)
  const kU = d(26, 8), kL = d(38, 10);
  const zNose = [-1.93, -1.88, -1.82, -1.75, -1.67, -1.58, -1.49, -1.4, -1.3, -1.2, -1.12, -1.06];
  const zCabin = [-0.98, -0.95, DOOR_Z0, -0.7, -0.45, -0.2, 0.0, DOOR_Z1, 0.14, 0.4, 0.7, 0.9, 1.1, 1.3, 1.5, 1.65];
  const zTail = [1.75, 1.9, 2.05, 2.2, 2.4, 2.6, 2.8, 3.0, 3.2, 3.4, 3.6, 3.8, 4.0, 4.2, 4.4, 4.6, 4.8, 5.0, 5.2, 5.4, 5.58, 5.74, 5.86, 5.95];
  const thin = (zs: number[], keep: number) => (detail >= 0.99 ? zs : zs.filter((_, i) => i === 0 || i === zs.length - 1 || i % keep === 0));
  // (LOD1 keeps every 2nd/3rd station)
  const stationZ = [...thin(zNose, 2), ...zCabin.filter((z) => detail >= 0.99 || ![-0.45, 0.0, 0.4, 0.9, 1.3].includes(z)), ...thin(zTail, 3)];
  b.setPart(P.fusFront).setMaterial(paint(1));
  const fusStations: LoftStation[] = stationZ.map((z) => ({ z, profile: fuselageSection(z, kU, kL) }));
  loft(b, fusStations, {
    tension: 1, segments: 1, smoothAngle: 38, name: 'fuselage.engine',
    start: { type: 'round', length: 0.04, segments: 3 }, end: { type: 'round', length: 0.035, segments: 3 },
    cuts: [{ z: -1.06, part: P.cabin, name: 'fuselage.cabin' }, { z: 1.75, part: P.tail, name: 'fuselage.tail' }],
  });
  const fusTop = (z: number) => F_TOP(z);
  const fusBot = (z: number) => F_BOT(z);
  const fusHW = (z: number, y: number) => halfW(outerAt(z), y);

  // cowling nose: two round cooling inlets either side of the spinner
  b.setPart(P.fusFront).setMaterial(paint(1));
  for (const sx of [-1, 1]) {
    b.push().translate(sx * 0.2, 0.055, -1.962);
    intakeLip(b, { width: 0.15, height: 0.13, exponent: 2.1, lip: 0.014, depth: 0.12, segments: d(24, 10) });
    b.pop();
  }
  // lower cowl air exit lip + exhaust stack (right, under the cowl)
  b.setMaterial(MATERIALS.blackMatte());
  box(-0.3, 0.3, fusBot(-1.12) - 0.004, fusBot(-1.12) + 0.03, -1.16, -1.08, 0.006, 'cowl.exit');
  b.setMaterial(darkMetal);
  tube(b, [[0.18, -0.5, -1.36], [0.2, -0.6, -1.3], [0.21, -0.67, -1.2]], 0.032, { segments: d(10, 6), caps: 'flat', name: 'exhaust' });
  // oil-door outline on the cowl top (dark seam plate)
  b.setMaterial({ ...MATERIALS.greyPaint(0.7), livery: 1 });
  box(-0.11, 0.11, fusTop(-1.5) - 0.012, fusTop(-1.5) + 0.006, -1.58, -1.42, 0.004, 'cowl.oilDoor');

  // ---------------------------------------------------------------- cabin upper structure
  b.setPart(P.cabin).setMaterial(paint(1));
  box(-0.515, 0.515, ROOF, 0.91, -0.47, 1.14, 0.012, 'cabin.roof');
  // left side structure + left door (mirrored below for the right side)
  const vSide = b.vertexCount, tSide = b.triangleCount, gvSide = glass.vertexCount, gtSide = glass.triangleCount;
  b.setPart(P.cabin).setMaterial(frameMat);
  const gX = (z: number, y: number) => -glassX(z, y);
  bar([[gX(-0.95, BELT), BELT, aPillarZ(BELT)], [gX(-0.46, ROOF), ROOF + 0.01, aPillarZ(ROOF + 0.01)]], 0.05, 0.03, [1, 0, 0], 'cabin.aPillar');
  box(gX(0.15, 0.5) - 0.014, gX(0.15, 0.5) + 0.03, BELT - 0.01, ROOF + 0.005, 0.12, 0.18, 0.006, 'cabin.bPost');
  box(gX(1.08, 0.5) - 0.014, gX(1.08, 0.5) + 0.03, BELT - 0.01, ROOF + 0.005, 1.04, 1.12, 0.006, 'cabin.cPost');
  bar([[gX(0.18, ROOF), ROOF, 0.15], [gX(1.1, ROOF), ROOF, 1.12]], 0.035, 0.025, [1, 0, 0], 'cabin.rail');
  // rear side window
  glass.setPart(P.cabin);
  glassPoly([[gX(0.18, BELT + 0.01), BELT + 0.01, 0.18], [gX(1.04, BELT + 0.01), BELT + 0.01, 1.04], [gX(1.04, ROOF - 0.01), ROOF - 0.01, 1.04], [gX(0.18, ROOF - 0.01), ROOF - 0.01, 0.18]], 'glass.rearSide');
  // door: lower skin panel (thin closed shell following the fuselage side), window frame, glass, handle
  b.setPart(P.doorL).setMaterial(paint(1));
  {
    const zs = zCabin.filter((z) => z >= DOOR_Z0 - 1e-9 && z <= DOOR_Z1 + 1e-9);
    const m = d(8, 4);
    const st: LoftStation[] = zs.map((z) => {
      const o = outerAt(z);
      const outer: V2[] = [], inner: V2[] = [];
      for (let k = 0; k <= m; k++) {
        const y = BELT + (SILL + 0.005 - BELT) * (k / m);
        const x = halfW(o, y) + 0.004;
        outer.push([-x, y]);
        inner.push([-(x - 0.025), y]);
      }
      return { z, profile: [...outer, ...inner.reverse()] };
    });
    loft(b, st, { tension: 1, segments: 1, start: { type: 'flat' }, end: { type: 'flat' }, smoothAngle: 35, name: 'door.panel' });
    b.setMaterial(frameMat);
    const zf = (y: number) => aPillarZ(y) + 0.035;
    bar([[gX(zf(BELT), BELT), BELT, zf(BELT)], [gX(zf(ROOF - 0.01), ROOF - 0.01), ROOF - 0.01, zf(ROOF - 0.01)]], 0.035, 0.024, [1, 0, 0], 'door.frameFront');
    bar([[gX(zf(ROOF - 0.01), ROOF - 0.01), ROOF - 0.01, zf(ROOF - 0.01) - 0.01], [gX(0.11, ROOF - 0.01), ROOF - 0.01, 0.11]], 0.03, 0.024, [1, 0, 0], 'door.frameTop');
    bar([[gX(0.1, BELT), BELT, 0.1], [gX(0.1, ROOF - 0.01), ROOF - 0.01, 0.1]], 0.035, 0.024, [1, 0, 0], 'door.frameRear');
    b.setMaterial(MATERIALS.chrome());
    const hx = -(fusHW(-0.02, 0.1) + 0.012);
    cylinder(b, [hx, 0.1, -0.1], [hx, 0.1, 0.03], 0.011, { segments: 8, name: 'door.handle' });
    glass.setPart(P.doorL);
    const yb = BELT + 0.012, yt = ROOF - 0.02;
    glassPoly([[gX(zf(yb) + 0.01, yb), yb, zf(yb) + 0.01], [gX(0.09, yb), yb, 0.09], [gX(0.09, yt), yt, 0.09], [gX(zf(yt) + 0.01, yt), yt, zf(yt) + 0.01]], 'glass.door');
  }
  b.mirrorX({ fromVertex: vSide, fromTri: tSide, partMap: (p) => (p === P.doorL ? P.doorR : p), suffix: '.R' });
  glass.mirrorX({ fromVertex: gvSide, fromTri: gtSide, partMap: (p) => (p === P.doorL ? P.doorR : p), suffix: '.R' });
  const doorHinge: V3 = [-(fusHW(DOOR_Z0, 0) + 0.01), 0, DOOR_Z0 + 0.005];

  // windshield + Omni-Vision rear window (cabin glass)
  {
    const yA = (z: number) => BELT + Math.max(0, z + 0.95) * ((ROOF + 0.01 - BELT) / 0.49);
    const yT = (z: number) => 0.44 + ((z + 1.05) * (0.84 - 0.44)) / 0.58;
    const ws = [-1.05, -0.95, -0.85, -0.75, -0.65, -0.56, -0.47].map((z) => ({ z, halfWidth: z < -0.98 ? 0.5 : glassX(z, yA(z)) - 0.012, sillY: yA(z), height: Math.max(0.012, yT(z) - yA(z)), exponent: 2.4 }));
    canopy(b, glass, { stations: ws, ring: d(32, 10), segments: d(3, 1), glassPart: P.cabin });
    if (hi) {
      // OAT probe through the upper-left windshield (outside: 7 cm chrome rod + retaining nut)
      const z = -0.65, hw = glassX(z, yA(z)) - 0.012, x = -0.21;
      const yG = yA(z) + (yT(z) - yA(z)) * Math.pow(1 - Math.pow(Math.abs(x / hw), 2.4), 1 / 2.4);
      const nl = Math.hypot(0.58, 0.4), n: V3 = [0, 0.58 / nl, -0.4 / nl];
      const at = (k: number): V3 => [x, yG + n[1] * k, z + n[2] * k];
      b.setPart(P.cabin).setMaterial(MATERIALS.chrome());
      cylinder(b, at(-0.002), at(0.006), 0.009, { segments: 6, name: 'oatProbe.nut' });
      cylinder(b, at(0.004), at(0.075), 0.0035, { r2: 0.0028, segments: 6, name: 'oatProbe' });
    }
    const roofLine = mono([[1.12, 0.86], [1.3, 0.83], [1.5, 0.79], [1.65, 0.755], [1.74, 0.725]]);
    const omni = [1.12, 1.3, 1.5, 1.65, 1.74].map((z) => {
      const sill = tubBelt(Math.min(z, 1.65)) ?? 0.6;
      const sy = z > 1.7 ? 0.65 : sill;
      return { z, halfWidth: fusHW(z, sy) - 0.004, sillY: sy, height: Math.max(0.012, roofLine(z) - sy), exponent: 2.6 };
    });
    canopy(b, glass, { stations: omni, ring: d(24, 10), segments: d(3, 1), glassPart: P.cabin });
  }

  // ---------------------------------------------------------------- interior (visible through the windows)
  b.setPart(P.flightDeck);
  b.setMaterial({ color: [0.04, 0.04, 0.045], roughness: 0.6, metallic: 0.1, emissive: 0, livery: 0 });
  box(-0.5, 0.5, -0.2, 0.33, -1.0, -0.965, 0.008, 'panel');
  b.setMaterial(MATERIALS.blackMatte());
  box(-0.42, 0.42, 0.31, 0.425, -1.05, -0.88, 0.02, 'glareshield');
  b.setPart(P.cabin);
  b.setMaterial({ color: [0.03, 0.035, 0.045], roughness: 0.95, metallic: 0, emissive: 0, livery: 0 });
  box(-0.47, 0.47, FLOOR - 0.005, FLOOR + 0.015, -0.95, 1.55, 0.004, 'carpet');
  const hip = C172_GEOMETRY.pilotHip;
  const seat = (sx: number, hz: number, hy: number) => {
    b.setMaterial(fabric);
    box(sx - 0.22, sx + 0.22, FLOOR + 0.01, hy - 0.08, hz - 0.24, hz + 0.16, 0.035, 'seat.base');
    b.push().translate(sx, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[hz + 0.1, hy - 0.1], [hz + 0.22, hy - 0.1], [hz + 0.32, hy + 0.56], [hz + 0.2, hy + 0.6]], 0.42, { bevel: 0.03, name: 'seat.back' });
    b.pop();
  };
  seat(-0.26, hip[2], hip[1]);
  seat(0.26, hip[2], hip[1]);
  seat(-0.26, 0.72, -0.12);
  seat(0.26, 0.72, -0.12);
  // yokes (control column from the panel + ram's-horn wheel)
  const yokeHub = { L: [-0.25, 0.2, -0.74] as V3, R: [0.25, 0.2, -0.74] as V3 };
  for (const [part, h] of [[P.yokeL, yokeHub.L], [P.yokeR, yokeHub.R]] as [number, V3][]) {
    b.setPart(part).setMaterial(MATERIALS.chrome());
    cylinder(b, [h[0], h[1], -0.99], [h[0], h[1], h[2] + 0.02], 0.014, { segments: 8, name: 'yoke.column' });
    b.setMaterial(MATERIALS.blackMatte());
    const s = 0.16;
    tube(b, [[h[0] - s, h[1] + 0.07, h[2]], [h[0] - s - 0.01, h[1] - 0.01, h[2]], [h[0] - 0.1, h[1] - 0.05, h[2]], [h[0], h[1] - 0.045, h[2]], [h[0] + 0.1, h[1] - 0.05, h[2]], [h[0] + s + 0.01, h[1] - 0.01, h[2]], [h[0] + s, h[1] + 0.07, h[2]]], 0.016, { segments: 8, caps: 'round', name: 'yoke.wheel' });
    cylinder(b, [h[0], h[1] - 0.045, h[2] + 0.03], [h[0], h[1] - 0.045, h[2] - 0.02], 0.03, { segments: 10, name: 'yoke.hub' });
  }
  // pilot (left seat), headset-wearing civilian
  b.push().translate(hip[0], hip[1], hip[2]);
  const fig = bakeFigure(b, PILOT_POSE, { ...PILOT_FIGURE.ga, bodyPart: P.pilotBody, headPart: P.pilotHead, scale: 0.96, segments: d(20, 8) });
  b.pop();

  // ================================================================ right-hand side (wing, strut, gear/float) – mirrored below
  const W = C172_GEOMETRY.wing;
  const cG = Math.cos(W.dihedral * DEG), tG = Math.tan(W.dihedral * DEG);
  const XI = W.innerSpan, XT = W.panelTip;
  const hinges: Record<string, SurfaceHinge> = {};
  const vR = b.vertexCount, tR = b.triangleCount;
  b.setPart(P.wingInnerR).setMaterial(paint(2));
  const wi = wing(b, {
    name: 'wingInner', root: [...W.rootLE] as V3, rootChord: W.rootChord, tipChord: W.rootChord, span: XI / cG, sweepLE: 0, dihedral: W.dihedral,
    incidence: W.incidenceRoot, twist: 0, airfoilRoot: '2412', tipShape: 'square', sections: d(12, 3), chordPoints: d(56, 12),
    surfaces: [{ name: 'flapR', kind: 'flap', spanStart: 0.56 / XI, spanEnd: 2.5 / XI, chord: 0.3, part: P.flapR }],
  });
  const outerRoot: V3 = [XI, W.rootLE[1] + XI * tG, W.rootLE[2]];
  b.setPart(P.wingOuterR).setMaterial(paint(2));
  const wo = wing(b, {
    name: 'wingOuter', root: outerRoot, rootChord: W.rootChord, tipChord: W.tipChord, span: (XT - XI) / cG,
    sweepLE: Math.atan((W.rootChord - W.tipChord) / ((XT - XI) / cG)) / DEG, dihedral: W.dihedral,
    incidence: W.incidenceRoot, twist: W.incidenceTip - W.incidenceRoot, airfoilRoot: '2412', tipShape: 'round', tipLength: W.tipLength,
    sections: d(16, 3), chordPoints: d(56, 12),
    surfaces: [{ name: 'aileronR', kind: 'aileron', spanStart: 0.04, spanEnd: 0.93, chord: 0.28, part: P.aileronR }],
  });
  for (const h of [...wi.surfaces, ...wo.surfaces]) hinges[h.name] = h;

  // static discharge wicks on the trailing edge (≈ 8 cm, black, slightly drooping)
  const wick = (pt: V3, part: number) => {
    b.setPart(part).setMaterial(MATERIALS.blackMatte());
    tube(b, [[pt[0], pt[1], pt[2] - 0.01], [pt[0], pt[1] - 0.004, pt[2] + 0.04], [pt[0], pt[1] - 0.01, pt[2] + 0.085]], [0.0028, 0.0022, 0.0015], { segments: 5, caps: 'round', name: 'staticWick' });
  };
  if (hi) for (const t of [0.7, 0.88]) wick(wo.point(t, 1), P.aileronR);
  b.setPart(P.wingOuterR).setMaterial(paint(2));
  const wingPointR = (x: number, c: number, side: 'upper' | 'lower' | 'camber' = 'camber'): V3 => (x <= XI ? wi.point(x / XI, c, side) : wo.point((x - XI) / (XT - XI), c, side));
  const wingPoint = (x: number, c: number, side: 'upper' | 'lower' | 'camber' = 'camber'): V3 => { const p = wingPointR(Math.abs(x), c, side); return [x < 0 ? -p[0] : p[0], p[1], p[2]]; };
  /** Chord fraction at body z for span station x (right side). */
  const chordAtZ = (x: number, z: number) => { const le = wingPointR(x, 0)[2], te = wingPointR(x, 1)[2]; return (z - le) / (te - le); };
  // torn structure on the inner/outer panel joint caps
  {
    const sd: V3 = [cG, Math.sin(W.dihedral * DEG), 0];
    const torn = MATERIALS.torn();
    for (let i = vR; i < b.vertexCount; i++) {
      const p: V3 = [b.pos[i * 3] - outerRoot[0], b.pos[i * 3 + 1] - outerRoot[1], b.pos[i * 3 + 2] - outerRoot[2]];
      const dp = p[0] * sd[0] + p[1] * sd[1];
      const dn = b.nrm[i * 3] * sd[0] + b.nrm[i * 3 + 1] * sd[1] + b.nrm[i * 3 + 2] * sd[2];
      if (Math.abs(dp) < 1e-6 && Math.abs(dn) > 0.95 && (b.part[i] === P.wingInnerR || b.part[i] === P.wingOuterR)) {
        b.col[i * 3] = torn.color[0]; b.col[i * 3 + 1] = torn.color[1]; b.col[i * 3 + 2] = torn.color[2];
        b.mat[i * 4] = torn.roughness; b.mat[i * 4 + 1] = torn.metallic; b.mat[i * 4 + 2] = 0; b.mat[i * 4 + 3] = torn.livery;
      }
    }
  }
  // fuel cap + vent on the inner panel, wing tip lenses
  b.setPart(P.wingInnerR).setMaterial(MATERIALS.aluminium());
  {
    const p = wingPointR(2.3, 0.2, 'upper');
    cylinder(b, [p[0], p[1] - 0.01, p[2]], [p[0], p[1] + 0.012, p[2]], 0.042, { segments: d(14, 8), name: 'fuelCap' });
  }
  const sTip = 1 + (0.85 * W.tipLength) / ((XT - XI) / cG);
  const tipP = wo.point(sTip, 0.16);
  const navRight: V3 = [tipP[0] + 0.025, tipP[1] - 0.005, tipP[2]];
  b.setPart(P.wingOuterR).setMaterial(MATERIALS.lens(NAV_GREEN));
  sphere(b, navRight, [0.035, 0.028, 0.06], d(12, 8), 'navLens');
  b.setMaterial(MATERIALS.lens(STROBE_WHITE, false));
  const strobeP = wo.point(sTip, 0.45);
  sphere(b, [strobeP[0] + 0.015, strobeP[1], strobeP[2]], [0.025, 0.022, 0.04], d(10, 6), 'strobeLens');
  // wing strut (streamlined, fuselage lower longeron → inner panel front spar) with end fairings
  b.setPart(P.strutR).setMaterial(paint(2));
  const strutLow: V3 = [fusHW(0.2, -0.47) - 0.01, -0.47, 0.2];
  const strutTop = wingPointR(2.45, chordAtZ(2.45, -0.06), 'lower');
  strutTop[1] += 0.01;
  floatStruts(b, [[strutLow, strutTop]], 0.12, 0.036);
  sphere(b, [strutLow[0] + 0.02, strutLow[1] + 0.015, strutLow[2]], [0.035, 0.04, 0.09], d(10, 6), 'strut.fairingLow');
  sphere(b, [strutTop[0] - 0.02, strutTop[1] - 0.015, strutTop[2]], [0.04, 0.03, 0.1], d(10, 6), 'strut.fairingTop');

  // ---- landplane: spring-steel main leg (right), step, wheel + pant
  let mainGear: BuildOut['mainGear'] = null;
  const pant = (cx: number, cy: number, cz: number, s: number, name: string) => {
    const st = [[-0.36, 0.11, 0.1, 0.06], [-0.27, 0.2, 0.19, 0.11], [-0.1, 0.24, 0.23, 0.13], [0.08, 0.24, 0.22, 0.12], [0.25, 0.18, 0.16, 0.08], [0.4, 0.07, 0.06, 0.01]];
    loft(b, st.map(([dz, w, top, bot]) => ({ z: cz + dz * s, profile: superellipse({ width: w * s, heightTop: top * s, heightBottom: bot * s, nTop: 2.3, nBottom: 2.6, yOffset: cy, xOffset: cx, n: 2 * d(20, 6) }) })), {
      segments: d(4, 1), start: { type: 'round', length: 0.07 * s, segments: 3 }, end: { type: 'point', length: 0.07 * s, segments: 3 }, name, smoothAngle: 60,
    });
  };
  if (G) {
    const axle: V3 = [1.27, C172_GEOMETRY.groundY + C172_GEOMETRY.wheelRadius.main, 0.48];
    const root: V3 = [fusHW(0.48, -0.6) - 0.03, -0.6, 0.48];
    const end: V3 = [1.16, axle[1] + 0.005, 0.48];
    b.setPart(G.mainLegR).setMaterial(steelGear);
    const mid: V3 = [root[0] + (end[0] - root[0]) * 0.5, root[1] + (end[1] - root[1]) * 0.5 - 0.015, 0.48];
    tube(b, [root, mid, end], [0.042, 0.034, 0.026], { segments: d(12, 6), caps: 'flat', name: 'mainLeg' });
    b.setMaterial(MATERIALS.chrome());
    cylinder(b, [end[0] - 0.01, axle[1], axle[2]], [1.2, axle[1], axle[2]], 0.03, { segments: d(10, 6), name: 'mainAxle' });
    // boarding step on the leg
    b.setMaterial(MATERIALS.blackMatte());
    const sp: V3 = [root[0] + (end[0] - root[0]) * 0.3, root[1] + (end[1] - root[1]) * 0.3, 0.48];
    cylinder(b, [sp[0], sp[1], sp[2] - 0.02], [sp[0], sp[1] - 0.02, sp[2] - 0.2], 0.012, { segments: 6, name: 'step.tube' });
    box(sp[0] - 0.07, sp[0] + 0.07, sp[1] - 0.045, sp[1] - 0.025, sp[2] - 0.28, sp[2] - 0.16, 0.004, 'step.pad');
    b.setPart(G.mainLegR).setMaterial(paint(6));
    pant(axle[0], axle[1], axle[2], 1, 'mainPant');
    b.setPart(G.mainWheelR);
    b.push().translate(axle[0], axle[1], axle[2]);
    wheel(b, { radius: C172_GEOMETRY.wheelRadius.main, width: 0.13, segments: d(40, 12), grooves: 2 });
    b.pop();
    mainGear = { root, axle };
  }

  // ---- seaplane: right float (+ water rudder), N-strut cage, retractable wheels
  const floatGear: FloatGearLeg[] = [];
  let rudderR: { pivot: V3; axis: V3 } | null = null;
  const FG = C172F_GEOMETRY.float;
  const deckTop = FG.deckY + 0.04;
  if (FL) {
    b.setPart(FL.floatR).setMaterial(paint(7));
    b.push().translate(FG.x, FG.deckY, FG.bowZ);
    const fh = floatHull(b, {
      length: FG.length, beam: FG.beam, depth: FG.depth, stepPosition: (FG.stepZ - FG.bowZ) / FG.length, stepHeight: FG.stepHeight, deadrise: FG.deadrise,
      // keel heights (sim FloatDef): bow ≈ −1.2…−1.25, stern −1.28 → rises as fractions of the depth below the deck
      bowRise: 0.8, sternRise: 1 + (FG.sternKeelY - FG.deckY) / FG.depth,
      deckCrown: 0.04, stations: d(40, 12), edgePoints: detail >= 0.99 ? 6 : 3, waterRudder: true, rudderPart: FL.waterRudderR, name: 'float.hull',
    });
    b.pop();
    rudderR = { pivot: [FG.x + fh.rudder!.pivot[0], FG.deckY + fh.rudder!.pivot[1], FG.bowZ + fh.rudder!.pivot[2]], axis: [0, 1, 0] };
    // deck hardware: bow bumper, cleats, hatches
    b.setMaterial(MATERIALS.rubber());
    sphere(b, [FG.x, FG.deckY - 0.07, FG.bowZ + 0.03], [0.05, 0.06, 0.07], d(10, 6), 'float.bumper');
    b.setMaterial(MATERIALS.aluminium());
    for (const z of [-3.2, 2.85]) box(FG.x - 0.018, FG.x + 0.018, deckTop - 0.005, deckTop + 0.03, z - 0.07, z + 0.07, 0.006, 'float.cleat');
    b.setMaterial({ ...MATERIALS.greyPaint(0.45), livery: 0 });
    for (const z of [-2.6, -1.6, -0.6, 1.0, 2.0]) cylinder(b, [FG.x, deckTop - 0.006, z], [FG.x, deckTop + 0.008, z], 0.055, { segments: d(12, 6), name: 'float.hatch' });
    // strut cage (right half): front + rear struts, N diagonal, boarding step on the rear strut
    b.setPart(FL.floatR).setMaterial(paint(7));
    const fF: V3 = [fusHW(-1.12, -0.5) - 0.015, -0.5, -1.12], fR: V3 = [fusHW(0.45, -0.6) - 0.015, -0.6, 0.45];
    const dF: V3 = [FG.x - 0.05, deckTop, -1.15], dR: V3 = [FG.x - 0.05, deckTop, 0.45];
    floatStruts(b, [[dF, fF], [dR, fR], [dR, fF]], 0.09, 0.034);
    b.setMaterial(MATERIALS.blackMatte());
    const sm: V3 = [dR[0] + (fR[0] - dR[0]) * 0.45, dR[1] + (fR[1] - dR[1]) * 0.45, 0.45];
    box(sm[0] - 0.06, sm[0] + 0.08, sm[1] - 0.012, sm[1] + 0.006, sm[2] - 0.2, sm[2] - 0.03, 0.004, 'float.step');
    // retractable wheels: bow (nose) wheel and main wheel in the float
    const leg = (part: number, wheelPart: number, pivot: V3, axle: V3, retracted: [number, number], r: number, w: number) => {
      b.setPart(part).setMaterial(steelGear);
      const crown: V3 = [axle[0], axle[1] + (pivot[1] - axle[1]) * 0.35, axle[2] + (pivot[2] - axle[2]) * 0.35];
      cylinder(b, [pivot[0] - 0.05, pivot[1], pivot[2]], [pivot[0] + 0.05, pivot[1], pivot[2]], 0.03, { segments: d(10, 6), name: 'floatGear.pivot' });
      tube(b, [pivot, crown], 0.032, { segments: d(10, 6), name: 'floatGear.leg' });
      for (const sx of [-1, 1]) tube(b, [[crown[0] + sx * 0.02, crown[1], crown[2]], [axle[0] + sx * (w / 2 + 0.02), crown[1] - 0.02, crown[2]], [axle[0] + sx * (w / 2 + 0.02), axle[1], axle[2]]], 0.014, { segments: 6, name: 'floatGear.fork' });
      b.setMaterial(MATERIALS.chrome());
      cylinder(b, [axle[0] - w / 2 - 0.035, axle[1], axle[2]], [axle[0] + w / 2 + 0.035, axle[1], axle[2]], 0.014, { segments: 6, name: 'floatGear.axle' });
      b.setPart(wheelPart);
      b.push().translate(axle[0], axle[1], axle[2]);
      wheel(b, { radius: r, width: w, segments: d(32, 10), grooves: 1 });
      b.pop();
      const a0 = Math.atan2(axle[2] - pivot[2], axle[1] - pivot[1]);
      const a1 = Math.atan2(retracted[1], retracted[0]);
      floatGear.push({ part, wheel: wheelPart, pivot, axle, retract: a1 - a0 });
    };
    const R = C172F_GEOMETRY.wheelRadius;
    leg(FL.noseGearR, FL.noseWheelR, [FG.x, -1.35, -2.25], [FG.x, C172F_GEOMETRY.groundY + R.nose, -2.55], [-0.05, -0.6], R.nose, 0.1);
    leg(FL.mainGearR, FL.mainWheelR, [FG.x, -1.3, 0.95], [FG.x, C172F_GEOMETRY.groundY + R.main, 0.42], [-0.12, -0.747], R.main, 0.12);
  }

  const LR: Record<number, number> = {
    [P.wingInnerR]: P.wingInnerL, [P.wingOuterR]: P.wingOuterL, [P.flapR]: P.flapL, [P.aileronR]: P.aileronL, [P.strutR]: P.strutL,
  };
  if (G) { LR[G.mainLegR] = G.mainLegL; LR[G.mainWheelR] = G.mainWheelL; }
  if (FL) {
    LR[FL.floatR] = FL.floatL; LR[FL.waterRudderR] = FL.waterRudderL; LR[FL.noseGearR] = FL.noseGearL; LR[FL.noseWheelR] = FL.noseWheelL;
    LR[FL.mainGearR] = FL.mainGearL; LR[FL.mainWheelR] = FL.mainWheelL;
  }
  const vEndR = b.vertexCount;
  b.mirrorX({ fromVertex: vR, fromTri: tR, partMap: (p) => LR[p] ?? p, suffix: '.L' });
  for (let i = vEndR; i < b.vertexCount; i++) if (b.mat[i * 4 + 2] > 0.05 && b.col[i * 3 + 1] > 0.5 && b.col[i * 3] < 0.5) { b.col[i * 3] = NAV_RED[0]; b.col[i * 3 + 1] = NAV_RED[1]; b.col[i * 3 + 2] = NAV_RED[2]; }
  hinges.flapL = mirrorHinge(hinges.flapR, P.flapL, 'flapL');
  hinges.aileronL = mirrorHinge(hinges.aileronR, P.aileronL, 'aileronL');
  if (FL) {
    const n = floatGear.length;
    const map: Record<number, [number, number]> = { [FL.noseGearR]: [FL.noseGearL, FL.noseWheelL], [FL.mainGearR]: [FL.mainGearL, FL.mainWheelL] };
    for (let k = 0; k < n; k++) {
      const g = floatGear[k];
      floatGear.push({ part: map[g.part][0], wheel: map[g.part][1], pivot: [-g.pivot[0], g.pivot[1], g.pivot[2]], axle: [-g.axle[0], g.axle[1], g.axle[2]], retract: g.retract });
    }
  }

  // left-wing only: pitot, landing + taxi lights in the leading edge, stall-warning port
  b.setPart(P.wingOuterL).setMaterial(MATERIALS.chrome());
  {
    const base = wingPoint(-3.1, 0.18, 'lower');
    tube(b, [[base[0], base[1] + 0.02, base[2]], [base[0], base[1] - 0.1, base[2] - 0.08], [base[0], base[1] - 0.11, base[2] - 0.42]], [0.012, 0.01, 0.007], { segments: 8, caps: 'round', name: 'pitot' });
  }
  b.setPart(P.wingInnerL);
  const landingLights: [V3, V3] = [wingPoint(-1.8, 0.004), wingPoint(-2.08, 0.004)];
  for (const p of landingLights) {
    b.setMaterial(MATERIALS.lens([1, 0.96, 0.88], false));
    sphere(b, [p[0], p[1], p[2] + 0.012], [0.085, 0.034, 0.03], d(12, 8), 'landingLight.lens');
  }
  b.setMaterial(MATERIALS.blackMatte());
  {
    const p = wingPoint(-2.32, 0.012, 'lower');
    sphere(b, [p[0], p[1] + 0.004, p[2]], [0.022, 0.012, 0.022], 8, 'stallWarning');
  }
  if (hi) {
    // fuel tank vent: bent tube under the left wing just behind the strut attachment, open end facing forward
    b.setPart(P.wingInnerL).setMaterial(MATERIALS.aluminium());
    const v = wingPoint(-2.38, 0.3, 'lower');
    tube(b, [[v[0], v[1] + 0.01, v[2]], [v[0], v[1] - 0.09, v[2] + 0.005], [v[0], v[1] - 0.115, v[2] - 0.02], [v[0], v[1] - 0.12, v[2] - 0.06]], 0.0055, { segments: 6, caps: 'none', name: 'fuelVent' });
    // static source button on the left fuselage side ahead of the door
    b.setPart(P.cabin).setMaterial(MATERIALS.steelDark());
    const zs = -0.86, ys = 0.03, xs = -fusHW(zs, ys);
    cylinder(b, [xs + 0.004, ys, zs], [xs - 0.003, ys, zs], 0.012, { segments: 10, name: 'staticPort' });
    b.setMaterial(MATERIALS.blackMatte());
    cylinder(b, [xs - 0.002, ys, zs], [xs - 0.0035, ys, zs], 0.0025, { segments: 6, name: 'staticPort.hole' });
  }

  // ================================================================ empennage
  const SB = C172_GEOMETRY.stab;
  const vStab = b.vertexCount, tStab = b.triangleCount;
  b.setPart(P.stabR).setMaterial(paint(3));
  const sr = wing(b, {
    name: 'stab', root: [...SB.rootLE] as V3, rootChord: SB.rootChord, tipChord: SB.tipChord, span: SB.semispan, sweepLE: Math.atan((SB.rootChord - SB.tipChord) / SB.semispan) / DEG,
    dihedral: 0, airfoilRoot: '0012', airfoilTip: '0009', tipShape: 'round', tipLength: 0.05, sections: d(9, 3), chordPoints: d(36, 10),
    surfaces: [
      { name: 'elevatorR', kind: 'elevator', spanStart: 0.06, spanEnd: 0.97, chord: 0.42, part: P.elevR },
      { name: 'trimTabR', kind: 'tab', spanStart: 0.12, spanEnd: 0.42, chord: 0.1, part: P.trimTab },
    ],
  });
  for (const h of sr.surfaces) hinges[h.name] = h;
  if (hi) wick(sr.point(0.85, 1), P.elevR);
  b.setPart(P.stabR);
  b.mirrorX({ fromVertex: vStab, fromTri: tStab, partMap: (p) => (p === P.stabR ? P.stabL : p === P.elevR ? P.elevL : p === P.trimTab ? P.elevL : p), suffix: '.L' });
  hinges.elevatorL = mirrorHinge(hinges.elevatorR, P.elevL, 'elevatorL');

  const FN = C172_GEOMETRY.fin;
  b.setPart(P.fin).setMaterial(paint(4));
  const fr = wing(b, {
    name: 'fin', root: [...FN.rootLE] as V3, rootChord: FN.rootChord, tipChord: FN.tipChord, span: FN.span, sweepLE: FN.sweepLE, dihedral: 90,
    airfoilRoot: '0010', airfoilTip: '0009', tipShape: 'square', sections: d(9, 3), chordPoints: d(36, 10),
    surfaces: [{ name: 'rudder', kind: 'rudder', spanStart: 0.04, spanEnd: 0.985, chord: 0.4, part: P.rudder }],
  });
  hinges.rudder = fr.surfaces[0];
  if (hi) wick(fr.point(0.8, 1), P.rudder);
  b.setPart(P.fin);
  const finTipLE = FN.rootLE[2] + FN.span * Math.tan(FN.sweepLE * DEG);
  const finTop: V3 = [0, FN.rootLE[1] + FN.span, finTipLE + 0.3 * FN.tipChord];
  // dorsal fillet, beacon, VOR "cat whisker" antennas
  b.setPart(P.tail).setMaterial(paint(4));
  sideShape(0, [[2.3, fusTop(2.3) - 0.04], [3.3, fusTop(3.3) + 0.03], [4.1, 0.44], [4.66, 0.62], [4.76, 0.55], [4.76, 0.15], [2.3, fusTop(2.3) - 0.14]], 0.06, 0.02, 'dorsalFin');
  b.setPart(P.fin).setMaterial(MATERIALS.lens(BEACON_RED, false));
  sphere(b, [finTop[0], finTop[1] + 0.012, finTop[2]], [0.03, 0.038, 0.05], d(12, 8), 'beacon');
  b.setMaterial(MATERIALS.chrome());
  {
    const y = 1.02, z = FN.rootLE[2] + (y - FN.rootLE[1]) * Math.tan(FN.sweepLE * DEG) + 0.16;
    for (const sx of [-1, 1]) tube(b, [[sx * 0.02, y, z], [sx * 0.2, y + 0.02, z - 0.16], [sx * 0.34, y + 0.03, z - 0.3]], 0.0055, { segments: 6, caps: 'round', name: 'vorAntenna' });
  }
  if (floats) {
    b.setPart(P.tail).setMaterial(paint(1));
    sideShape(0, [[4.05, fusBot(4.05) + 0.04], [5.65, fusBot(5.65) + 0.04], [5.55, -0.14], [5.05, -0.3], [4.55, -0.27]], 0.03, 0.01, 'ventralFin');
  }
  // tail cone: nav light, ELT whip, tie-down
  b.setPart(P.tail).setMaterial(MATERIALS.lens(NAV_WHITE));
  const tailLight: V3 = [0, 0.15, 5.985];
  sphere(b, tailLight, [0.022, 0.022, 0.03], d(10, 6), 'tailLight');
  b.setMaterial(MATERIALS.blackMatte());
  cylinder(b, [0, fusTop(2.9) - 0.01, 2.9], [0, fusTop(2.9) + 0.38, 3.02], 0.005, { r2: 0.003, segments: 6, name: 'eltAntenna' });
  b.setMaterial(MATERIALS.steelDark());
  cylinder(b, [0, fusBot(5.3) + 0.01, 5.3], [0, fusBot(5.3) - 0.06, 5.32], 0.012, { segments: 6, name: 'tieDown' });

  // antennas: two VHF comm blades on the cabin roof / wing centre section, transponder stub under the belly
  b.setPart(P.wingInnerR).setMaterial(MATERIALS.greyPaint(0.3));
  const blade = (z: number, y: number, h: number, down: boolean, name: string) => {
    b.push().translate(0, y, z).basis([0, 0, 0], [0, 0, 1], [0, down ? -1 : 1, 0], [down ? 1 : -1, 0, 0]);
    extrudeOutline(b, [[-0.1, -0.03], [0.08, -0.03], [0.07, h], [0.0, h]], 0.014, { bevel: 0.004, name });
    b.pop();
  };
  blade(0.05, wi.point(0, chordAtZ(0.001, 0.05), 'upper')[1] - 0.005, 0.3, false, 'comm1');
  blade(0.65, wi.point(0, chordAtZ(0.001, 0.65), 'upper')[1] - 0.005, 0.3, false, 'comm2');
  b.setPart(P.cabin).setMaterial(MATERIALS.blackMatte());
  cylinder(b, [0.12, fusBot(0.9) + 0.01, 0.9], [0.12, fusBot(0.9) - 0.07, 0.9], 0.005, { segments: 6, name: 'xpdrAntenna' });
  sphere(b, [0.12, fusBot(0.9) - 0.075, 0.9], 0.01, 6, 'xpdrAntenna.ball');

  // ================================================================ propeller + spinner
  const pc = C172_GEOMETRY.propCenter;
  b.setPart(P.hub).setMaterial(paint(5));
  b.push().translate(0, pc[1], -1.98);
  spinner(b, 0.165, 0.34, 2 * d(24, 8));
  b.pop();
  b.setMaterial({ color: [0.045, 0.045, 0.05], roughness: 0.5, metallic: 0.2, emissive: 0, livery: 0 });
  const vProp = b.vertexCount;
  b.push().translate(pc[0], pc[1], pc[2]);
  propeller(b, {
    blades: 2, radius: C172_GEOMETRY.propRadius, rootRadius: 0.12, rotation: 1, bladeParts: P.blades,
    chord: (t) => 0.11 + 0.06 * Math.sin(Math.PI * Math.min(1, 0.2 + t)) - 0.04 * t * t,
    pitch: (t) => 44 - 28 * t, thickness: (t) => 0.22 - 0.15 * t, airfoil: '4412', sections: d(20, 5), chordPoints: d(20, 6),
  });
  b.pop();
  for (let i = vProp; i < b.vertexCount; i++) {
    const r = Math.hypot(b.pos[i * 3] - pc[0], b.pos[i * 3 + 1] - pc[1]);
    if (r > C172_GEOMETRY.propRadius * 0.9) { b.col[i * 3] = 0.82; b.col[i * 3 + 1] = 0.82; b.col[i * 3 + 2] = 0.8; }
  }

  // ================================================================ landplane nose gear (oleo, shimmy damper, steering, pant)
  let noseGear: BuildOut['noseGear'] = null;
  if (G) {
    const top: V3 = [0, -0.47, -1.16];
    const axle: V3 = [0, C172_GEOMETRY.wheels[0][1] + C172_GEOMETRY.wheelRadius.nose, C172_GEOMETRY.wheels[0][2]];
    const dir = norm([axle[0] - top[0], axle[1] - top[1], axle[2] - top[2]]);
    const crown: V3 = [axle[0] - dir[0] * 0.2, axle[1] - dir[1] * 0.2, axle[2] - dir[2] * 0.2];
    oleo(b, { top, bottom: crown, rOuter: 0.04, rInner: 0.028, travel: C172_GEOMETRY.strutTravel.nose, upperPart: G.noseLeg, lowerPart: G.noseSlider, linkDir: [0, 0, -1], segments: d(14, 6) });
    // shimmy damper on the right of the strut
    b.setPart(G.noseLeg).setMaterial(MATERIALS.greyPaint(0.5));
    cylinder(b, [0.055, -0.66, -1.2], [0.055, -0.66, -0.98], 0.022, { segments: d(10, 6), name: 'shimmyDamper' });
    b.setMaterial(MATERIALS.chrome());
    cylinder(b, [0.055, -0.66, -1.27], [0.055, -0.66, -1.19], 0.009, { segments: 6, name: 'shimmyDamper.rod' });
    // fork + pant on the steering slider
    b.setPart(G.noseSlider).setMaterial(steelGear);
    for (const sx of [-1, 1]) tube(b, [[sx * 0.02, crown[1], crown[2]], [sx * 0.075, crown[1] - 0.03, crown[2]], [sx * 0.075, axle[1], axle[2]]], 1, { section: [[-0.01, -0.025], [0.01, -0.025], [0.01, 0.025], [-0.01, 0.025]], normal: [1, 0, 0], name: 'noseFork' });
    cylinder(b, [-0.09, axle[1], axle[2]], [0.09, axle[1], axle[2]], 0.015, { segments: 8, name: 'noseAxle' });
    b.setMaterial(paint(6));
    pant(axle[0], axle[1], axle[2], 0.86, 'nosePant');
    b.setPart(G.noseWheel);
    b.push().translate(axle[0], axle[1], axle[2]);
    wheel(b, { radius: C172_GEOMETRY.wheelRadius.nose, width: 0.11, segments: d(36, 10), grooves: 2 });
    b.pop();
    noseGear = { top, axle };
  }

  // ================================================================ seaplane: symmetric cage parts + accessories
  if (FL) {
    b.setPart(FL.floatR).setMaterial(paint(7));
    const y = deckTop + 0.02;
    floatStruts(b, [[[-FG.x + 0.12, y, -1.15], [FG.x - 0.12, y, -1.15]], [[-FG.x + 0.12, y, 0.45], [FG.x - 0.12, y, 0.45]]], 0.08, 0.03);
    b.setMaterial(MATERIALS.chrome());
    const wF = fusHW(-1.12, -0.5) - 0.02, wR = fusHW(0.45, -0.6) - 0.02;
    floatStruts(b, [
      [[-FG.x + 0.1, y + 0.01, -1.13], [wF, -0.5, -1.1]], [[FG.x - 0.1, y + 0.01, -1.17], [-wF, -0.5, -1.14]],
      [[-FG.x + 0.1, y + 0.01, 0.47], [wR, -0.6, 0.47]], [[FG.x - 0.1, y + 0.01, 0.43], [-wR, -0.6, 0.43]],
    ], 0.014, 0.007);
    // paddle clipped to the left float deck
    b.setPart(FL.floatL).setMaterial({ color: [0.45, 0.3, 0.15], roughness: 0.6, metallic: 0, emissive: 0, livery: 0 });
    cylinder(b, [-FG.x - 0.15, deckTop + 0.02, -0.55], [-FG.x - 0.15, deckTop + 0.02, 0.5], 0.014, { segments: 8, name: 'paddle.shaft' });
    sphere(b, [-FG.x - 0.15, deckTop + 0.02, 0.7], [0.075, 0.012, 0.2], d(12, 8), 'paddle.blade');
    b.setMaterial(MATERIALS.blackMatte());
    for (const z of [-0.3, 0.3]) box(-FG.x - 0.19, -FG.x - 0.11, deckTop - 0.01, deckTop + 0.04, z - 0.015, z + 0.015, 0.004, 'paddle.clip');
  }

  // ================================================================ walk surfaces
  const walk: WalkSurface[] = [];
  walk.push({ name: 'cabinFloor', part: P.cabin, corners: [[-0.35, FLOOR + 0.015, -0.9], [-0.35, FLOOR + 0.015, 1.4], [0.35, FLOOR + 0.015, 1.4], [0.35, FLOOR + 0.015, -0.9]], normal: [0, 1, 0], grip: 0.9 });
  // High-wing: no wing walk surfaces. The wing is 2.4 m above the ground; exits end on the ground (landplane) or on the
  // float deck (amphibian) – never on the wing.
  if (FL) {
    for (const sx of [1, -1]) {
      const x = sx * FG.x, y = deckTop;
      walk.push({ name: sx > 0 ? 'floatDeckR' : 'floatDeckL', part: sx > 0 ? FL.floatR : FL.floatL, corners: [[x - 0.22, y, -3.0], [x - 0.22, y, 2.7], [x + 0.22, y, 2.7], [x + 0.22, y, -3.0]], normal: [0, 1, 0], grip: 0.75 });
    }
  }

  const rudderL = rudderR ? { pivot: [-rudderR.pivot[0], rudderR.pivot[1], rudderR.pivot[2]] as V3, axis: [0, 1, 0] as V3 } : null;
  return {
    b, glass, hinges, headPivot: fig.headPivot, walk, wingPoint, navLens: { left: [-navRight[0], navRight[1], navRight[2]], right: navRight }, finTop, doorHinge,
    noseGear, mainGear, floatGear, waterRudders: rudderR && rudderL ? { R: rudderR, L: rudderL } : null, yokeHub, landingLights,
  };
}

// ------------------------------------------------------------------ animation
function wireAnimation(parts: PartDef[], pp: Parts, o: BuildOut) {
  const { P, G, FL } = pp;
  const set = (i: number, h: { pivot: V3; axis: V3 }, animate: PartDef['animate']) => { parts[i].pivot = [...h.pivot] as V3; parts[i].axis = [...h.axis] as V3; parts[i].animate = animate; };
  const H = o.hinges;
  set(P.aileronR, H.aileronR, hingeAnim((c) => c.state.aileronRight));
  set(P.aileronL, H.aileronL, hingeAnim((c) => c.state.aileronLeft));
  // single-slotted flaps 0/10/20/30° with rearward translation
  const flapAngle = (c: AnimContext) => c.state.flaps * 30 * DEG;
  const flapTravel = (c: AnimContext) => c.state.flaps * 0.1;
  set(P.flapR, H.flapR, hingeSlideAnim(flapAngle, H.flapR.aft, flapTravel));
  set(P.flapL, H.flapL, hingeSlideAnim(flapAngle, H.flapL.aft, flapTravel));
  set(P.elevR, H.elevatorR, hingeAnim((c) => -c.state.elevator));
  set(P.elevL, H.elevatorL, hingeAnim((c) => -c.state.elevator));
  set(P.trimTab, H.trimTabR, hingeAnim((c) => (c.state.controls?.trim ?? 0) * 0.35 + c.state.elevator * 0.2));
  set(P.rudder, H.rudder, hingeAnim((c) => c.state.rudder));

  // left cabin door: hinged at its front edge (vertical axis), opens outward
  set(P.doorL, { pivot: o.doorHinge, axis: [0, 1, 0] }, hingeAnim((c) => -c.doorOpen * 62 * DEG));
  const dR = mirrorPivot(o.doorHinge, [0, 1, 0]);
  parts[P.doorR].pivot = dR.pivot; parts[P.doorR].axis = dR.axis;

  // propeller
  const pc = C172_GEOMETRY.propCenter;
  set(P.hub, { pivot: pc, axis: [0, 0, -1] }, hingeAnim((c) => c.propAngle[0] ?? 0));
  for (const bl of P.blades) { parts[bl].pivot = [...pc] as V3; parts[bl].axis = [0, 0, -1]; parts[bl].visibility = (c) => 1 - seq(c.propBlur[0] ?? 0, 0.35, 0.85); }

  // yokes: push/pull along the column, turn like a wheel
  for (const [i, h] of [[P.yokeL, o.yokeHub.L], [P.yokeR, o.yokeHub.R]] as [number, V3][]) {
    set(i, { pivot: h, axis: [0, 0, 1] }, hingeSlideAnim((c) => -(c.state.controls?.roll ?? 0) * 0.7, [0, 0, 1], (c) => (c.state.controls?.pitch ?? 0) * 0.07));
  }

  // pilot head look-around
  const tmp = new Float64Array(16);
  parts[P.pilotHead].pivot = [...o.headPivot] as V3;
  parts[P.pilotHead].animate = (c: AnimContext, out: M4, p: PartDef) => {
    const s = c.state;
    const k = Math.min(1, c.dt * 2.5);
    const yawT = -(s.controls?.roll ?? 0) * 0.45 - (s.controls?.yaw ?? 0) * 0.2 + 0.2 * Math.sin(c.time * 0.19) * Math.sin(c.time * 0.06);
    const pitT = -(s.controls?.pitch ?? 0) * 0.1 + (s.onGround ? -0.04 : 0.03) + 0.05 * Math.sin(c.time * 0.13);
    const yaw = (c.smooth.c172y = (c.smooth.c172y ?? 0) + (yawT - (c.smooth.c172y ?? 0)) * k);
    const pit = (c.smooth.c172p = (c.smooth.c172p ?? 0) + (pitT - (c.smooth.c172p ?? 0)) * k);
    mHinge(out, p.pivot, [0, 1, 0], yaw);
    mMul(out, out, mHinge(tmp, p.pivot, [1, 0, 0], pit));
  };

  if (G && o.noseGear && o.mainGear) {
    const GE = C172_GEOMETRY;
    // spring-steel mains: the leg flexes about its root so the axle rises by travel·compression
    for (const [leg, wh, sx, gi] of [[G.mainLegR, G.mainWheelR, 1, 2], [G.mainLegL, G.mainWheelL, -1, 1]] as [number, number, number, number][]) {
      const r = o.mainGear.root, a = o.mainGear.axle;
      const k = GE.strutTravel.main / (a[0] - r[0]);
      const m = sx > 0 ? { pivot: r, axis: [0, 0, 1] as V3 } : mirrorPivot(r, [0, 0, 1]);
      set(leg, m, hingeAnim((c) => (c.state.gearCompression?.[gi] ?? 0) * k));
      set(wh, { pivot: [sx * a[0], a[1], a[2]], axis: [1, 0, 0] }, hingeAnim((c) => -(c.state.wheelRotation?.[gi] ?? 0)));
    }
    const { top, axle } = o.noseGear;
    const up = norm([top[0] - axle[0], top[1] - axle[1], top[2] - axle[2]]);
    set(G.noseSteer, { pivot: axle, axis: up }, hingeAnim((c) => -(c.state.steering ?? 0)));
    set(G.noseSlider, { pivot: axle, axis: up }, slideAnim((c) => (c.state.gearCompression?.[0] ?? 0) * GE.strutTravel.nose));
    set(G.noseWheel, { pivot: axle, axis: [1, 0, 0] }, hingeAnim((c) => -(c.state.wheelRotation?.[0] ?? 0)));
    parts[G.noseLeg].pivot = [...top] as V3;
  }
  if (FL && o.waterRudders) {
    for (const g of o.floatGear) {
      set(g.part, { pivot: g.pivot, axis: [1, 0, 0] }, hingeAnim((c) => (1 - c.state.gear) * g.retract));
      const gi = g.axle[2] < -1 ? 0 : g.axle[0] < 0 ? 1 : 2;
      set(g.wheel, { pivot: g.axle, axis: [1, 0, 0] }, hingeAnim((c) => -(c.state.wheelRotation?.[gi] ?? 0)));
    }
    // water rudders (both turn the same way, nose-right rudder → trailing edges to +X)
    set(FL.waterRudderR, o.waterRudders.R, hingeAnim((c) => c.state.rudder * 1.8));
    set(FL.waterRudderL, o.waterRudders.L, hingeAnim((c) => c.state.rudder * 1.8));
  }
}

// ------------------------------------------------------------------ livery
function makeLivery(reg: string, floats: boolean): Livery {
  const n = norm([0, 1, -0.03]);
  const paint: PaintRegion[] = [
    // red cheat line rising gently to the tail, thin dark-blue pinstripe below
    { group: 1, color: RED, shape: { type: 'slab', normal: n, d0: -0.03, d1: 0.075 } },
    { group: 1, color: BLUE, shape: { type: 'slab', normal: n, d0: -0.095, d1: -0.055 } },
    // anti-glare panel ahead of the windshield
    { group: 1, color: [0.012, 0.012, 0.013], roughness: 0.85, shape: { type: 'box', min: [-0.3, 0.33, -1.42], max: [0.3, 0.7, -1.04] } },
    // red wing tips / stab tips, red fin cap with a blue band, red spinner, red wheel pants
    { group: 2, color: RED, shape: { type: 'box', min: [5.05, -5, -10], max: [10, 5, 10] }, mirrorX: true },
    { group: 3, color: RED, shape: { type: 'box', min: [1.55, -5, -10], max: [10, 5, 10] }, mirrorX: true },
    { group: 4, color: RED, shape: { type: 'box', min: [-5, 1.2, -10], max: [5, 5, 10] } },
    { group: 4, color: BLUE, shape: { type: 'box', min: [-5, 1.14, -10], max: [5, 1.2, 10] } },
    { group: 5, color: RED, shape: { type: 'box', min: [-5, -5, -10], max: [5, 5, 10] } },
    { group: 6, color: RED, shape: { type: 'box', min: [-5, -5, -10], max: [5, 5, 10] } },
  ];
  // floats: white topsides, dark-blue bottoms
  if (floats) paint.push({ group: 7, color: BLUE, roughness: 0.4, shape: { type: 'below', curve: [-1.47, 0, 0, 0] } });
  return {
    name: `Swiss flying club ${reg}`, paint, decals: [], stains: [], weathering: 0.18,
    panelLines: { spacingU: 0.5, spacingV: 0.9, width: 0.003, strength: 0.36, rivetSpacing: 0.04 },
    atlas: [
      { key: 'swiss', kind: 'swissRoundel', width: 128, height: 128 },
      { key: 'reg', kind: 'text', width: 512, height: 112, text: reg, color: '#101828', font: 'bold 92px sans-serif' },
    ],
  };
}

// ------------------------------------------------------------------ model assembly
/** Raw builders (for validation tools/tests): LOD at `detail`. */
export function c172Builders(detail = 1, floats = false) {
  const pp = makeParts(floats);
  return { ...buildMeshes(detail, pp, floats), parts: pp };
}

function buildModel(floats: boolean): C172Model {
  const pp = makeParts(floats);
  const { pl, P, G, FL } = pp;
  const parts = pl.parts;
  const lod0 = buildMeshes(1, pp, floats);
  const lod1 = buildMeshes(0.42, pp, floats);
  wireAnimation(parts, pp, lod0);
  finalizeParts(parts, lod0.b);
  const GE = C172_GEOMETRY;
  const reg = floats ? 'HB-CWF' : 'HB-CQW';

  // ---- lights
  const nl = lod0.navLens.left, nr = lod0.navLens.right;
  const lights: LightDef[] = [
    { name: 'navLeft', type: 'nav', position: [nl[0] - 0.03, nl[1], nl[2]], part: P.wingOuterL, color: NAV_RED, intensity: 150, size: 0.06, direction: norm([-Math.sin(55 * DEG), 0, -Math.cos(55 * DEG)]), sectorDeg: 58, pattern: 'steady' },
    { name: 'navRight', type: 'nav', position: [nr[0] + 0.03, nr[1], nr[2]], part: P.wingOuterR, color: NAV_GREEN, intensity: 150, size: 0.06, direction: norm([Math.sin(55 * DEG), 0, -Math.cos(55 * DEG)]), sectorDeg: 58, pattern: 'steady' },
    { name: 'navTail', type: 'nav', position: [0, 0.15, 6.02], part: P.tail, color: NAV_WHITE, intensity: 110, size: 0.05, direction: [0, 0, 1], sectorDeg: 72, pattern: 'steady' },
    { name: 'strobeLeft', type: 'strobe', position: [nl[0] - 0.02, nl[1], nl[2] + 0.4], part: P.wingOuterL, color: STROBE_WHITE, intensity: 1600, size: 0.09, pattern: 'double', period: 1.1, phase: 0 },
    { name: 'strobeRight', type: 'strobe', position: [nr[0] + 0.02, nr[1], nr[2] + 0.4], part: P.wingOuterR, color: STROBE_WHITE, intensity: 1600, size: 0.09, pattern: 'double', period: 1.1, phase: 0 },
    { name: 'beacon', type: 'beacon', position: [0, lod0.finTop[1] + 0.03, lod0.finTop[2]], part: P.fin, color: BEACON_RED, intensity: 450, size: 0.07, pattern: 'beacon', period: 1.0, phase: 0 },
    { name: 'landing', type: 'landing', position: [lod0.landingLights[0][0], lod0.landingLights[0][1], lod0.landingLights[0][2] - 0.02], part: P.wingInnerL, color: [1, 0.93, 0.82], intensity: 1400, size: 0.06, direction: norm([0, -Math.tan(7 * DEG), -1]), sectorDeg: 75, coneDeg: 8, coneLength: 45, pattern: 'steady' },
    { name: 'taxi', type: 'taxi', position: [lod0.landingLights[1][0], lod0.landingLights[1][1], lod0.landingLights[1][2] - 0.02], part: P.wingInnerL, color: [1, 0.93, 0.82], intensity: 900, size: 0.05, direction: norm([0.08, -0.1, -1]), sectorDeg: 75, coneDeg: 16, coneLength: 25, pattern: 'steady' },
  ];

  // ---- livery decals / stains
  const livery = makeLivery(reg, floats);
  const up: V3 = [0, 1, 0];
  const regZ = 2.68, regY = 0.29;
  const fx = halfW(outerAt(regZ), regY);
  const flagY = 0.92, flagZ = 5.15;
  const underWing = lod0.wingPoint(-3.45, 0.45, 'lower');
  const side: DecalDef[] = [
    { source: 'reg', center: [fx, regY, regZ], right: [0, 0, -1], up, width: 1.3, height: 0.28, depth: 0.12, group: 1 },
    { source: 'swiss', center: [0.04, flagY, flagZ], right: [0, 0, -1], up, width: 0.3, height: 0.3, depth: 0.08, group: 4 },
  ];
  livery.decals = [...side, ...side.map(mirrorDecal), { source: 'reg', center: underWing, right: [-1, 0, 0], up: [0, 0, -1], width: 2.0, height: 0.46, depth: 0.1, group: 2 }];
  livery.stains = [
    { start: GE.exhaust, dir: [-0.05, 0.02, 1], length: 2.4, radius: 0.14, strength: 0.5 },
    // oil breather / cowl drain streak along the belly, brake fluid weep behind the main wheels
    { start: [0.06, -0.7, -1.05], dir: [-0.01, 0.03, 1], length: 3.2, radius: 0.08, strength: 0.38, color: OIL, roughness: 0.22 },
    { start: [0, -0.46, -0.2], dir: [0, 0.02, 1], length: 2.6, radius: 0.12, strength: 0.22, color: OIL, roughness: 0.3 },
    // fuel vent / wing strut grime under the wing, exhaust soot on the nose-gear leg fairing side
    { start: [2.45, 0.86, -0.2], dir: [0.05, 0, 1], length: 1.4, radius: 0.08, strength: 0.25, mirrorX: true },
  ];
  livery.clearcoat = 0.75;
  livery.panelLines.variation = 0.45;
  const W0 = GE.wing.rootLE, ST = GE.stab.rootLE;
  livery.occluders = [
    // wing root on the cabin roof, tailplane and fin roots
    { center: [0.52, W0[1] - 0.05, W0[2] + 0.75], radii: [0.22, 0.16, 0.95], strength: 0.32, mirrorX: true },
    { center: [0.22, ST[1] + 0.02, ST[2] + 0.62], radii: [0.2, 0.12, 0.7], strength: 0.3, mirrorX: true },
    { center: [0, GE.fin.rootLE[1] + 0.06, GE.fin.rootLE[2] + 0.75], radii: [0.14, 0.1, 0.85], strength: 0.25 },
    // cowl underside opening / nose-gear area, wing-strut fuselage fitting
    { center: [0, -0.68, -1.45], radii: [0.22, 0.13, 0.3], strength: 0.45 },
    { center: [0.5, -0.47, 0.2], radii: [0.12, 0.1, 0.18], strength: 0.3, mirrorX: true },
  ];
  if (!floats) {
    // wheels inside the fairings (pants) and the nose wheel fork
    const mw = GE.wheels[2], nw = GE.wheels[0];
    livery.occluders.push(
      { center: [mw[0], mw[1] + GE.wheelRadius.main, mw[2]], radii: [0.12, 0.22, 0.32], strength: 0.5, mirrorX: true },
      { center: [nw[0], nw[1] + GE.wheelRadius.nose, nw[2]], radii: [0.1, 0.2, 0.26], strength: 0.45 },
    );
  } else {
    // float struts meeting the float decks
    const F = C172F_GEOMETRY.float;
    livery.occluders.push({ center: [F.x, F.deckY + 0.02, -0.9], radii: [0.22, 0.1, 1.6], strength: 0.3, mirrorX: true });
  }

  // corrugated control-surface skins: compress the chordwise surface coordinate so the panel-line shader draws ribs
  const corrugated = new Set([P.aileronL, P.aileronR, P.elevL, P.elevR, P.rudder]);
  for (const o of [lod0, lod1]) for (let i = 0; i < o.b.vertexCount; i++) if (corrugated.has(o.b.part[i])) o.b.uv[i * 2] *= 8;

  const L0 = { mesh: lod0.b.build(), glass: lod0.glass.build(), minPixels: 70 };
  const L1 = { mesh: lod1.b.build(), glass: lod1.glass.build(), minPixels: 0 };
  const bounds = L0.mesh.bounds;
  const radius = Math.max(...[0, 1, 2].map((k) => Math.max(Math.abs(bounds.min[k]), Math.abs(bounds.max[k])))) * 1.05;

  // ---- effect anchors
  const wheels = floats
    ? [
        { name: 'nose', contact: [...C172F_GEOMETRY.wheels[0]] as V3, radius: C172F_GEOMETRY.wheelRadius.nose, part: FL!.noseGearR },
        { name: 'left', contact: [...C172F_GEOMETRY.wheels[1]] as V3, radius: C172F_GEOMETRY.wheelRadius.main, part: FL!.mainGearL },
        { name: 'right', contact: [...C172F_GEOMETRY.wheels[2]] as V3, radius: C172F_GEOMETRY.wheelRadius.main, part: FL!.mainGearR },
      ]
    : [
        { name: 'nose', contact: [...GE.wheels[0]] as V3, radius: GE.wheelRadius.nose, part: G!.noseSlider },
        { name: 'left', contact: [...GE.wheels[1]] as V3, radius: GE.wheelRadius.main, part: G!.mainLegL },
        { name: 'right', contact: [...GE.wheels[2]] as V3, radius: GE.wheelRadius.main, part: G!.mainLegR },
      ];
  const FG = C172F_GEOMETRY.float;
  const water: WaterAnchor[] = floats
    ? ([[-1, 'L', FL!.floatL], [1, 'R', FL!.floatR]] as [number, string, number][]).flatMap(([sx, s, part]) => [
        { name: 'bow' + s, kind: 'bow' as const, position: [sx * FG.x, FG.keelY + 0.42, FG.bowZ + 0.45] as V3, part },
        { name: 'step' + s, kind: 'step' as const, position: [sx * FG.x, FG.keelY + 0.03, FG.stepZ] as V3, part },
        { name: 'stern' + s, kind: 'stern' as const, position: [sx * FG.x, -1.3, FG.sternZ - 0.05] as V3, part },
      ])
    : [];
  const ex = GE.exhaust;
  const pilotParts = parts.map((p, i) => (p.tags?.includes('seat:front') ? i : -1)).filter((i) => i >= 0);
  const eye = eyeOf(lod0.headPivot);
  const standY = floats ? C172F_GEOMETRY.float.deckY + 0.05 : GE.groundY;
  const exitX = floats ? C172F_GEOMETRY.float.x : 0.95;
  return {
    id: floats ? 'c172f' : 'c172',
    name: floats ? 'Cessna 172 Amphibian' : 'Cessna 172S Skyhawk SP',
    parts,
    lods: [L0, L1],
    lightsOnlyPixels: 4,
    lights,
    // floats: hydrostatic draft at rest ≈ 0.17–0.2 m (sim V-bottom sections); floatImmersion ≈ 1 at rest, → 0 planing
    wetHull: floats ? { group: 7, keelY: FG.keelY, maxDraft: 0.2 } : undefined,
    anchors: {
      exhausts: [{ name: 'exhaust', position: [...ex] as V3, direction: norm([0.05, -0.55, 1]), radius: 0.032, kind: 'piston', part: P.fusFront }],
      props: [{ hubPart: P.hub, bladeParts: P.blades, center: [...GE.propCenter] as V3, axis: [0, 0, -1], radius: GE.propRadius, hubRadius: 0.165, blades: 2, rotation: 1, chord: 0.15, color: [0.045, 0.045, 0.05], tipColor: [0.82, 0.82, 0.8] }],
      wheels,
      wingtips: [{ position: [nl[0], nl[1], nl[2] + 0.5], part: P.wingOuterL }, { position: [nr[0], nr[1], nr[2] + 0.5], part: P.wingOuterR }],
      flapEdges: [{ position: lod0.hinges.flapL.hingeB, part: P.flapL }, { position: lod0.hinges.flapR.hingeB, part: P.flapR }],
      contrails: [{ position: [...ex] as V3, part: P.fusFront }],
    },
    water,
    livery,
    walk: {
      surfaces: lod0.walk,
      exits: [
        { name: 'doorLeft', position: [-exitX, standY, -0.35], outward: [-1, 0, 0], part: P.doorL, channel: 'door', seats: ['front', 'frontRight'] },
        { name: 'doorRight', position: [exitX, standY, -0.35], outward: [1, 0, 0], part: P.doorR, channel: 'door', seats: ['frontRight'] },
      ],
      seats: [
        { name: 'front', eye, seat: [...GE.pilotHip] as V3, exit: 'doorLeft', pilotParts },
        { name: 'frontRight', eye: [-eye[0], eye[1], eye[2]], seat: [-GE.pilotHip[0], GE.pilotHip[1], GE.pilotHip[2]], exit: 'doorRight', pilotParts: [] },
      ],
    },
    interiorVolume: { center: [0, 0.18, -0.05], radii: [0.54, 0.62, 1.05] },
    bounds,
    radius,
  };
}

/** Eye point from the baked head pivot. */
function eyeOf(head: V3): V3 { return [head[0], head[1] + 0.12, head[2] - 0.1]; }
function norm(v: V3): V3 { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

/** Build the Cessna 172S (landplane). */
export function buildC172(): C172Model { return buildModel(false); }
/** Build the Cessna 172 on amphibious floats. */
export function buildC172F(): C172Model { return buildModel(true); }

/** Register both models: `registerC172Models(registerAircraftModel)` (in src/aircraft/render/system.ts). */
export function registerC172Models(register: (id: string, factory: () => AircraftModel) => void) {
  register('c172', buildC172);
  register('c172f', buildC172F);
}

/** Convenience for tests: a neutral AircraftState-like object. */
export function c172RestState(id: AircraftId = 'c172'): AircraftState {
  return {
    id, position: new Float64Array(3), orientation: new Float64Array([0, 0, 0, 1]), velocity: new Float64Array(3), angularVelocity: new Float64Array(3), gForce: new Float64Array([0, 1, 0]),
    ias: 0, tas: 0, mach: 0, groundSpeed: 0, altitude: 0, agl: 0, verticalSpeed: 0, heading: 0, pitch: 0, roll: 0, aoa: 0, sideslip: 0,
    windAtAircraft: new Float64Array(3), airDensity: 1.225, throttle: 0, afterburner: 0, engineN: 0, propRpm: 0, thrust: 0, fuel: 145, fuelFlow: 0, fuelCapacity: 145, engineRunning: false,
    aileronLeft: 0, aileronRight: 0, elevator: 0, rudder: 0, flaps: 0, gear: 1, speedBrake: 0, gearCompression: [0, 0, 0], wheelRotation: [0, 0, 0], steering: 0,
    onGround: true, onWater: false, floatImmersion: 0, stalled: false, buffet: 0, overspeed: false, crashed: false, crash: null, occupied: true,
    controls: { pitch: 0, roll: 0, yaw: 0, throttle: 0, trim: 0, flaps: 0, gearDown: true, brake: 0, parkingBrake: false, speedBrake: 0, engineOn: false, navLights: true, landingLights: false, strobes: true, autopilot: false },
  };
}
