// Pilatus PC-21 (Swiss Air Force, A-107) – fully procedural exterior model.
//
// Body frame: +X right, +Y up, −Z nose, origin at the CG (≈ 25 % MAC on the fuselage reference line).
// Public data: length 11.23 m, span 9.11 m, height 3.75 m, wing area ≈ 15.2 m², Hartzell 5-blade 2.39 m prop.
import type { AircraftState } from '../../sim/types';
import {
  bakeFigure, PILOT_FIGURE, canopy, cylinder, extrudeOutline, fillet, finalizeParts, hingeAnim, hingeSlideAnim, intakeLip, loft, MATERIALS,
  MeshBuilder, mHinge, mirrorDecal, mirrorHinge, mirrorPivot, mMul, oleo, PartList, plate, propeller, SEATED_POSE, seq, slideAnim,
  sphere, spinner, superellipse, tube, tubProfile, wheel, wing,
  type AircraftModel, type AnimContext, type DecalDef, type LightDef, type Livery, type M4, type Material, type PaintRegion, type PartDef,
  type RGB, type SurfaceHinge, type V2, type V3, type WalkSurface,
} from '../lib';
import { BEACON_RED, NAV_GREEN, NAV_RED, NAV_WHITE, STROBE_WHITE } from '../lib/model';
import { OIL } from '../lib/livery';

const DEG = Math.PI / 180;

/** Key geometry in body coordinates (m). Reconcile with AIRCRAFT_INFO.pc21 in src/sim. */
export const PC21_GEOMETRY = {
  length: 11.23,
  span: 9.11,
  height: 3.75,
  /** Wheel contact points, gear fully extended (nose, left main, right main). */
  wheels: [[0, -1.6, -2.85], [-1.3, -1.6, 0.42], [1.3, -1.6, 0.42]] as [V3, V3, V3],
  wheelRadius: { nose: 0.2, main: 0.27 },
  /** Strut travel (m) for gearCompression = 1. */
  strutTravel: { nose: 0.2, main: 0.22 },
  /** Ground plane (wheel contact height). */
  groundY: -1.6,
  /** Pilot eye points (front = student/pilot seat, rear = instructor). */
  eyeFront: [0, 0.916, -1.262] as V3,
  eyeRear: [0, 1.036, -0.142] as V3,
  propCenter: [0, 0, -4.62] as V3,
  propRadius: 1.195,
  propBlades: 5,
  exhausts: [[-0.6, 0.02, -3.03], [0.6, 0.02, -3.03]] as [V3, V3],
  wingtips: [[-4.56, -0.12, 0.15], [4.56, -0.12, 0.15]] as [V3, V3],
  navLights: { left: [-4.58, -0.13, -0.05] as V3, right: [4.58, -0.13, -0.05] as V3, tail: [0, 0.31, 6.16] as V3 },
  landingLights: [[-1.25, -0.9, 0.3], [1.25, -0.9, 0.3]] as [V3, V3],
  /** Wing reference: root LE at the centreline, MAC, 25 % MAC (= CG) station. */
  wing: { rootLE: [0, -0.5, -0.866] as V3, rootChord: 2.2, tipChord: 1.15, sweepLE: 12, dihedral: 5, mac: 1.73 },
} as const;

const GROUND_Y = -1.6;
const RED: RGB = [0.58, 0.012, 0.018];
const WHITE: RGB = [0.8, 0.8, 0.79];

// fuselage stations: z, width, top, bottom, y of max width, top/bottom exponents, cockpit tub depth (0..1)
const FUS: [number, number, number, number, number, number, number, number][] = [
  [-4.52, 0.62, 0.31, -0.31, 0.0, 2.0, 2.0, 0],
  [-4.36, 0.72, 0.37, -0.4, -0.02, 2.1, 2.1, 0],
  [-4.0, 0.84, 0.44, -0.52, -0.05, 2.3, 2.3, 0],
  [-3.5, 0.91, 0.5, -0.58, -0.06, 2.5, 2.4, 0],
  [-3.0, 0.95, 0.55, -0.62, -0.08, 2.6, 2.5, 0],
  [-2.45, 0.98, 0.6, -0.66, -0.1, 2.7, 2.6, 0],
  [-2.05, 1.0, 0.62, -0.69, -0.12, 4.2, 2.6, 1],
  [-1.6, 1.02, 0.62, -0.72, -0.14, 5.0, 2.5, 1],
  [-0.8, 1.03, 0.62, -0.74, -0.16, 5.0, 2.5, 1],
  [0.0, 1.02, 0.63, -0.74, -0.16, 5.0, 2.5, 1],
  [0.7, 0.98, 0.68, -0.72, -0.15, 4.4, 2.4, 1],
  [1.15, 0.92, 0.86, -0.68, -0.12, 2.6, 2.4, 0],
  [1.8, 0.82, 0.78, -0.6, -0.08, 2.5, 2.3, 0],
  [2.6, 0.66, 0.67, -0.46, -0.02, 2.4, 2.2, 0],
  [3.5, 0.5, 0.58, -0.28, 0.05, 2.3, 2.1, 0],
  [4.4, 0.36, 0.52, -0.1, 0.12, 2.2, 2.0, 0],
  [5.2, 0.25, 0.48, 0.05, 0.2, 2.1, 2.0, 0],
  [5.9, 0.15, 0.44, 0.17, 0.28, 2.0, 2.0, 0],
];
const CUT_FRONT = -2.45, CUT_TAIL = 2.6;

// canopy (height above the sill at y = SILL)
const SILL = 0.56;
const CANOPY: [number, number][] = [[-2.25, 0.03], [-2.0, 0.33], [-1.75, 0.5], [-1.3, 0.6], [-0.8, 0.62], [-0.4, 0.64], [0.0, 0.7], [0.4, 0.66], [0.8, 0.49], [1.1, 0.27], [1.3, 0.08]];

/** Part indices of the PC-21 (stable; use names via model.parts for other code). */
function makeParts() {
  const pl = new PartList();
  const Z: V3 = [0, 0, 0], AX: V3 = [1, 0, 0];
  const S = (name: string, parent: string, mass: number, extra: Partial<PartDef> = {}) => pl.add({ name, parent, pivot: Z, axis: AX, mass, ...extra });
  const P = {
    fusFront: S('fuselageFront', 'root', 330, { breakable: true }),
    fusCentre: S('fuselageCentre', 'root', 360, { breakable: true }),
    fusTail: S('fuselageTail', 'root', 70, { breakable: true }),
    wingInnerR: S('wingInnerR', 'fuselageCentre', 120, { breakable: true }),
    wingOuterR: S('wingOuterR', 'wingInnerR', 45, { breakable: true }),
    wingInnerL: S('wingInnerL', 'fuselageCentre', 120, { breakable: true }),
    wingOuterL: S('wingOuterL', 'wingInnerL', 45, { breakable: true }),
    flapR: S('flapR', 'wingInnerR', 10, { breakable: true }),
    flapL: S('flapL', 'wingInnerL', 10, { breakable: true }),
    aileronR: S('aileronR', 'wingOuterR', 8, { breakable: true }),
    aileronL: S('aileronL', 'wingOuterL', 8, { breakable: true }),
    stabR: S('stabR', 'fuselageTail', 14, { breakable: true }),
    stabL: S('stabL', 'fuselageTail', 14, { breakable: true }),
    elevR: S('elevatorR', 'stabR', 5, { breakable: true }),
    elevL: S('elevatorL', 'stabL', 5, { breakable: true }),
    trimTab: S('trimTabL', 'elevatorL', 0.5),
    fin: S('fin', 'fuselageTail', 18, { breakable: true }),
    rudder: S('rudder', 'fin', 6, { breakable: true }),
    canopy: S('canopy', 'fuselageCentre', 40, { breakable: true }),
    hub: S('propHub', 'fuselageFront', 20, { breakable: true }),
    blades: [0, 1, 2, 3, 4].map((k) => S('blade' + k, 'propHub', 9, { breakable: true, tags: ['blade'] })),
    speedBrake: S('speedBrake', 'fuselageCentre', 8, { breakable: true }),
    noseLeg: S('noseLeg', 'fuselageCentre', 15, { breakable: true, tags: ['gear'] }),
    noseSteer: S('noseSteer', 'noseLeg', 1, { tags: ['gear'] }),
    noseSlider: S('noseSlider', 'noseSteer', 5, { tags: ['gear'] }),
    noseWheel: S('noseWheel', 'noseSlider', 6, { tags: ['gear'] }),
    noseDoorL: S('noseDoorL', 'fuselageCentre', 2, { breakable: true }),
    noseDoorR: S('noseDoorR', 'fuselageCentre', 2, { breakable: true }),
    mainLegR: S('mainLegR', 'wingInnerR', 28, { breakable: true, tags: ['gear'] }),
    mainSliderR: S('mainSliderR', 'mainLegR', 6, { tags: ['gear'] }),
    mainWheelR: S('mainWheelR', 'mainSliderR', 12, { tags: ['gear'] }),
    mainDoorR: S('mainDoorR', 'wingInnerR', 3, { breakable: true }),
    mainLegL: S('mainLegL', 'wingInnerL', 28, { breakable: true, tags: ['gear'] }),
    mainSliderL: S('mainSliderL', 'mainLegL', 6, { tags: ['gear'] }),
    mainWheelL: S('mainWheelL', 'mainSliderL', 12, { tags: ['gear'] }),
    mainDoorL: S('mainDoorL', 'wingInnerL', 3, { breakable: true }),
    stickF: S('stickFront', 'fuselageCentre', 0.5),
    stickR: S('stickRear', 'fuselageCentre', 0.5),
    pilotBodyF: S('pilotBodyFront', 'fuselageCentre', 80, { tags: ['pilot', 'seat:front'] }),
    pilotHeadF: S('pilotHeadFront', 'pilotBodyFront', 5, { tags: ['pilot', 'seat:front'] }),
    pilotBodyR: S('pilotBodyRear', 'fuselageCentre', 80, { tags: ['pilot', 'seat:rear'] }),
    pilotHeadR: S('pilotHeadRear', 'pilotBodyRear', 5, { tags: ['pilot', 'seat:rear'] }),
  };
  return { pl, P };
}
type Parts = ReturnType<typeof makeParts>['P'];

interface BuildOut {
  b: MeshBuilder;
  glass: MeshBuilder;
  hinges: Record<string, SurfaceHinge>;
  headPivots: { front: V3; rear: V3 };
  walk: WalkSurface[];
  rudderHinge: SurfaceHinge;
  wingPoint: (x: number, chord: number, side: 'upper' | 'lower') => V3;
  fusTop: (z: number) => number;
  fusHalfWidth: (z: number, y: number) => number;
  mainGear: { top: V3; doorHinge: V3 };
  noseDoorY: number;
}

/** Build the meshes at a level of detail (1 = hero, ~0.45 = LOD1). */
function buildMeshes(detail: number, P: Parts): BuildOut {
  const d = (n: number, min = 3) => Math.max(min, Math.round(n * detail));
  const even = (n: number) => 2 * Math.max(4, Math.round((n * detail) / 2));
  const b = new MeshBuilder();
  const glass = new MeshBuilder();
  const paint = (g: number): Partial<Material> => ({ ...MATERIALS.paint(g) });
  const darkMetal: Partial<Material> = { color: [0.12, 0.11, 0.1], roughness: 0.5, metallic: 0.85, emissive: 0, livery: 0 };
  const gearGrey: Partial<Material> = { ...MATERIALS.greyPaint(0.55), livery: -1 };

  // ------------------------------------------------------------ fuselage (front / centre / tail pieces)
  const ring = even(128);
  b.setPart(P.fusFront).setMaterial(paint(1));
  const fusStations = FUS.map(([z, w, top, bot, yw, nT, nB, tub]) => {
    const base = { width: w, heightTop: top - yw, heightBottom: yw - bot, nTop: nT, nBottom: nB, yOffset: yw, n: ring };
    return { z, profile: tub > 0 ? tubProfile({ ...base, tubHalfWidth: 0.375, floorY: 0.26, depth: tub, wall: 0.02 }) : superellipse(base) };
  });
  const fus = loft(b, fusStations, {
    segments: d(6, 2), start: { type: 'flat' }, end: { type: 'round', length: 0.27, segments: d(5, 3) }, name: 'fuselage', smoothAngle: 42,
    capMaterial: { color: [0.06, 0.06, 0.06], roughness: 0.6, metallic: 0.3, livery: 0 },
    cuts: [{ z: CUT_FRONT, part: P.fusCentre, name: 'fuselage.centre' }, { z: CUT_TAIL, part: P.fusTail, name: 'fuselage.tail' }],
  });
  const fusTop = (z: number) => fus.topAt(z, 0.46) ?? 0;
  const fusHalfWidth = (z: number, y: number) => fus.halfWidthAt(z, y) ?? 0.3;
  const fusBottom = (z: number, x = 0) => fus.bottomAt(z, x) ?? -0.7;

  // ventral intake scoop under the nose (front piece)
  b.setPart(P.fusFront).setMaterial(paint(1));
  const scoop = [[-4.3, 0.36, 0.2, -0.47], [-4.0, 0.38, 0.2, -0.53], [-3.6, 0.36, 0.16, -0.56], [-3.2, 0.3, 0.1, -0.57], [-2.9, 0.2, 0.05, -0.58]];
  loft(b, scoop.map(([z, w, h, cy]) => ({ z, profile: superellipse({ width: w, height: h, nTop: 2.2, nBottom: 2.8, yOffset: cy, n: even(40) }) })), {
    segments: d(4, 2), start: { type: 'flat' }, end: { type: 'point', length: 0.25, segments: 3 }, name: 'intake.scoop',
    capMaterial: { color: [0.015, 0.015, 0.015], roughness: 0.9, metallic: 0, livery: 0 },
  });
  b.push().translate(0, -0.47, -4.3).setMaterial({ ...MATERIALS.greyPaint(0.5), livery: 1 });
  intakeLip(b, { width: 0.36, height: 0.2, exponent: 2.4, lip: 0.018, depth: 0.25, segments: even(40) });
  b.pop();

  // PT6 exhaust stacks (one per side, oval)
  b.setPart(P.fusFront).setMaterial(darkMetal);
  for (const sx of [1, -1]) {
    const path: V3[] = [[sx * 0.36, 0.05, -3.42], [sx * 0.47, 0.04, -3.3], [sx * 0.55, 0.03, -3.15], [sx * 0.6, 0.02, -3.03]];
    const sec: V2[] = [];
    for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; sec.push([Math.cos(a) * 0.07, Math.sin(a) * 0.1]); }
    tube(b, path, 1, { section: sec, normal: [0, 1, 0], caps: 'flat', name: 'exhaust' });
  }

  // cockpit furniture visible through the glass (static, centre piece)
  b.setPart(P.fusCentre).setMaterial(MATERIALS.blackMatte());
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, bevel = 0.01) => {
    b.push().translate((x0 + x1) / 2, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[z0, y0], [z1, y0], [z1, y1], [z0, y1]], x1 - x0, { bevel, name: 'cockpit.box' });
    b.pop();
  };
  box(-0.34, 0.34, 0.3, 0.64, -2.02, -1.72, 0.02); // front glareshield / panel
  box(-0.34, 0.34, 0.36, 0.76, -0.5, -0.34, 0.02); // rear panel above the front seat
  // ejection seats (seat pan + back + head box)
  const seat = (hz: number, hy: number) => {
    b.setMaterial({ color: [0.05, 0.05, 0.05], roughness: 0.7, metallic: 0.1, emissive: 0, livery: 0 });
    b.push().basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[hz + 0.1, hy - 0.12], [hz + 0.3, hy - 0.12], [hz + 0.34, hy + 0.64], [hz + 0.3, hy + 0.82], [hz + 0.15, hy + 0.82], [hz + 0.17, hy + 0.05], [hz - 0.32, hy + 0.02], [hz - 0.32, hy - 0.1]], 0.44, { bevel: 0.02, name: 'seat' });
    b.pop();
    b.setMaterial({ color: [0.45, 0.33, 0.05], roughness: 0.6, metallic: 0, emissive: 0, livery: 0 });
    cylinder(b, [0, hy + 0.82, hz + 0.24], [0, hy + 0.85, hz + 0.24], 0.03, { segments: 8, name: 'seat.handle' });
  };
  const hipF: V3 = [0, 0.2, -1.1], hipR: V3 = [0, 0.32, 0.02];
  seat(hipF[2], hipF[1]);
  seat(hipR[2], hipR[1]);

  // control sticks
  for (const [part, hip] of [[P.stickF, hipF], [P.stickR, hipR]] as [number, V3][]) {
    b.setPart(part).setMaterial(MATERIALS.blackMatte());
    const base: V3 = [0, hip[1] + 0.04, hip[2] - 0.42];
    cylinder(b, base, [0, base[1] + 0.3, base[2] + 0.04], 0.014, { segments: 8, name: 'stick' });
    cylinder(b, [0, base[1] + 0.27, base[2] + 0.035], [0, base[1] + 0.38, base[2] + 0.05], 0.022, { segments: 8, name: 'stick.grip' });
    b.setMaterial({ color: [0.03, 0.03, 0.03], roughness: 0.9, metallic: 0, emissive: 0, livery: 0 });
    cylinder(b, [0, base[1] - 0.02, base[2]], [0, base[1] + 0.03, base[2]], 0.05, { r2: 0.02, segments: 10, name: 'stick.boot' });
  }

  // pilots (body baked in the seated pose, head separate for look animation)
  const pilot = (hip: V3, bodyPart: number, headPart: number, helmet: RGB) => {
    b.push().translate(hip[0], hip[1], hip[2]);
    const r = bakeFigure(b, SEATED_POSE, { ...PILOT_FIGURE.trainer, bodyPart, headPart, helmet, segments: even(16) });
    b.pop();
    return r.headPivot;
  };
  const headF = pilot(hipF, P.pilotBodyF, P.pilotHeadF, PILOT_FIGURE.trainer.helmet!);
  const headR = pilot(hipR, P.pilotBodyR, P.pilotHeadR, [0.55, 0.02, 0.03]);

  // ------------------------------------------------------------ canopy (fixed windscreen + side-opening canopy)
  const canSt = (z0: number, z1: number) => CANOPY.filter(([z]) => z >= z0 - 1e-9 && z <= z1 + 1e-9).map(([z, h]) => ({ z, halfWidth: Math.max(0.2, fusHalfWidth(z, SILL) - 0.006), sillY: SILL, height: h, exponent: 2.3 }));
  const frameMat: Partial<Material> = { color: [0.03, 0.03, 0.035], roughness: 0.5, metallic: 0.2, emissive: 0, livery: 0 };
  const glassMat: Partial<Material> = { color: [0.06, 0.07, 0.065], roughness: 0.04, metallic: 0, emissive: 0, livery: 0 };
  glass.setMaterial(glassMat);
  b.setPart(P.fusCentre);
  canopy(b, glass, { stations: canSt(-2.25, -1.75), ring: d(30, 10), segments: d(4, 2), frames: [{ z: -1.755, width: 0.05, thickness: 0.028 }], frameMaterial: frameMat, glassPart: P.fusCentre });
  b.setPart(P.canopy);
  canopy(b, glass, {
    stations: canSt(-1.75, 1.3), ring: d(30, 10), segments: d(4, 2),
    frames: [{ z: -1.72, width: 0.045, thickness: 0.03 }, { z: -0.47, width: 0.035, thickness: 0.022 }],
    rails: { width: 0.045, thickness: 0.035 }, frameMaterial: frameMat, glassPart: P.canopy,
  });
  // inter-cockpit blast screen (glass, centre piece)
  glass.setPart(P.fusCentre);
  {
    const z = -0.5;
    const hw = fusHalfWidth(z, SILL) - 0.03;
    const t0 = glass.triangleCount;
    const pts: V3[] = [];
    for (let i = 0; i <= 12; i++) { const a = (i / 12) * Math.PI; pts.push([Math.cos(a) * hw, SILL + Math.sin(a) * 0.5, z]); }
    const c = glass.vertex(0, SILL, z, 0, 0, -1);
    const ids = pts.map((p) => glass.vertex(p[0], p[1], p[2], 0, 0, -1));
    for (let i = 0; i < 12; i++) glass.tri(c, ids[i + 1], ids[i]);
    glass.markChunk('blastScreen', t0, false);
  }

  // ------------------------------------------------------------ wings
  const W = PC21_GEOMETRY.wing;
  const x0 = 0.25, xTip = 4.48;
  const tanSw = Math.tan(W.sweepLE * DEG), cosD = Math.cos(W.dihedral * DEG);
  const span = (xTip - x0) / cosD;
  const chordAtX = (x: number) => W.rootChord + (W.tipChord - W.rootChord) * (x / 4.555);
  const sOf = (x: number) => (x - x0) / (xTip - x0);
  const hinges: Record<string, SurfaceHinge> = {};
  const vWing = b.vertexCount, tWing = b.triangleCount;
  b.setPart(P.wingInnerR).setMaterial(paint(2));
  const wr = wing(b, {
    name: 'wing', root: [x0, W.rootLE[1] + x0 * Math.tan(W.dihedral * DEG), W.rootLE[2] + x0 * tanSw], rootChord: chordAtX(x0), tipChord: chordAtX(xTip), span,
    sweepLE: W.sweepLE, dihedral: W.dihedral, twist: -2, incidence: 1.5,
    airfoilRoot: '23015', airfoilTip: '23012', tipShape: 'round', tipLength: 0.09, sections: d(16, 4), chordPoints: d(44, 12),
    surfaces: [
      { name: 'flapR', kind: 'flap', spanStart: sOf(0.62), spanEnd: sOf(2.55), chord: 0.27, part: P.flapR },
      { name: 'aileronR', kind: 'aileron', spanStart: sOf(2.66), spanEnd: sOf(4.3), chord: 0.26, part: P.aileronR },
    ],
    breaks: [{ span: sOf(2.6), part: P.wingOuterR, name: 'wingOuterR' }],
  });
  for (const h of wr.surfaces) hinges[h.name] = h;
  const wingPoint = (x: number, chord: number, side: 'upper' | 'lower') => {
    const sx = x < 0 ? -1 : 1;
    const p = wr.point(sOf(Math.abs(x)), chord, side);
    return [sx * p[0], p[1], p[2]] as V3;
  };

  // wing root fillets (upper) – part of the centre fuselage piece
  b.setPart(P.fusCentre).setMaterial(paint(1));
  {
    const path: V3[] = [], rad: number[] = [];
    const n = d(14, 6);
    for (let i = 0; i <= n; i++) {
      const c = 0.02 + 0.96 * (i / n);
      let s = sOf(0.5), p = wr.point(s, c, 'upper');
      for (let it = 0; it < 3; it++) { const hw = fusHalfWidth(p[2], p[1]); s = sOf(hw); p = wr.point(s, c, 'upper'); }
      path.push([fusHalfWidth(p[2], p[1]) - 0.004, p[1] - 0.004, p[2]]);
      rad.push(0.012 + 0.11 * Math.pow(Math.sin(Math.PI * Math.min(1, c * 1.15)), 0.8));
    }
    const tf = b.triangleCount, vf = b.vertexCount;
    fillet(b, { path, dirA: [0, 1, 0], dirB: [cosD, Math.sin(W.dihedral * DEG), 0], radius: rad, segments: d(6, 3) });
    b.mirrorX({ fromVertex: vf, fromTri: tf });
  }

  // main gear (right; mirrored below with the wing)
  const gear = (sx: 1) => {
    const trunZ = 0.42, legTopX = 1.32 * sx, legBotX = 1.18 * sx, axleY = GROUND_Y + PC21_GEOMETRY.wheelRadius.main;
    const trunY = wingPoint(1.32, (trunZ - wr.point(sOf(1.32), 0)[2]) / chordAtX(1.32), 'lower')[1] + 0.05;
    const top: V3 = [legTopX, trunY, trunZ], bot: V3 = [legBotX, axleY + 0.02, trunZ];
    b.setPart(P.mainLegR).setMaterial(gearGrey);
    cylinder(b, [legTopX, trunY, trunZ - 0.14], [legTopX, trunY, trunZ + 0.14], 0.045, { segments: d(12, 6), name: 'gear.trunnion' });
    oleo(b, { top, bottom: bot, rOuter: 0.05, rInner: 0.034, travel: PC21_GEOMETRY.strutTravel.main, upperPart: P.mainLegR, lowerPart: P.mainSliderR, linkDir: [0, 0, -1], segments: d(14, 6) });
    // axle stub + wheel
    b.setPart(P.mainSliderR).setMaterial(MATERIALS.chrome());
    cylinder(b, [legBotX, axleY, trunZ], [1.3 * sx, axleY, trunZ], 0.03, { segments: d(10, 6), name: 'gear.axle' });
    b.setPart(P.mainWheelR);
    b.push().translate(1.3 * sx, axleY, trunZ);
    wheel(b, { radius: PC21_GEOMETRY.wheelRadius.main, width: 0.17, segments: d(40, 14), grooves: 3 });
    b.pop();
    // leg door (outboard side of the leg; faces down when retracted)
    b.setPart(P.mainLegR).setMaterial({ ...paint(6) });
    const yT = trunY - 0.04, yB = axleY + 0.32;
    const xAt = (y: number) => legTopX + (legBotX - legTopX) * ((trunY - y) / (trunY - (axleY + 0.02))) + 0.075;
    plate(b, [[xAt(yT), yT, trunZ - 0.15], [xAt(yT), yT, trunZ + 0.15], [xAt(yB), yB, trunZ + 0.13], [xAt(yB), yB, trunZ - 0.13]], 0.012, 'gear.legDoor');
    // landing light housing on the leg front
    b.setMaterial(MATERIALS.blackMatte());
    const ll = PC21_GEOMETRY.landingLights[1];
    cylinder(b, [ll[0], ll[1], ll[2] + 0.08], [ll[0], ll[1], ll[2]], 0.045, { segments: 12, name: 'landingLight.housing' });
    b.setMaterial(MATERIALS.lens([1, 0.95, 0.85], false));
    cylinder(b, [ll[0], ll[1], ll[2] + 0.002], [ll[0], ll[1], ll[2] - 0.004], 0.04, { segments: 12, name: 'landingLight.lens' });
    // wheel-well door on the wing lower surface, hinged at its inboard edge
    b.setPart(P.mainDoorR).setMaterial(paint(6));
    const dx0 = 0.46, dx1 = 0.93, dz0 = 0.12, dz1 = 0.74;
    const lw = (x: number, z: number) => wingPoint(x, (z - wr.point(sOf(x), 0)[2]) / chordAtX(x), 'lower')[1] - 0.006;
    plate(b, [[dx0, lw(dx0, dz0), dz0], [dx1, lw(dx1, dz0), dz0], [dx1, lw(dx1, dz1), dz1], [dx0, lw(dx0, dz1), dz1]], 0.012, 'gear.wellDoor');
    return { top, bot, trunY, doorHinge: [dx0, lw(dx0, 0.43), 0.43] as V3, axle: [1.3, axleY, trunZ] as V3 };
  };
  const mg = gear(1);

  // nav-light fairing on the tip (right: green lens)
  b.setPart(P.wingOuterR);
  const tipP = wr.point(1.0, 0.05);
  b.setMaterial(MATERIALS.lens(NAV_GREEN));
  sphere(b, [tipP[0] + 0.03, tipP[1], tipP[2] - 0.02], [0.045, 0.03, 0.07], d(12, 8), 'navLens');

  // mirror wing + fillets-free range + gear for the left side
  const LR: Record<number, number> = {
    [P.wingInnerR]: P.wingInnerL, [P.wingOuterR]: P.wingOuterL, [P.flapR]: P.flapL, [P.aileronR]: P.aileronL,
    [P.mainLegR]: P.mainLegL, [P.mainSliderR]: P.mainSliderL, [P.mainWheelR]: P.mainWheelL, [P.mainDoorR]: P.mainDoorL,
  };
  const vEndR = b.vertexCount;
  b.mirrorX({ fromVertex: vWing, fromTri: tWing, partMap: (p) => LR[p] ?? p, suffix: '.L' });
  // left nav lens is red: recolour the mirrored lens vertices (lens emissive marks them)
  for (let i = vEndR; i < b.vertexCount; i++) if (b.mat[i * 4 + 2] > 0.05 && b.col[i * 3 + 1] > 0.5 && b.col[i * 3] < 0.5) { b.col[i * 3] = NAV_RED[0]; b.col[i * 3 + 1] = NAV_RED[1]; b.col[i * 3 + 2] = NAV_RED[2]; }
  hinges.flapL = mirrorHinge(hinges.flapR, P.flapL, 'flapL');
  hinges.aileronL = mirrorHinge(hinges.aileronR, P.aileronL, 'aileronL');

  // pitot under the left wing
  b.setPart(P.wingOuterL).setMaterial(MATERIALS.chrome());
  {
    const base = wingPoint(-3.9, 0.22, 'lower');
    const p0: V3 = [base[0], base[1] + 0.02, base[2]];
    const p1: V3 = [base[0], base[1] - 0.09, base[2] - 0.12];
    const p2: V3 = [base[0], base[1] - 0.1, base[2] - 0.5];
    tube(b, [p0, p1, p2], [0.012, 0.01, 0.007], { segments: 8, caps: 'round', name: 'pitot' });
  }

  // ------------------------------------------------------------ nose gear (rearward retracting) + doors
  {
    const pivot: V3 = [0, -0.36, -2.62];
    const axle: V3 = [0, GROUND_Y + PC21_GEOMETRY.wheelRadius.nose, -2.85];
    const dir = [axle[0] - pivot[0], axle[1] - pivot[1], axle[2] - pivot[2]];
    const L = Math.hypot(dir[0], dir[1], dir[2]);
    const u: V3 = [dir[0] / L, dir[1] / L, dir[2] / L];
    const crown: V3 = [axle[0] - u[0] * 0.27, axle[1] - u[1] * 0.27, axle[2] - u[2] * 0.27];
    b.setPart(P.noseLeg).setMaterial(gearGrey);
    cylinder(b, [-0.07, pivot[1], pivot[2]], [0.07, pivot[1], pivot[2]], 0.04, { segments: d(12, 6), name: 'noseGear.trunnion' });
    oleo(b, { top: pivot, bottom: crown, rOuter: 0.045, rInner: 0.032, travel: PC21_GEOMETRY.strutTravel.nose, upperPart: P.noseLeg, lowerPart: P.noseSlider, linkDir: [0, 0, -1], segments: d(14, 6) });
    // fork
    b.setPart(P.noseSlider).setMaterial(gearGrey);
    for (const sx of [-1, 1]) tube(b, [[sx * 0.025, crown[1], crown[2]], [sx * 0.085, crown[1] - 0.04, crown[2] + 0.01], [sx * 0.085, axle[1], axle[2]]], 1, { section: [[-0.012, -0.03], [0.012, -0.03], [0.012, 0.03], [-0.012, 0.03]], normal: [1, 0, 0], name: 'noseGear.fork' });
    cylinder(b, [-0.1, axle[1], axle[2]], [0.1, axle[1], axle[2]], 0.018, { segments: 8, name: 'noseGear.axle' });
    // taxi light on the fork crown
    b.setMaterial(MATERIALS.lens([1, 0.95, 0.85], false));
    cylinder(b, [0, crown[1] - 0.02, crown[2] - 0.04], [0, crown[1] - 0.02, crown[2] - 0.07], 0.035, { segments: 10, name: 'taxiLight' });
    b.setPart(P.noseWheel);
    b.push().translate(axle[0], axle[1], axle[2]);
    wheel(b, { radius: PC21_GEOMETRY.wheelRadius.nose, width: 0.12, segments: d(32, 12), grooves: 2 });
    b.pop();
    // bay doors (left/right) hinged along their outer edges
    for (const [part, sx] of [[P.noseDoorR, 1], [P.noseDoorL, -1]] as [number, number][]) {
      b.setPart(part).setMaterial(paint(6));
      const xi = 0.0, xo = 0.15 * sx, z0 = -2.8, z1 = -1.3;
      const yb = (x: number, z: number) => fusBottom(z, x) - 0.004;
      const q: [V3, V3, V3, V3] = sx > 0
        ? [[xi + 0.003, yb(0, z0), z0], [xo, yb(xo, z0), z0], [xo, yb(xo, z1), z1], [xi + 0.003, yb(0, z1), z1]]
        : [[xo, yb(xo, z0), z0], [xi - 0.003, yb(0, z0), z0], [xi - 0.003, yb(0, z1), z1], [xo, yb(xo, z1), z1]];
      plate(b, q, 0.01, 'noseGear.door');
    }
  }

  // ------------------------------------------------------------ ventral speed brake
  b.setPart(P.speedBrake).setMaterial(paint(6));
  {
    const z0 = 0.95, z1 = 1.75, hw = 0.24;
    const yb = (x: number, z: number) => fusBottom(z, x) - 0.005;
    plate(b, [[-hw, yb(-hw, z0), z0], [hw, yb(hw, z0), z0], [hw, yb(hw, z1), z1], [-hw, yb(-hw, z1), z1]], 0.014, 'speedBrake');
  }

  // ------------------------------------------------------------ horizontal tail (right, then mirrored)
  const vStab = b.vertexCount, tStab = b.triangleCount;
  b.setPart(P.stabR).setMaterial(paint(3));
  const sr = wing(b, {
    name: 'stab', root: [0.06, 0.24, 4.55], rootChord: 1.05, tipChord: 0.58, span: 1.89, sweepLE: 14, dihedral: 0, airfoilRoot: '0012', airfoilTip: '0010',
    tipShape: 'round', tipLength: 0.06, sections: d(7, 3), chordPoints: d(24, 10),
    surfaces: [
      { name: 'elevatorR', kind: 'elevator', spanStart: 0.06, spanEnd: 0.98, chord: 0.36, part: P.elevR },
      { name: 'trimTabR', kind: 'tab', spanStart: 0.15, spanEnd: 0.45, chord: 0.09, part: P.trimTab },
    ],
  });
  for (const h of sr.surfaces) hinges[h.name] = h;
  const vStabEnd = b.vertexCount;
  b.mirrorX({ fromVertex: vStab, fromTri: tStab, partMap: (p) => (p === P.stabR ? P.stabL : p === P.elevR ? P.elevL : p), suffix: '.L' });
  for (let i = vStab; i < vStabEnd; i++) if (b.part[i] === P.trimTab) b.part[i] = P.elevR; // right tab is fixed to its elevator
  hinges.elevatorL = mirrorHinge(hinges.elevatorR, P.elevL, 'elevatorL');
  hinges.trimTabL = mirrorHinge(hinges.trimTabR, P.trimTab, 'trimTabL');

  // ------------------------------------------------------------ fin + rudder, dorsal fillet, ventral strakes
  b.setPart(P.fin).setMaterial(paint(4));
  const fr = wing(b, {
    name: 'fin', root: [0, 0.4, 3.95], rootChord: 1.55, tipChord: 0.72, span: 1.74, sweepLE: 36, dihedral: 90, airfoilRoot: '0011', airfoilTip: '0009',
    tipShape: 'round', tipLength: 0.05, sections: d(8, 3), chordPoints: d(26, 10),
    surfaces: [{ name: 'rudder', kind: 'rudder', spanStart: 0.07, spanEnd: 0.97, chord: 0.36, part: P.rudder }],
  });
  hinges.rudder = fr.surfaces[0];
  b.setPart(P.fusTail).setMaterial(paint(4));
  b.push().basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
  extrudeOutline(b, [[2.25, 0.62], [3.3, 0.78], [4.38, 0.99], [4.62, 0.86], [4.6, 0.5], [2.25, 0.55]], 0.07, { bevel: 0.025, name: 'dorsalFin' });
  b.pop();
  b.setMaterial(paint(1));
  for (const sx of [1, -1]) {
    b.push().translate(sx * 0.07, fusBottom(5.2) + 0.06, 0).rotateZ(sx * 32 * DEG).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[4.55, 0.02], [5.75, 0.02], [5.75, -0.15], [5.3, -0.17]], 0.025, { bevel: 0.008, name: 'ventralStrake' });
    b.pop();
  }

  // ------------------------------------------------------------ antennas, beacons
  b.setPart(P.fusCentre).setMaterial(MATERIALS.greyPaint(0.3));
  const blade = (z: number, y: number, h: number, down: boolean) => {
    b.push().translate(0, y, z).basis([0, 0, 0], [0, 0, 1], [0, down ? -1 : 1, 0], [down ? 1 : -1, 0, 0]);
    extrudeOutline(b, [[-0.12, -0.03], [0.1, -0.03], [0.06, h], [-0.02, h]], 0.016, { bevel: 0.005, name: 'antenna' });
    b.pop();
  };
  blade(1.9, fusTop(1.9) - 0.01, 0.2, false);
  blade(-0.2, fusBottom(-0.2) + 0.01, 0.16, true);
  b.setPart(P.fusTail);
  blade(3.2, fusTop(3.2) - 0.01, 0.14, false);
  b.setPart(P.fusCentre).setMaterial(MATERIALS.lens(BEACON_RED, false));
  sphere(b, [0, fusTop(1.55) + 0.005, 1.55], [0.045, 0.035, 0.06], d(12, 8), 'beacon.top');
  sphere(b, [0, fusBottom(0.3) - 0.005, 0.3], [0.045, 0.035, 0.06], d(12, 8), 'beacon.bottom');
  b.setPart(P.fusTail).setMaterial(MATERIALS.lens(NAV_WHITE));
  sphere(b, [0, 0.31, 6.12], [0.03, 0.03, 0.05], d(10, 6), 'tailLight');

  // ------------------------------------------------------------ propeller: spinner + 5 scimitar blades
  const pc = PC21_GEOMETRY.propCenter;
  b.setPart(P.hub).setMaterial(paint(5));
  b.push().translate(0, 0, -4.52);
  spinner(b, 0.29, 0.54, even(36));
  b.pop();
  b.setMaterial({ color: [0.02, 0.02, 0.022], roughness: 0.55, metallic: 0, emissive: 0, livery: 0 });
  const vProp = b.vertexCount;
  b.push().translate(pc[0], pc[1], pc[2]);
  propeller(b, {
    blades: 5, radius: PC21_GEOMETRY.propRadius, rootRadius: 0.16, rotation: 1, bladeParts: P.blades,
    chord: (t) => 0.11 + 0.1 * Math.sin(Math.PI * (0.15 + 0.75 * t)),
    pitch: (t) => 54 - 34 * t, sweep: (t) => 0.2 * Math.pow(t, 2.4), thickness: (t) => 0.24 - 0.18 * t,
    airfoil: '4412', sections: d(16, 6), chordPoints: d(14, 7),
  });
  b.pop();
  for (let i = vProp; i < b.vertexCount; i++) {
    const r = Math.hypot(b.pos[i * 3] - pc[0], b.pos[i * 3 + 1] - pc[1]);
    if (r > PC21_GEOMETRY.propRadius * 0.92) { b.col[i * 3] = 0.85; b.col[i * 3 + 1] = 0.6; b.col[i * 3 + 2] = 0.02; }
  }

  // ------------------------------------------------------------ walk surfaces (wing roots)
  const walk: WalkSurface[] = [];
  for (const sx of [1, -1]) {
    const xa = 0.6, xb = 1.55;
    const za = (x: number) => wr.point(sOf(x), 0.12)[2], zb = (x: number) => wr.point(sOf(x), 0.68)[2];
    const pt = (x: number, z: number): V3 => { const c = (z - wr.point(sOf(x), 0)[2]) / chordAtX(x); const p = wr.point(sOf(x), c, 'upper'); return [sx * p[0], p[1], p[2]]; };
    let q: [V3, V3, V3, V3] = [pt(xa, za(xa)), pt(xa, zb(xa)), pt(xb, zb(xb)), pt(xb, za(xb))];
    if (sx < 0) q = [q[3], q[2], q[1], q[0]];
    walk.push({ name: sx > 0 ? 'wingRootR' : 'wingRootL', part: sx > 0 ? P.wingInnerR : P.wingInnerL, corners: q, normal: [0, 1, 0], grip: 0.8 });
  }

  return {
    b, glass, hinges, headPivots: { front: headF, rear: headR }, walk, rudderHinge: hinges.rudder, wingPoint, fusTop, fusHalfWidth,
    mainGear: { top: mg.top, doorHinge: mg.doorHinge }, noseDoorY: fusBottom(-2.05, 0.15) - 0.004,
  };
}

// ---------------------------------------------------------------- animation wiring
function wireAnimation(parts: PartDef[], P: Parts, o: BuildOut) {
  const set = (i: number, h: SurfaceHinge | { pivot: V3; axis: V3 }, animate: PartDef['animate']) => { parts[i].pivot = h.pivot; parts[i].axis = h.axis; parts[i].animate = animate; };
  const H = o.hinges;
  set(P.aileronR, H.aileronR, hingeAnim((c) => c.state.aileronRight));
  set(P.aileronL, H.aileronL, hingeAnim((c) => c.state.aileronLeft));
  const flapAngle = (c: AnimContext) => c.state.flaps * 32 * DEG;
  const flapTravel = (c: AnimContext) => c.state.flaps * 0.07;
  set(P.flapR, H.flapR, hingeSlideAnim(flapAngle, H.flapR.aft, flapTravel));
  set(P.flapL, H.flapL, hingeSlideAnim(flapAngle, H.flapL.aft, flapTravel));
  set(P.elevR, H.elevatorR, hingeAnim((c) => -c.state.elevator));
  set(P.elevL, H.elevatorL, hingeAnim((c) => -c.state.elevator));
  set(P.trimTab, H.trimTabL, hingeAnim((c) => (c.state.controls?.trim ?? 0) * 0.35 + c.state.elevator * 0.25));
  set(P.rudder, H.rudder, hingeAnim((c) => c.state.rudder));

  // canopy: hinged along the right sill, opens to the right
  const hz = -0.2, hx = o.fusHalfWidth(hz, SILL);
  set(P.canopy, { pivot: [hx, SILL, hz], axis: [0, 0, -1] }, hingeAnim((c) => c.canopyOpen * 100 * DEG));

  // propeller
  const pc = PC21_GEOMETRY.propCenter;
  set(P.hub, { pivot: [pc[0], pc[1], pc[2]], axis: [0, 0, -1] }, hingeAnim((c) => c.propAngle[0] ?? 0));
  for (const bl of P.blades) { parts[bl].pivot = [...pc] as V3; parts[bl].visibility = (c) => 1 - seq(c.propBlur[0] ?? 0, 0.35, 0.85); }

  // speed brake: rear edge down
  set(P.speedBrake, { pivot: [0, -0.73, 0.95], axis: [1, 0, 0] }, hingeAnim((c) => c.state.speedBrake * 55 * DEG));

  // gear: doors open 0–15 %, legs swing 15–85 %, doors close 85–100 % (symmetric for retraction)
  const retract = (c: AnimContext) => 1 - seq(c.state.gear, 0.15, 0.85);
  const doorOpen = (c: AnimContext) => seq(c.state.gear, 0.0, 0.15) * (1 - seq(c.state.gear, 0.85, 1.0));
  return { retract, doorOpen };
}

const DEFAULT_LIVERY = (): Livery => {
  const paint: PaintRegion[] = [
    { group: 1, color: RED, shape: { type: 'above', curve: [0.0, 0.022, 0.0, 0.0] } },
    { group: 1, color: [0.012, 0.012, 0.013], roughness: 0.85, shape: { type: 'box', min: [-0.33, 0.3, -4.36], max: [0.33, 1.2, -2.2] } },
    { group: 1, color: [0.04, 0.04, 0.042], roughness: 0.8, shape: { type: 'box', min: [-0.43, 0.2, -2.15], max: [0.43, 0.9, 0.98] } },
    { group: 4, color: RED, shape: { type: 'box', min: [-5, -5, -10], max: [5, 5, 10] } },
    { group: 2, color: RED, shape: { type: 'box', min: [3.75, -5, -10], max: [10, 5, 10] }, mirrorX: true },
    { group: 3, color: RED, shape: { type: 'box', min: [1.5, -5, -10], max: [10, 5, 10] }, mirrorX: true },
    { group: 5, color: RED, shape: { type: 'box', min: [-5, -5, -10], max: [5, 5, 10] } },
    // white flash along the red/white boundary on the rear fuselage
    { group: 1, color: WHITE, shape: { type: 'slab', normal: [0, 1, -0.022], d0: 0.065, d1: 0.11 }, mirrorX: true },
    // anti-slip walkways on the inner wing (upper skin only: y above the wing mid-plane), thin white border
    { group: 2, color: [0.62, 0.62, 0.6], roughness: 0.6, shape: { type: 'box', min: [0.5, -0.455, -0.05], max: [1.12, 0.2, 0.78] }, mirrorX: true },
    { group: 2, color: [0.03, 0.03, 0.032], roughness: 0.97, shape: { type: 'box', min: [0.53, -0.455, -0.02], max: [1.09, 0.2, 0.75] }, mirrorX: true },
  ];
  return {
    name: 'Swiss Air Force A-107', paint, decals: [], stains: [], weathering: 0.25,
    panelLines: { spacingU: 0.55, spacingV: 0.85, width: 0.0035, strength: 0.35, rivetSpacing: 0.045 },
    atlas: [
      { key: 'swiss', kind: 'swissRoundel', width: 128, height: 128 },
      { key: 'serial', kind: 'text', width: 320, height: 96, text: 'A-107', color: '#ffffff', font: 'bold 80px sans-serif' },
      { key: 'title', kind: 'text', width: 512, height: 48, text: 'SCHWEIZER LUFTWAFFE', color: '#111111', font: 'bold 36px sans-serif' },
      // maintenance / safety stencils
      {
        key: 'rescue', kind: 'custom', width: 256, height: 96,
        draw: (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.strokeStyle = '#f2f0e8'; ctx.fillStyle = '#f2f0e8'; ctx.lineWidth = 4;
          ctx.font = 'bold 30px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('RESCUE', w * 0.42, h * 0.3);
          ctx.beginPath(); ctx.moveTo(w * 0.12, h * 0.68); ctx.lineTo(w * 0.78, h * 0.68); ctx.stroke();
          ctx.beginPath(); ctx.moveTo(w * 0.9, h * 0.68); ctx.lineTo(w * 0.76, h * 0.55); ctx.lineTo(w * 0.76, h * 0.81); ctx.closePath(); ctx.fill();
          ctx.font = 'bold 13px sans-serif';
          ctx.fillText('CANOPY OPEN', w * 0.42, h * 0.9);
        },
      },
      {
        key: 'danger', kind: 'custom', width: 256, height: 96,
        draw: (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.strokeStyle = '#8c1410'; ctx.lineWidth = 5; ctx.strokeRect(4, 4, w - 8, h - 8);
          ctx.fillStyle = '#8c1410'; ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('DANGER', w / 2, h * 0.36);
          ctx.font = 'bold 15px sans-serif'; ctx.fillText('PROPELLER  -  KEEP CLEAR', w / 2, h * 0.72);
        },
      },
      { key: 'nostep', kind: 'text', width: 192, height: 48, text: 'NO STEP', color: '#1d1f22', font: 'bold 34px sans-serif' },
      {
        key: 'fuel', kind: 'custom', width: 160, height: 64,
        draw: (ctx, w, h) => {
          ctx.clearRect(0, 0, w, h);
          ctx.strokeStyle = '#1d1f22'; ctx.lineWidth = 3; ctx.strokeRect(3, 3, w - 6, h - 6);
          ctx.fillStyle = '#1d1f22'; ctx.font = 'bold 22px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('FUEL  JET A-1', w / 2, h * 0.38); ctx.font = 'bold 12px sans-serif'; ctx.fillText('JP-8  GRAVITY', w / 2, h * 0.75);
        },
      },
    ],
  };
};

/** Raw builders (for validation tools/tests): LOD at `detail`. */
export function pc21Builders(detail = 1) {
  const { P } = makeParts();
  return buildMeshes(detail, P);
}

/** Build the PC-21 model (LOD0 + LOD1). ~0.3–0.6 s on a desktop CPU. */
export function buildPC21(): AircraftModel {
  const { pl, P } = makeParts();
  const parts = pl.parts;
  const lod0 = buildMeshes(1, P);
  const lod1 = buildMeshes(0.45, P);
  const { retract, doorOpen } = wireAnimation(parts, P, lod0);
  const G = PC21_GEOMETRY;

  // ---- gear animation
  const mainLeg = (i: number, sx: number) => {
    const t = lod0.mainGear.top;
    parts[i].pivot = [t[0] * sx, t[1], t[2]]; parts[i].axis = [0, 0, sx];
    parts[i].animate = hingeAnim((c) => -retract(c) * 86 * DEG);
  };
  mainLeg(P.mainLegR, 1);
  mainLeg(P.mainLegL, -1);
  for (const [slider, wheelP, sx, gi] of [[P.mainSliderR, P.mainWheelR, 1, 2], [P.mainSliderL, P.mainWheelL, -1, 1]] as [number, number, number, number][]) {
    const legTop = parts[sx > 0 ? P.mainLegR : P.mainLegL].pivot;
    const axle: V3 = [1.3 * sx, GROUND_Y + G.wheelRadius.main, 0.42];
    const bot: V3 = [1.18 * sx, axle[1] + 0.02, 0.42];
    const up = norm([legTop[0] - bot[0], legTop[1] - bot[1], legTop[2] - bot[2]]);
    parts[slider].pivot = bot; parts[slider].axis = up;
    parts[slider].animate = slideAnim((c) => (c.state.gearCompression?.[gi] ?? 0) * G.strutTravel.main);
    parts[wheelP].pivot = axle; parts[wheelP].axis = [1, 0, 0];
    parts[wheelP].animate = hingeAnim((c) => -(c.state.wheelRotation?.[gi] ?? 0));
  }
  for (const [door, sx] of [[P.mainDoorR, 1], [P.mainDoorL, -1]] as [number, number][]) {
    const hp = lod0.mainGear.doorHinge;
    const m = sx > 0 ? { pivot: hp, axis: [0, 0, 1] as V3 } : mirrorPivot([-hp[0], hp[1], hp[2]], [0, 0, 1]);
    parts[door].pivot = m.pivot; parts[door].axis = m.axis;
    parts[door].animate = hingeAnim((c) => -doorOpen(c) * 95 * DEG);
  }
  // nose gear
  const nPivot: V3 = [0, -0.36, -2.62];
  const nAxle: V3 = [0, GROUND_Y + G.wheelRadius.nose, -2.85];
  const nUp = norm([nPivot[0] - nAxle[0], nPivot[1] - nAxle[1], nPivot[2] - nAxle[2]]);
  parts[P.noseLeg].pivot = nPivot; parts[P.noseLeg].axis = [1, 0, 0];
  parts[P.noseLeg].animate = hingeAnim((c) => -retract(c) * 100 * DEG);
  parts[P.noseSteer].pivot = nAxle; parts[P.noseSteer].axis = nUp;
  parts[P.noseSteer].animate = hingeAnim((c) => -(c.state.steering ?? 0) * (1 - retract(c)));
  parts[P.noseSlider].pivot = nAxle; parts[P.noseSlider].axis = nUp;
  parts[P.noseSlider].animate = slideAnim((c) => (c.state.gearCompression?.[0] ?? 0) * G.strutTravel.nose);
  parts[P.noseWheel].pivot = nAxle; parts[P.noseWheel].axis = [1, 0, 0];
  parts[P.noseWheel].animate = hingeAnim((c) => -(c.state.wheelRotation?.[0] ?? 0));
  for (const [door, sx] of [[P.noseDoorR, 1], [P.noseDoorL, -1]] as [number, number][]) {
    const zc = -2.05;
    const y = lod0.noseDoorY;
    parts[door].pivot = [0.15 * sx, y, zc];
    parts[door].axis = sx > 0 ? [0, 0, 1] : [0, 0, -1];
    parts[door].animate = hingeAnim((c) => doorOpen(c) * 85 * DEG);
  }

  // ---- sticks and pilot heads
  for (const [stick, hipZ, hipY] of [[P.stickF, -1.1, 0.2], [P.stickR, 0.02, 0.32]] as [number, number, number][]) {
    const base: V3 = [0, hipY + 0.04, hipZ - 0.42];
    parts[stick].pivot = base; parts[stick].axis = [1, 0, 0];
    const tmp = new Float64Array(16);
    parts[stick].animate = (c, out, p) => {
      mHinge(out, p.pivot, [1, 0, 0], (c.state.controls?.pitch ?? 0) * 0.28);
      mMul(out, out, mHinge(tmp, p.pivot, [0, 0, 1], -(c.state.controls?.roll ?? 0) * 0.28));
    };
  }
  const headAnim = (key: string) => {
    const tmp = new Float64Array(16);
    return (c: AnimContext, out: M4, p: PartDef) => {
      const s = c.state;
      const k = Math.min(1, c.dt * 2.5);
      const yawT = -(s.controls?.roll ?? 0) * 0.45 - (s.controls?.yaw ?? 0) * 0.2 + 0.18 * Math.sin(c.time * 0.21 + key.length) * Math.sin(c.time * 0.07);
      const pitT = -(s.controls?.pitch ?? 0) * 0.12 + (s.onGround ? -0.05 : 0.04) + 0.05 * Math.sin(c.time * 0.13 + key.length);
      const yaw = (c.smooth[key + 'y'] = (c.smooth[key + 'y'] ?? 0) + (yawT - (c.smooth[key + 'y'] ?? 0)) * k);
      const pit = (c.smooth[key + 'p'] = (c.smooth[key + 'p'] ?? 0) + (pitT - (c.smooth[key + 'p'] ?? 0)) * k);
      mHinge(out, p.pivot, [0, 1, 0], yaw);
      mMul(out, out, mHinge(tmp, p.pivot, [1, 0, 0], pit));
    };
  };
  parts[P.pilotHeadF].pivot = lod0.headPivots.front; parts[P.pilotHeadF].animate = headAnim('hf');
  parts[P.pilotHeadR].pivot = lod0.headPivots.rear; parts[P.pilotHeadR].animate = headAnim('hr');

  finalizeParts(parts, lod0.b);

  // ---- lights
  const tipR = G.navLights.right, tipL = G.navLights.left;
  const lights: LightDef[] = [
    { name: 'navLeft', type: 'nav', position: tipL, part: P.wingOuterL, color: NAV_RED, intensity: 160, size: 0.07, direction: norm([-Math.sin(55 * DEG), 0, -Math.cos(55 * DEG)]), sectorDeg: 58, pattern: 'steady' },
    { name: 'navRight', type: 'nav', position: tipR, part: P.wingOuterR, color: NAV_GREEN, intensity: 160, size: 0.07, direction: norm([Math.sin(55 * DEG), 0, -Math.cos(55 * DEG)]), sectorDeg: 58, pattern: 'steady' },
    { name: 'navTail', type: 'nav', position: G.navLights.tail, part: P.fusTail, color: NAV_WHITE, intensity: 120, size: 0.06, direction: [0, 0, 1], sectorDeg: 72, pattern: 'steady' },
    { name: 'strobeLeft', type: 'strobe', position: [tipL[0] - 0.01, tipL[1], tipL[2] + 0.12], part: P.wingOuterL, color: STROBE_WHITE, intensity: 1800, size: 0.1, pattern: 'double', period: 1.2, phase: 0 },
    { name: 'strobeRight', type: 'strobe', position: [tipR[0] + 0.01, tipR[1], tipR[2] + 0.12], part: P.wingOuterR, color: STROBE_WHITE, intensity: 1800, size: 0.1, pattern: 'double', period: 1.2, phase: 0 },
    { name: 'beaconTop', type: 'beacon', position: [0, lod0.fusTop(1.55) + 0.04, 1.55], part: P.fusCentre, color: BEACON_RED, intensity: 500, size: 0.08, pattern: 'beacon', period: 1.0, phase: 0 },
    { name: 'beaconBottom', type: 'beacon', position: [0, -0.79, 0.3], part: P.fusCentre, color: BEACON_RED, intensity: 500, size: 0.08, pattern: 'beacon', period: 1.0, phase: 0.5 },
    { name: 'landingLeft', type: 'landing', position: [G.landingLights[0][0], G.landingLights[0][1], G.landingLights[0][2] - 0.01], part: P.mainLegL, color: [1, 0.93, 0.82], intensity: 1500, size: 0.06, direction: norm([0, -Math.tan(7 * DEG), -1]), sectorDeg: 75, coneDeg: 9, coneLength: 45, pattern: 'steady' },
    { name: 'landingRight', type: 'landing', position: [G.landingLights[1][0], G.landingLights[1][1], G.landingLights[1][2] - 0.01], part: P.mainLegR, color: [1, 0.93, 0.82], intensity: 1500, size: 0.06, direction: norm([0, -Math.tan(7 * DEG), -1]), sectorDeg: 75, coneDeg: 9, coneLength: 45, pattern: 'steady' },
    { name: 'taxi', type: 'taxi', position: [0, -1.18, -2.88], part: P.noseSlider, color: [1, 0.93, 0.82], intensity: 900, size: 0.05, direction: norm([0, -0.1, -1]), sectorDeg: 75, coneDeg: 15, coneLength: 25, pattern: 'steady' },
  ];

  // ---- livery decals / stains
  const livery = DEFAULT_LIVERY();
  const up: V3 = [0, 1, 0];
  const wu = lod0.wingPoint(3.15, 0.42, 'upper'), wl = lod0.wingPoint(3.15, 0.42, 'lower');
  const fusRoundelZ = 2.15, fusRoundelY = -0.13;
  const fx = lod0.fusHalfWidth(fusRoundelZ, fusRoundelY);
  const finS = 0.36;
  const finC: V3 = [0.06, 0.4 + 1.74 * finS, 3.95 + 1.74 * finS * Math.tan(36 * DEG) + 0.42 * (1.55 + (0.72 - 1.55) * finS)];
  const decals: DecalDef[] = [
    { source: 'swiss', center: wu, right: [1, 0, 0], up: [0, 0, -1], width: 0.72, height: 0.72, depth: 0.12, group: 2 },
    { source: 'swiss', center: wl, right: [-1, 0, 0], up: [0, 0, -1], width: 0.72, height: 0.72, depth: 0.12, group: 2 },
    { source: 'swiss', center: [fx, fusRoundelY, fusRoundelZ], right: [0, 0, -1], up, width: 0.42, height: 0.42, depth: 0.15, group: 1 },
    { source: 'serial', center: finC, right: [0, 0, -1], up, width: 0.6, height: 0.18, depth: 0.08, group: 4 },
    { source: 'title', center: [lod0.fusHalfWidth(-1.3, -0.32), -0.32, -1.3], right: [0, 0, -1], up, width: 1.2, height: 0.11, depth: 0.12, group: 1 },
    // stencils: canopy rescue arrow under the front sill, propeller danger box on the cowling, no-step on the flap,
    // gravity fuel filler on the outer wing
    { source: 'rescue', center: [lod0.fusHalfWidth(-1.95, 0.36), 0.36, -1.95], right: [0, 0, -1], up, width: 0.34, height: 0.13, depth: 0.1, group: 1 },
    { source: 'danger', center: [lod0.fusHalfWidth(-3.72, -0.3), -0.3, -3.72], right: [0, 0, -1], up, width: 0.3, height: 0.11, depth: 0.12, group: 1 },
    { source: 'nostep', center: lod0.wingPoint(2.0, 0.86, 'upper'), right: [1, 0, 0], up: [0, 0, -1], width: 0.3, height: 0.075, depth: 0.06, group: 2 },
    { source: 'fuel', center: lod0.wingPoint(2.35, 0.3, 'upper'), right: [1, 0, 0], up: [0, 0, -1], width: 0.2, height: 0.08, depth: 0.06, group: 2 },
  ];
  livery.decals = [...decals, ...decals.map(mirrorDecal)];
  livery.stains = [
    { start: G.exhausts[1], dir: [0.12, -0.04, 1], length: 2.6, radius: 0.17, strength: 0.65, mirrorX: true },
    // engine oil / breather streak along the belly, hydraulic weep behind the main gear bays and the nose gear bay
    { start: [0.05, -0.6, -2.4], dir: [0, -0.02, 1], length: 3.0, radius: 0.08, strength: 0.32, color: OIL, roughness: 0.22 },
    { start: [0.85, -0.66, 0.75], dir: [0.04, 0, 1], length: 0.9, radius: 0.06, strength: 0.25, color: OIL, roughness: 0.25, mirrorX: true },
    { start: [0, -0.66, -2.45], dir: [0, 0, 1], length: 0.8, radius: 0.07, strength: 0.25, color: OIL, roughness: 0.25 },
    // fine prop-wash oil mist on the cowling behind the spinner, fuel-cap spill, boot scuffs on the walkways
    { start: [0.0, 0.1, -4.3], dir: [0, 0.05, 1], length: 1.1, radius: 0.32, strength: 0.12, color: OIL, roughness: 0.35 },
    { start: [...lod0.wingPoint(2.35, 0.3, 'upper')] as V3, dir: [0.05, 0, 1], length: 0.35, radius: 0.05, strength: 0.22, color: OIL, roughness: 0.2, mirrorX: true },
    { start: [0.8, -0.3, 0.05], dir: [0, -0.15, 1], length: 0.65, radius: 0.18, strength: 0.2, roughness: 0.95, mirrorX: true },
  ];
  livery.clearcoat = 0.55;
  livery.panelLines.variation = 0.4;
  const WR = G.wing.rootLE;
  livery.occluders = [
    // wing-root junction (upper and lower fillet), main-gear bays (inward-retracting, above the wing skin)
    { center: [0.53, WR[1] + 0.12, WR[2] + 1.1], radii: [0.18, 0.15, 1.25], strength: 0.35, mirrorX: true },
    { center: [0.55, WR[1] - 0.18, WR[2] + 1.0], radii: [0.16, 0.12, 1.1], strength: 0.3, mirrorX: true },
    { center: [0.85, -0.56, G.wheels[2][2]], radii: [0.42, 0.1, 0.3], strength: 0.55, mirrorX: true },
    // nose-gear bay, cockpit sill / canopy rail, tailplane root
    { center: [0, -0.56, G.wheels[0][2]], radii: [0.17, 0.1, 0.42], strength: 0.55 },
    { center: [0.46, SILL + 0.02, -0.6], radii: [0.08, 0.06, 1.7], strength: 0.25, mirrorX: true },
    { center: [0.28, 0.12, 5.0], radii: [0.2, 0.12, 0.7], strength: 0.3, mirrorX: true },
  ];

  // ---- build mesh data
  const L0 = { mesh: lod0.b.build(), glass: lod0.glass.build(), minPixels: 70 };
  const L1 = { mesh: lod1.b.build(), glass: lod1.glass.build(), minPixels: 0 };
  const bounds = L0.mesh.bounds;
  const radius = Math.max(...[0, 1, 2].map((k) => Math.max(Math.abs(bounds.min[k]), Math.abs(bounds.max[k])))) * 1.05;

  const pilotParts = (tag: string) => parts.map((p, i) => (p.tags?.includes(tag) ? i : -1)).filter((i) => i >= 0);
  return {
    id: 'pc21',
    name: 'Pilatus PC-21',
    parts,
    lods: [L0, L1],
    lightsOnlyPixels: 4,
    lights,
    anchors: {
      exhausts: G.exhausts.map((p, i) => ({ name: i ? 'exhaustR' : 'exhaustL', position: p, direction: norm([p[0] > 0 ? 0.35 : -0.35, -0.03, 1]), radius: 0.09, kind: 'turboprop' as const, part: P.fusFront })),
      props: [{ hubPart: P.hub, bladeParts: P.blades, center: G.propCenter, axis: [0, 0, -1], radius: G.propRadius, hubRadius: 0.22, blades: 5, rotation: 1, chord: 0.19, color: [0.02, 0.02, 0.022], tipColor: [0.85, 0.6, 0.02] }],
      wheels: [
        { name: 'nose', contact: G.wheels[0], radius: G.wheelRadius.nose, part: P.noseWheel },
        { name: 'left', contact: G.wheels[1], radius: G.wheelRadius.main, part: P.mainWheelL },
        { name: 'right', contact: G.wheels[2], radius: G.wheelRadius.main, part: P.mainWheelR },
      ],
      wingtips: [{ position: G.wingtips[0], part: P.wingOuterL }, { position: G.wingtips[1], part: P.wingOuterR }],
      flapEdges: [{ position: [-2.55, -0.36, 0.95], part: P.flapL }, { position: [2.55, -0.36, 0.95], part: P.flapR }],
      contrails: G.exhausts.map((p) => ({ position: p, part: P.fusFront })),
    },
    livery,
    walk: {
      surfaces: lod0.walk,
      exits: [
        { name: 'cockpitLeftFront', position: [-0.95, -0.25, -0.95], outward: [-1, 0, 0], part: P.canopy, channel: 'canopy', seats: ['front'] },
        { name: 'cockpitLeftRear', position: [-0.95, -0.2, 0.05], outward: [-1, 0, 0], part: P.canopy, channel: 'canopy', seats: ['rear'] },
      ],
      seats: [
        { name: 'front', eye: eyeOf(lod0.headPivots.front), seat: [0, 0.2, -1.1], exit: 'cockpitLeftFront', pilotParts: pilotParts('seat:front') },
        { name: 'rear', eye: eyeOf(lod0.headPivots.rear), seat: [0, 0.32, 0.02], exit: 'cockpitLeftRear', pilotParts: pilotParts('seat:rear') },
      ],
    },
    interiorVolume: { center: [0, 0.8, -0.55], radii: [0.44, 0.5, 1.75] },
    bounds,
    radius,
  };
}

/** Eye point from the baked head pivot (visor centre). */
function eyeOf(head: V3): V3 { return [head[0], head[1] + 0.12, head[2] - 0.1]; }

function norm(v: V3): V3 { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }

/** Convenience for tests: a neutral AircraftState-like object. */
export function pc21RestState(): AircraftState {
  return {
    id: 'pc21', position: new Float64Array(3), orientation: new Float64Array([0, 0, 0, 1]), velocity: new Float64Array(3), angularVelocity: new Float64Array(3), gForce: new Float64Array([0, 1, 0]),
    ias: 0, tas: 0, mach: 0, groundSpeed: 0, altitude: 0, agl: 0, verticalSpeed: 0, heading: 0, pitch: 0, roll: 0, aoa: 0, sideslip: 0,
    windAtAircraft: new Float64Array(3), airDensity: 1.225, throttle: 0, afterburner: 0, engineN: 0, propRpm: 0, thrust: 0, fuel: 400, fuelFlow: 0, fuelCapacity: 500, engineRunning: false,
    aileronLeft: 0, aileronRight: 0, elevator: 0, rudder: 0, flaps: 0, gear: 1, speedBrake: 0, gearCompression: [0, 0, 0], wheelRotation: [0, 0, 0], steering: 0,
    onGround: true, onWater: false, floatImmersion: 0, stalled: false, buffet: 0, overspeed: false, crashed: false, crash: null, occupied: true,
    controls: { pitch: 0, roll: 0, yaw: 0, throttle: 0, trim: 0, flaps: 0, gearDown: true, brake: 0, parkingBrake: false, speedBrake: 0, engineOn: false, navLights: true, landingLights: false, strobes: true, autopilot: false },
  };
}
