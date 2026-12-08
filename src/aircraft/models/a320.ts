// Airbus A320-200 (fictional Swiss carrier "ALPENFLUG", HB-JFS) – fully procedural exterior with a walkable cabin.
//
// Body frame: +X right, +Y up, −Z nose; origin = CG (25 % MAC) on the fuselage centre line.
// Public data: length 37.57 m, span 34.10 m, height 11.76 m, fuselage 3.95 × 4.14 m, wing 122.6 m² / 25° QC sweep,
// track 7.59 m, wheelbase 12.64 m, CFM56-5B engines at ±5.75 m.
//
// Fuselage, cabin and interior live in a320Cabin.ts. Extra instance channels (besides `doorOpen` → door 1L) are
// read from `AircraftInstance.ctx.smooth` (0..1): a320Door1R, a320Door4L, a320Door4R, a320ExitL, a320ExitR,
// a320CockpitDoor (default 1 = open), a320CabinMood (0 = bright day light, 1 = warm/dim night), a320HidePax (1 = hide).
import type { AircraftState } from '../../sim/types';
import {
  BEACON_RED, cylinder, extrudeOutline, finalizeParts, hingeAnim, hingeSlideAnim, lathe, loft, MATERIALS, MeshBuilder, mHinge, mirrorDecal,
  mirrorHinge, mirrorPivot, mMul, mTranslation, naca6like, NAV_GREEN, NAV_RED, NAV_WHITE, OIL, oleo, PartList, plate, seq, slideAnim, SOOT,
  sphere, STROBE_WHITE, superellipse, tube, wheel, wing,
  type AircraftModel, type AnimContext, type DecalDef, type LightDef, type Livery, type M4, type Material, type Occluder, type PaintRegion,
  type PartDef, type RGB, type Stain, type SurfaceHinge, type V2, type V3, type WalkSurface,
} from '../lib';
import { EMISSIVE_CABIN, emissiveForNits, PHOTOMETRY } from '../render/emission';
import { registerAircraftModel } from '../render/system';
import {
  buildInterior, buildShell, cabinWindowOutline, CUTS, EXIT, FD_WINDOWS, FLIGHT_DECK, FLOOR, GROUND_MAIN, GROUND_NOSE, halfWidthAt, psiAtY, quadTo, section, SKIN_T,
  skinPatch, STAIRS, surf, outwardAt, triTo, WIN, WIN_CORNER, WINDOWS, Z_DOOR1, Z_DOOR4, Z_EXITS, Z_FD_WALL, Z_LINING0, Z_LINING1, Z_NOSE, Z_TAIL, ROWS,
} from './a320Cabin';

const DEG = Math.PI / 180;

// ---------------------------------------------------------------- planform (numeric station table)
/** Wing: straight LE (27.5° sweep), unswept inboard TE, kink at the engine (y = 6.4 m), tip chord 1.5 m. */
const W = {
  zLE0: -4.468, // LE at the centreline (25 % MAC at z = 0: MAC 4.37 m, LE(MAC) = −1.093)
  tanLE: Math.tan(27.5 * DEG),
  cRoot0: 7.128, // chord at the centreline (6.10 m at the fuselage side y = 1.975)
  zTEin: 2.66,
  xKink: 6.4, cKink: 3.796,
  xTip: 17.0, cTip: 1.5,
  y0: -1.35, dihedral: 5.0,
  x0: 1.2,
};
const chordAt = (x: number) => (x <= W.xKink ? W.cRoot0 - x * W.tanLE : W.cKink + ((W.cTip - W.cKink) * (x - W.xKink)) / (W.xTip - W.xKink));
const leZ = (x: number) => W.zLE0 + x * W.tanLE;

const ENG = { x: 5.75, y: -2.42, zInlet: -4.1, rMax: 1.06 };
/** Visual fan rate cap (rad/s, ≈ 3.3 rev/s) and blade fade range (rad per frame; blade pitch 2π/36 = 0.175). */
const FAN_VISUAL_MAX = 21, FAN_FADE: [number, number] = [0.035, 0.085];
const MAIN = { x: 3.795, z: 1.15, pivotY: -1.38, r: 0.57, w: 0.42, dx: 0.4635, travel: 0.45 };
const NOSE = { z: -11.49, pivotY: -1.72, r: 0.38, w: 0.22, dx: 0.28, travel: 0.3 };

/** Key geometry in body coordinates (m). Reconciled with src/sim/aircraft/a320.ts (wheels, exits). */
export const A320_GEOMETRY = {
  length: Z_TAIL - Z_NOSE,
  span: 34.1,
  height: 11.76,
  noseTip: Z_NOSE,
  tailEnd: Z_TAIL,
  /** Wheel contact points, gear extended (nose, left main, right main). */
  wheels: [[0, GROUND_NOSE, NOSE.z], [-MAIN.x, GROUND_MAIN, MAIN.z], [MAIN.x, GROUND_MAIN, MAIN.z]] as [V3, V3, V3],
  wheelRadius: { nose: NOSE.r, main: MAIN.r },
  strutTravel: { nose: NOSE.travel, main: MAIN.travel },
  groundY: GROUND_MAIN,
  floorY: FLOOR,
  /** Captain / first officer design eye points. */
  eyeCaptain: [-0.53, 0.68, -14.62] as V3,
  eyeFO: [0.53, 0.68, -14.62] as V3,
  /** Door sill centres (outer skin, left side; mirror x for the right side). */
  door1L: [-1.88, FLOOR, Z_DOOR1] as V3,
  door4L: [-1.85, FLOOR, Z_DOOR4] as V3,
  overwingExits: Z_EXITS.map((z) => [-1.96, EXIT.y0, z] as V3),
  /** Engine centre at the fan face, nacelle inlet highlight z, nacelle bottom y. */
  engines: [[-ENG.x, ENG.y, ENG.zInlet + 0.6], [ENG.x, ENG.y, ENG.zInlet + 0.6]] as [V3, V3],
  nacelleBottomY: ENG.y - ENG.rMax,
  wing: { zLE0: W.zLE0, sweepLE: 27.5, rootChordAtSide: chordAt(1.975), kinkY: W.xKink, kinkChord: W.cKink, tipChord: W.cTip, dihedral: W.dihedral, chordPlaneY0: W.y0, mac: 4.37 },
  wingtips: [[-17.05, W.y0 + 17 * Math.tan(5 * DEG), 4.9], [17.05, W.y0 + 17 * Math.tan(5 * DEG), 4.9]] as [V3, V3],
  flightDeck: FLIGHT_DECK,
  /** Cabin floor y and length, seat rows. */
  cabin: { floorY: FLOOR, rows: ROWS.length, seats: ROWS.length * 6 },
} as const;

const SWISS_RED: RGB = [0.62, 0.015, 0.02];
const BELLY: RGB = [0.5, 0.51, 0.53];
const WING_GREY: RGB = [0.56, 0.58, 0.6];

// ---------------------------------------------------------------- parts (64 bones incl. root = MAX_BONES)
function makeParts() {
  const pl = new PartList();
  const Z: V3 = [0, 0, 0], AX: V3 = [1, 0, 0];
  const S = (name: string, parent: string, mass: number, extra: Partial<PartDef> = {}) => pl.add({ name, parent, pivot: Z, axis: AX, mass, ...extra });
  const B = { breakable: true };
  const P = {
    fusNose: S('fuselageNose', 'root', 2600, B),
    fusFwd: S('fuselageFwd', 'root', 6200, B),
    fusCentre: S('fuselageCentre', 'root', 9000, B),
    fusAft: S('fuselageAft', 'root', 6400, B),
    tailCone: S('tailCone', 'root', 1300, B),
    wingInnerR: S('wingInnerR', 'fuselageCentre', 3600, B),
    wingOuterR: S('wingOuterR', 'wingInnerR', 1700, B),
    wingInnerL: S('wingInnerL', 'fuselageCentre', 3600, B),
    wingOuterL: S('wingOuterL', 'wingInnerL', 1700, B),
    engineR: S('engineR', 'wingInnerR', 2800, B),
    fanR: S('fanR', 'engineR', 150),
    fanBladesR: S('fanBladesR', 'fanR', 200),
    engineL: S('engineL', 'wingInnerL', 2800, B),
    fanL: S('fanL', 'engineL', 150),
    fanBladesL: S('fanBladesL', 'fanL', 200),
    slatInR: S('slatInR', 'wingInnerR', 60, B),
    slatOutR: S('slatOutR', 'wingOuterR', 160, B),
    slatInL: S('slatInL', 'wingInnerL', 60, B),
    slatOutL: S('slatOutL', 'wingOuterL', 160, B),
    flapInR: S('flapInR', 'wingInnerR', 220, B),
    flapOutR: S('flapOutR', 'wingOuterR', 260, B),
    flapInL: S('flapInL', 'wingInnerL', 220, B),
    flapOutL: S('flapOutL', 'wingOuterL', 260, B),
    aileronR: S('aileronR', 'wingOuterR', 70, B),
    aileronL: S('aileronL', 'wingOuterL', 70, B),
    spoilerInR: S('spoilerInR', 'wingInnerR', 30, B),
    spoilerOutR: S('spoilerOutR', 'wingOuterR', 110, B),
    spoilerInL: S('spoilerInL', 'wingInnerL', 30, B),
    spoilerOutL: S('spoilerOutL', 'wingOuterL', 110, B),
    stabR: S('stabR', 'tailCone', 420, B),
    elevR: S('elevatorR', 'stabR', 90, B),
    stabL: S('stabL', 'tailCone', 420, B),
    elevL: S('elevatorL', 'stabL', 90, B),
    fin: S('fin', 'tailCone', 620, B),
    rudder: S('rudder', 'fin', 120, B),
    noseLeg: S('noseLeg', 'fuselageFwd', 160, { ...B, tags: ['gear'] }),
    // steering + compression in one bone (both about / along the vertical strut axis)
    noseSlider: S('noseSlider', 'noseLeg', 50, { tags: ['gear'] }),
    noseWheel: S('noseWheel', 'noseSlider', 60, { tags: ['gear'] }),
    noseDoorL: S('noseDoorL', 'fuselageFwd', 15, B),
    noseDoorR: S('noseDoorR', 'fuselageFwd', 15, B),
    mainLegR: S('mainLegR', 'wingInnerR', 600, { ...B, tags: ['gear'] }),
    mainSliderR: S('mainSliderR', 'mainLegR', 150, { tags: ['gear'] }),
    mainWheelR: S('mainWheelR', 'mainSliderR', 300, { tags: ['gear'] }),
    mainDoorR: S('mainDoorR', 'fuselageCentre', 25, B),
    mainLegL: S('mainLegL', 'wingInnerL', 600, { ...B, tags: ['gear'] }),
    mainSliderL: S('mainSliderL', 'mainLegL', 150, { tags: ['gear'] }),
    mainWheelL: S('mainWheelL', 'mainSliderL', 300, { tags: ['gear'] }),
    mainDoorL: S('mainDoorL', 'fuselageCentre', 25, B),
    door1L: S('door1L', 'fuselageFwd', 110, { tags: ['door'] }),
    door1R: S('door1R', 'fuselageFwd', 110, { tags: ['door'] }),
    door4L: S('door4L', 'fuselageAft', 110, { tags: ['door'] }),
    door4R: S('door4R', 'fuselageAft', 110, { tags: ['door'] }),
    exitL: S('overwingDoorL', 'fuselageCentre', 30, { tags: ['door'] }),
    exitR: S('overwingDoorR', 'fuselageCentre', 30, { tags: ['door'] }),
    stairs: S('doorStairs1L', 'fuselageFwd', 120),
    cockpitDoor: S('cockpitDoor', 'fuselageNose', 40),
    flightDeck: S('flightDeck', 'fuselageNose', 300),
    pax: S('cabinSeatedPax', 'fuselageCentre', 1, { tags: ['passengers'] }),
    lightNight: S('cabinLightNight', 'fuselageCentre', 1),
    capBody: S('pilotBodyCaptain', 'fuselageNose', 80, { tags: ['pilot', 'seat:captain'] }),
    capHead: S('pilotHeadCaptain', 'pilotBodyCaptain', 5, { tags: ['pilot', 'seat:captain'] }),
    foBody: S('pilotBodyFO', 'fuselageNose', 80, { tags: ['pilot', 'seat:firstOfficer'] }),
    foHead: S('pilotHeadFO', 'pilotBodyFO', 5, { tags: ['pilot', 'seat:firstOfficer'] }),
  };
  return { pl, P };
}
type Parts = ReturnType<typeof makeParts>['P'];

interface BuildOut {
  b: MeshBuilder;
  glass: MeshBuilder;
  hinges: Record<string, SurfaceHinge>;
  walk: WalkSurface[];
  wingPoint: (x: number, chord: number, side: 'upper' | 'lower') => V3;
  heads: { captain: V3; fo: V3 };
  paxSeats: { name: string; hip: V3 }[];
  seatCount: number;
  stabPivot: V3;
}

/** Build the meshes at a level of detail (1 = hero with cabin, ~0.45 = LOD1 without interior). */
function buildMeshes(detail: number, P: Parts): BuildOut {
  const hi = detail > 0.7;
  const d = (n: number, min = 3) => Math.max(min, Math.round(n * detail));
  const b = new MeshBuilder();
  const glass = new MeshBuilder();
  const paint = (g: number): Partial<Material> => ({ ...MATERIALS.paint(g) });
  const metal = (v: number, r = 0.4): Partial<Material> => ({ color: [v, v, v * 1.02], roughness: r, metallic: 0.85, emissive: 0, livery: 0 });
  const gearGrey: Partial<Material> = { ...MATERIALS.greyPaint(0.68), livery: -1 };
  const dark: Partial<Material> = { color: [0.03, 0.03, 0.032], roughness: 0.6, metallic: 0.2, emissive: 0, livery: 0 };
  const pieces = [P.fusNose, P.fusFwd, P.fusCentre, P.fusAft, P.tailCone];
  const pieceAt = (z: number) => { let k = 0; for (const c of CUTS) if (z > c) k++; return pieces[k]; };

  // ------------------------------------------------------------ fuselage shell (+ cabin at LOD0)
  const shell = buildShell(b, { detail, interior: hi, pieces, skin: paint(1) });
  let walk: WalkSurface[] = [];
  let heads = { captain: [-0.53, 0.56, -14.52] as V3, fo: [0.53, 0.56, -14.52] as V3 };
  let paxSeats: { name: string; hip: V3 }[] = [];
  let seatCount = 0;
  if (hi) {
    const r = buildInterior(b, glass, shell, {
      pieces, door1L: P.door1L, door1R: P.door1R, door4L: P.door4L, door4R: P.door4R, exitL: P.exitL, exitR: P.exitR,
      stairs: P.stairs, cockpitDoor: P.cockpitDoor, pax: P.pax, lightNight: P.lightNight,
      capBody: P.capBody, capHead: P.capHead, foBody: P.foBody, foHead: P.foHead, flightDeck: P.flightDeck,
    }, { paxSegments: 8, passengers: true });
    walk = r.walk; heads = { captain: r.capHead, fo: r.foHead }; paxSeats = r.paxSeats; seatCount = r.seatCount;
  } else {
    // LOD1: door plugs as thin proud panels only (no openings in the skin)
    lodDoors(b, P);
  }

  // ---- passenger windows (dark panes, warm glow at night; a few with the shade down)
  {
    const t0 = b.triangleCount;
    let k = 0;
    for (const zw of WINDOWS) for (const side of [-1, 1]) {
      k++;
      const shaded = ((k * 2654435761) >>> 0) % 100 < 14;
      // lit cabin behind the pane (dims with the cabin light; ≈ 8 cd/m² seen from outside at night)
      const glow = EMISSIVE_CABIN(emissiveForNits(8, 0.022) / PHOTOMETRY.cabinLampNight);
      b.setPart(pieceAt(zw)).setMaterial(shaded ? { color: [0.42, 0.41, 0.39], roughness: 0.5, metallic: 0, emissive: EMISSIVE_CABIN(emissiveForNits(4, 0.42) / PHOTOMETRY.cabinLampNight), livery: 0 } : { color: [0.022, 0.019, 0.014], roughness: 0.06, metallic: 0, emissive: glow, livery: 0 });
      const yc = (WIN.y0 + WIN.y1) / 2;
      const pts: V2[] = cabinWindowOutline(0, hi ? 4 : 2).map(([dz, y]) => [zw + dz, y] as V2);
      const P3 = pts.map(([z, y]) => { const p = psiAtY(z, y)!; return surf(z, side < 0 ? p : -p, -0.003); });
      const c3 = surf(zw, side < 0 ? psiAtY(zw, yc)! : -psiAtY(zw, yc)!, -0.003);
      const ids = P3.map((p) => b.vertex(p[0], p[1], p[2], side, 0, 0, p[2], p[1]));
      const cId = b.vertex(c3[0], c3[1], c3[2], side, 0, 0);
      for (let i = 0; i < ids.length; i++) triTo(b, cId, ids[i], ids[(i + 1) % ids.length], [side, 0, 0]);
    }
    b.computeNormals(40, t0);
    b.markChunk('cabinWindows', t0, false);
  }

  // ---- flight-deck windows: rubber seal + black painted frame band around each pane, tinted glass.
  // At LOD0 the skin and lining are cut out exactly along FD_WINDOWS (a320Cabin buildShell) with a trim reveal.
  for (const side of [-1, 1]) {
    const mp = (poly: V2[]) => poly.map(([z, p]) => [z, side < 0 ? p : -p] as V2);
    b.setPart(P.fusNose);
    for (const w of FD_WINDOWS) {
      const seal = offsetZPsi(w.poly, 0.014), band = offsetZPsi(w.poly, 0.055);
      b.setMaterial({ color: [0.008, 0.008, 0.009], roughness: 0.75, metallic: 0, emissive: 0, livery: 0 });
      skinRing(b, mp(w.poly), mp(seal), 0.0026, hi ? 8 : 3);
      b.setMaterial({ color: [0.012, 0.012, 0.014], roughness: 0.28, metallic: 0, emissive: 0, livery: 0 });
      skinRing(b, mp(seal), mp(band), 0.0016, hi ? 8 : 3);
    }
    // raccoon notch below the side windows
    b.setMaterial({ color: [0.012, 0.012, 0.014], roughness: 0.28, metallic: 0, emissive: 0, livery: 0 });
    skinPatch(b, mp([[Z_NOSE + 2.88, 1.0], [Z_NOSE + 3.2, 1.0], [Z_NOSE + 3.14, 1.12], [Z_NOSE + 2.95, 1.1]]), 0.0015, 1, 1);
    // tinted multi-ply glass: dark blue-green body colour, smooth (MAT_GLASS adds the sky/sun reflections)
    glass.setPart(P.fusNose).setMaterial({ color: [0.025, 0.034, 0.036], roughness: 0.03, metallic: 0, emissive: 0, livery: 0 });
    for (const w of FD_WINDOWS) skinPatch(glass, mp(w.poly), 0.0035, hi ? 5 : 2, hi ? 6 : 2);
  }

  // ---- cargo door / service panel outlines (thin dark strips) and static ports
  if (hi) {
    b.setMaterial({ color: [0.25, 0.25, 0.26], roughness: 0.5, metallic: 0.2, emissive: 0, livery: 0 });
    const outline = (side: number, z0: number, z1: number, y0: number, y1: number) => {
      const w = 0.012;
      const P0 = (z: number, y: number): V2 => { const p = psiAtY(z, y)!; return [z, side < 0 ? p : -p]; };
      b.setPart(pieceAt((z0 + z1) / 2));
      for (const [za, zb, ya, yb] of [[z0, z1, y0, y0 + w], [z0, z1, y1 - w, y1], [z0, z0 + w, y0, y1], [z1 - w, z1, y0, y1]]) {
        skinPatch(b, [P0(za, ya), P0(zb, ya), P0(zb, yb), P0(za, yb)], 0.002, 1, 1);
      }
    };
    outline(1, -7.9, -6.08, -1.72, -0.55);
    outline(1, 5.6, 7.42, -1.6, -0.45);
    outline(1, 9.4, 10.35, -1.4, -0.7);
    outline(-1, -15.1, -14.5, -1.9, -1.55);
    b.setMaterial({ color: [0.6, 0.6, 0.62], roughness: 0.2, metallic: 0.9, emissive: 0, livery: 0 });
    for (const side of [-1, 1]) for (const z of [-14.0, -13.85]) {
      const p = psiAtY(z, -0.15)!;
      skinPatch(b, [[z - 0.04, (side < 0 ? p : -p) - 0.02], [z + 0.04, (side < 0 ? p : -p) - 0.02], [z + 0.04, (side < 0 ? p : -p) + 0.02], [z - 0.04, (side < 0 ? p : -p) + 0.02]], 0.002, 1, 1);
    }
  }

  // ------------------------------------------------------------ belly (wing-to-body) fairing
  b.setPart(P.fusCentre).setMaterial(paint(6));
  {
    const yc = -1.55;
    const st: [number, number, number, number][] = [[-5.6, 0.9, -2.1, -1.3], [-4.6, 1.55, -2.24, -0.95], [-3.4, 1.95, -2.32, -0.8], [-1.0, 2.08, -2.36, -0.76], [1.6, 2.08, -2.36, -0.76], [3.4, 1.95, -2.3, -0.82], [5.0, 1.5, -2.2, -1.0], [6.4, 0.8, -2.08, -1.3]];
    loft(b, st.map(([z, hw, yb, yt]) => ({ z, profile: superellipse({ width: 2 * hw, heightTop: yt - yc, heightBottom: yc - yb, nTop: 4, nBottom: 3.5, yOffset: yc, n: d(64, 24) }) })), {
      segments: d(4, 2), start: { type: 'round', length: 0.4, segments: 3 }, end: { type: 'round', length: 0.6, segments: 3 }, name: 'bellyFairing', smoothAngle: 50,
    });
  }

  // ------------------------------------------------------------ wings (right; mirrored below)
  const vWing = b.vertexCount, tWing = b.triangleCount;
  const cosD = Math.cos(W.dihedral * DEG), sinD = Math.sin(W.dihedral * DEG), tanD = Math.tan(W.dihedral * DEG);
  const sweep = Math.atan(W.tanLE * cosD) / DEG;
  const AF_ROOT = naca6like({ thickness: 0.14, maxThicknessAt: 0.38, camber: 0.018, camberAt: 0.65 }, 61);
  const AF_KINK = naca6like({ thickness: 0.12, maxThicknessAt: 0.38, camber: 0.016, camberAt: 0.68 }, 61);
  const AF_TIP = naca6like({ thickness: 0.105, maxThicknessAt: 0.38, camber: 0.012, camberAt: 0.7 }, 61);
  const spanIn = (W.xKink - W.x0) / cosD, spanOut = (W.xTip - W.xKink) / cosD;
  const rootIn: V3 = [W.x0, W.y0 + W.x0 * tanD, leZ(W.x0)];
  const sIn = (x: number) => (x - W.x0) / (W.xKink - W.x0), sOut = (x: number) => (x - W.xKink) / (W.xTip - W.xKink);
  const hinges: Record<string, SurfaceHinge> = {};
  b.setPart(P.wingInnerR).setMaterial(paint(2));
  const wIn = wing(b, {
    name: 'wingIn', root: rootIn, rootChord: chordAt(W.x0), tipChord: W.cKink, span: spanIn, sweepLE: sweep, dihedral: W.dihedral,
    incidence: 2.29, twist: -0.92, airfoilRoot: AF_ROOT, airfoilTip: AF_KINK, tipShape: 'square', sections: d(6, 3), chordPoints: d(48, 16),
    surfaces: [
      { name: 'slatInR', kind: 'slat', spanStart: sIn(2.4), spanEnd: sIn(5.2), chord: 0.11, part: P.slatInR },
      { name: 'flapInR', kind: 'flap', spanStart: sIn(1.95), spanEnd: 0.997, chord: 0.27, part: P.flapInR },
    ],
  });
  const rootOut: V3 = [rootIn[0] + spanIn * cosD, rootIn[1] + spanIn * sinD, rootIn[2] + spanIn * Math.tan(sweep * DEG)];
  b.setPart(P.wingOuterR).setMaterial(paint(2));
  const slatSegs = [0, 1, 2, 3].map((k) => { const a = 6.55 + (10.15 * k) / 4, c = 6.55 + (10.15 * (k + 1)) / 4; return { name: `slat${k + 2}R`, kind: 'slat' as const, spanStart: sOut(a + 0.02), spanEnd: sOut(c - 0.02), chord: 0.12, part: P.slatOutR }; });
  const wOut = wing(b, {
    name: 'wingOut', root: rootOut, rootChord: W.cKink, tipChord: W.cTip, span: spanOut, sweepLE: sweep, dihedral: W.dihedral,
    incidence: 1.37, twist: -1.87, airfoilRoot: AF_KINK, airfoilTip: AF_TIP, tipShape: 'square', sections: d(10, 4), chordPoints: d(44, 14),
    surfaces: [
      ...slatSegs,
      { name: 'flapOutR', kind: 'flap', spanStart: 0.003, spanEnd: sOut(12.4), chord: 0.27, part: P.flapOutR },
      { name: 'aileronR', kind: 'aileron', spanStart: sOut(12.55), spanEnd: sOut(16.2), chord: 0.25, part: P.aileronR },
    ],
  });
  for (const h of [...wIn.surfaces, ...wOut.surfaces]) hinges[h.name] = h;
  // slats 2–5 share one bone: hinge from the first to the last segment
  {
    const a = hinges.slat2R, c = hinges.slat5R;
    const axis = norm([c.hingeB[0] - a.hingeA[0], c.hingeB[1] - a.hingeA[1], c.hingeB[2] - a.hingeA[2]]);
    hinges.slatOutR = { ...a, name: 'slatOutR', hingeB: c.hingeB, pivot: lerp(a.hingeA, c.hingeB, 0.5), axis };
  }
  // joint caps at the kink are torn structure
  for (let i = vWing; i < b.vertexCount; i++) {
    const p = b.part[i];
    if ((p === P.wingInnerR || p === P.wingOuterR) && Math.abs(b.pos[i * 3] - W.xKink) < 0.02 && Math.abs(b.nrm[i * 3] * cosD + b.nrm[i * 3 + 1] * sinD) > 0.95) {
      b.mat[i * 4 + 3] = -2; b.col[i * 3] = 0.18; b.col[i * 3 + 1] = 0.17; b.col[i * 3 + 2] = 0.16;
    }
  }
  const wingPointR = (x: number, c: number, side: 'upper' | 'lower'): V3 => (x <= W.xKink ? wIn.point(sIn(x), c, side) : wOut.point(sOut(x), c, side));
  const wingPoint = (x: number, c: number, side: 'upper' | 'lower'): V3 => { const p = wingPointR(Math.abs(x), c, side); return [x < 0 ? -p[0] : p[0], p[1], p[2]]; };
  const chordFracAtZ = (x: number, z: number) => (z - wingPointR(x, 0, 'upper')[2]) / chordAt(x);

  // ---- spoilers (plates on the upper surface ahead of the flaps)
  const spoiler = (x0: number, x1: number, part: number) => {
    const c0 = 0.565, c1 = 0.718;
    const up = (x: number, c: number): V3 => { const p = wingPointR(x, c, 'upper'); return [p[0], p[1] + 0.004, p[2]]; };
    b.setPart(part).setMaterial(paint(2));
    plate(b, [up(x0, c0), up(x0, c1), up(x1, c1), up(x1, c0)].reverse() as [V3, V3, V3, V3], 0.018, 'spoiler');
    return { a: up(x0, c0), c: up(x1, c0) };
  };
  const sp1 = spoiler(2.25, 4.75, P.spoilerInR);
  const spOut = [0, 1, 2, 3].map((k) => spoiler(6.6 + 1.42 * k + 0.02, 6.6 + 1.42 * (k + 1) - 0.02, P.spoilerOutR));
  hinges.spoilerInR = mkHinge('spoilerInR', P.spoilerInR, sp1.a, sp1.c);
  hinges.spoilerOutR = mkHinge('spoilerOutR', P.spoilerOutR, spOut[0].a, spOut[3].c);

  // ---- flap track fairings ("canoes"): fixed front half on the wing, rear half on the flap
  const canoe = (x: number, wingPart: number, flapPart: number) => {
    const ch = chordAt(x), le = wingPointR(x, 0, 'lower');
    const yl = (c: number) => wingPointR(x, Math.min(1, c), 'lower')[1];
    const zc = (c: number) => le[2] + c * ch;
    const n = d(20, 10);
    const st = (c: number, hw: number, depth: number) => ({ z: zc(c), profile: superellipse({ width: 2 * hw, heightTop: 0.08, heightBottom: depth, nTop: 2, nBottom: 2.2, xOffset: x, yOffset: yl(c) + 0.06, n }) });
    b.setPart(wingPart).setMaterial(paint(2));
    loft(b, [st(0.5, 0.06, 0.1), st(0.62, 0.12, 0.26), st(0.73, 0.14, 0.33)], { segments: 2, start: { type: 'round', length: 0.35, segments: 3 }, end: { type: 'flat' }, name: 'canoe.front', smoothAngle: 50 });
    b.setPart(flapPart);
    loft(b, [st(0.735, 0.14, 0.33), st(0.9, 0.13, 0.3), st(1.05, 0.09, 0.2)], { segments: 2, start: { type: 'flat' }, end: { type: 'point', length: 0.55, segments: 3 }, name: 'canoe.rear', smoothAngle: 50 });
  };
  canoe(4.3, P.wingInnerR, P.flapInR);
  for (const x of [8.2, 10.1, 12.0]) canoe(x, P.wingOuterR, P.flapOutR);

  // ---- wingtip fence (CEO) with nav light + strobe
  {
    const tLE = wOut.tipLE, tTE = wOut.tipTE;
    const y0 = (tLE[1] + tTE[1]) / 2, x = tLE[0] + 0.02;
    b.setPart(P.wingOuterR).setMaterial(paint(2));
    b.push().translate(x, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[tLE[2] - 0.32, y0], [tTE[2] + 0.28, y0 + 0.84], [tTE[2] + 0.06, y0 + 0.84], [tTE[2] - 0.12, y0 + 0.08], [tTE[2] - 0.12, y0 - 0.08], [tTE[2] + 0.06, y0 - 0.52], [tTE[2] + 0.22, y0 - 0.52]], 0.06, { bevel: 0.012, name: 'fence' });
    b.pop();
    b.setMaterial(MATERIALS.lens(NAV_GREEN)); // right wing green (recoloured red on the mirrored left copy)
    sphere(b, [x + 0.03, y0, tLE[2] + 0.15], [0.03, 0.04, 0.09], d(12, 8), 'navLens');
    b.setMaterial(MATERIALS.lens(STROBE_WHITE, false));
    sphere(b, [x + 0.03, y0, tTE[2] - 0.05], [0.03, 0.035, 0.06], d(10, 6), 'strobeLens');
  }
  // static wicks on the aileron and fence trailing edges
  if (hi) {
    b.setMaterial(dark);
    for (const s of [0.25, 0.6, 0.92]) {
      const x = 12.55 + (16.2 - 12.55) * s;
      const te = wingPointR(x, 1, 'upper');
      b.setPart(P.aileronR);
      cylinder(b, [te[0], te[1], te[2] - 0.02], [te[0], te[1] - 0.01, te[2] + 0.12], 0.005, { segments: 5, name: 'wick' });
    }
  }
  // landing lights (wing root, lower surface) and inspection lens on the fuselage
  b.setPart(P.wingInnerR).setMaterial(MATERIALS.lens([1, 0.96, 0.88], false));
  const llR = wingPointR(3.3, 0.1, 'lower');
  sphere(b, [llR[0], llR[1] - 0.005, llR[2]], [0.13, 0.03, 0.09], d(12, 8), 'landingLight');

  // ------------------------------------------------------------ engine (right; mirrored)
  const engStart = b.vertexCount;
  const zi = ENG.zInlet;
  b.setPart(P.engineR);
  b.push().translate(ENG.x, ENG.y, zi);
  {
    const seg = d(48, 20);
    // fan cowl (closed wall: lip → outer → fan nozzle lip → inner wall)
    b.setMaterial(paint(5));
    const cowl: V2[] = [[0.935, 0.0], [0.97, 0.06], [1.01, 0.2], [1.045, 0.5], [1.06, 0.9], [1.06, 1.6], [1.04, 2.2], [1.0, 2.6], [0.95, 2.95], [0.925, 3.02], [0.9, 2.96], [0.88, 2.5], [0.87, 1.5], [0.86, 0.9], [0.85, 0.35], [0.86, 0.12], [0.9, 0.025]];
    lathe(b, cowl, { segments: seg, loop: true, name: 'nacelle.cowl', smoothAngle: 50 });
    // inlet lip (bare metal ring over the first centimetres)
    b.setMaterial(metal(0.78, 0.25));
    lathe(b, [[0.932, -0.006], [0.975, 0.07], [0.985, 0.075], [0.95, 0.0], [0.9, 0.035], [0.895, 0.03]], { segments: seg, loop: true, name: 'nacelle.lip', smoothAngle: 60 });
    // dark duct liner (inward facing)
    b.setMaterial({ color: [0.07, 0.07, 0.075], roughness: 0.6, metallic: 0.3, emissive: 0, livery: 0 });
    const tl = b.triangleCount;
    lathe(b, [[0.84, 0.12], [0.84, 2.9]], { segments: seg, name: 'nacelle.liner', closed: false });
    b.flipRange(tl, b.triangleCount);
    // core cowl, core nozzle, plug
    b.setMaterial(metal(0.55, 0.45));
    lathe(b, [[0, 0.72], [0.36, 0.73], [0.58, 1.2], [0.64, 2.2], [0.62, 2.9], [0.55, 3.5], [0.46, 4.05], [0.43, 4.15], [0.0, 4.15]], { segments: seg, name: 'nacelle.core', smoothAngle: 40 });
    b.setMaterial(metal(0.2, 0.55));
    lathe(b, [[0, 4.05], [0.34, 4.05], [0.33, 4.22], [0.24, 4.45], [0.12, 4.62], [0, 4.68]], { segments: d(32, 14), name: 'nacelle.plug', smoothAngle: 40 });
    // nacelle strake (inboard side)
    b.setMaterial(paint(5));
    b.push().rotateZ(-160 * DEG);
    plate(b, [[1.04, 0.0, 0.45], [1.04, 0.0, 1.35], [1.3, 0.0, 1.2], [1.25, 0.0, 0.55]], 0.025, 'nacelle.strake');
    b.pop();
  }
  b.pop();
  // pylon (side profile extruded across x)
  {
    const le = leZ(ENG.x), top = ENG.y + 1.0;
    const wl = (z: number) => wingPointR(ENG.x, Math.max(0, Math.min(1, chordFracAtZ(ENG.x, z))), 'lower')[1];
    b.setMaterial(paint(5));
    b.push().translate(ENG.x, 0, 0).basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
    extrudeOutline(b, [[zi + 1.0, top - 0.05], [le - 0.6, top + 0.12], [le - 0.1, wl(le) + 0.06], [le + 0.3, wl(le + 0.3) + 0.12], [le + 2.4, wl(le + 2.4) + 0.12], [le + 3.2, wl(le + 3.2) - 0.06], [zi + 4.3, ENG.y + 0.5], [zi + 3.4, ENG.y + 0.55], [zi + 3.1, top - 0.12]], 0.34, { bevel: 0.05, name: 'pylon' });
    b.pop();
  }
  // static fan "disc" behind the blades (engine part, rotationally symmetric): the dark booster/OGV face at low rpm,
  // the blurred fan once the blades fade out at high rpm
  b.setPart(P.engineR);
  b.push().translate(ENG.x, ENG.y, zi);
  b.setMaterial(metal(0.1, 0.5));
  lathe(b, [[0.4, 0.86], [0.6, 0.86]], { segments: d(40, 16), name: 'fan.disc.inner', closed: false });
  b.setMaterial(metal(0.17, 0.38));
  lathe(b, [[0.6, 0.86], [0.845, 0.86]], { segments: d(40, 16), name: 'fan.disc.outer', closed: false });
  b.pop();

  // ------------------------------------------------------------ main gear (right; mirrored)
  const mainStart = b.vertexCount;
  {
    const top: V3 = [MAIN.x, MAIN.pivotY, MAIN.z], axleY = GROUND_MAIN + MAIN.r;
    const bot: V3 = [MAIN.x, axleY + 0.05, MAIN.z];
    b.setPart(P.mainLegR).setMaterial(gearGrey);
    cylinder(b, [MAIN.x, MAIN.pivotY, MAIN.z - 0.35], [MAIN.x, MAIN.pivotY, MAIN.z + 0.35], 0.09, { segments: d(14, 6), name: 'gear.trunnion' });
    cylinder(b, [MAIN.x, MAIN.pivotY - 0.05, MAIN.z], [MAIN.x, -1.05, MAIN.z], 0.12, { segments: d(14, 6), name: 'gear.top' });
    const ol = oleo(b, { top, bottom: bot, rOuter: 0.13, rInner: 0.095, travel: MAIN.travel, upperPart: P.mainLegR, lowerPart: P.mainSliderR, linkDir: [0, 0, -1], segments: d(16, 8), material: gearGrey });
    const yCol = ol.outerEnd[1];
    // folding side stay (inboard) with a knee joint and the lock stay back to the leg
    b.setPart(P.mainLegR).setMaterial(gearGrey);
    const sLeg: V3 = [MAIN.x - 0.1, MAIN.pivotY - 1.02, MAIN.z + 0.05], sKnee: V3 = [MAIN.x - 0.52, MAIN.pivotY - 0.42, MAIN.z + 0.16], sTop: V3 = [MAIN.x - 0.92, MAIN.pivotY + 0.05, MAIN.z + 0.25];
    tube(b, [sLeg, sKnee], [0.05, 0.042], { segments: d(10, 6), name: 'gear.stayLower' });
    tube(b, [sKnee, sTop], [0.042, 0.055], { segments: d(10, 6), name: 'gear.stayUpper' });
    if (hi) {
      sphere(b, sKnee, 0.055, 10, 'gear.stayKnee');
      cylinder(b, [sLeg[0] + 0.07, sLeg[1], sLeg[2]], [sLeg[0] - 0.05, sLeg[1], sLeg[2]], 0.06, { segments: 10, name: 'gear.stayLug' });
      const lockMid: V3 = [MAIN.x - 0.33, MAIN.pivotY - 0.48, MAIN.z + 0.02];
      tube(b, [[MAIN.x - 0.12, MAIN.pivotY - 0.5, MAIN.z - 0.02], lockMid, [sKnee[0] + 0.02, sKnee[1] + 0.01, sKnee[2] - 0.05]], 0.022, { segments: 6, name: 'gear.lockStay' });
      b.setMaterial(MATERIALS.chrome());
      tube(b, [[MAIN.x - 0.2, MAIN.pivotY - 0.2, MAIN.z - 0.12], [MAIN.x - 0.62, MAIN.pivotY + 0.02, MAIN.z - 0.05]], 0.022, { segments: 8, name: 'gear.actuatorRod' });
      b.setMaterial(gearGrey);
      tube(b, [[MAIN.x - 0.12, MAIN.pivotY - 0.14, MAIN.z - 0.13], [MAIN.x - 0.34, MAIN.pivotY - 0.04, MAIN.z - 0.09]], 0.045, { segments: 8, name: 'gear.actuator' });
      // brake / hydraulic lines down the aft face of the leg (rigid on the cylinder, flexible loop to the brakes)
      b.setMaterial({ color: [0.1, 0.1, 0.1], roughness: 0.5, metallic: 0.3, emissive: 0, livery: 0 });
      for (const ox of [-0.035, 0.035]) {
        tube(b, [[MAIN.x + ox, MAIN.pivotY - 0.05, MAIN.z + 0.13], [MAIN.x + ox, -1.6, MAIN.z + 0.145], [MAIN.x + ox, yCol + 0.06, MAIN.z + 0.15]], 0.011, { segments: 6, name: 'gear.brakeLine' });
      }
      b.setMaterial(metal(0.45, 0.4));
      for (const y of [-1.75, -2.2, yCol + 0.1]) cylinder(b, [MAIN.x, y, MAIN.z + 0.12], [MAIN.x, y - 0.025, MAIN.z + 0.12], 0.06, { segments: 8, name: 'gear.clamp' });
    }
    // leg-mounted fairing door (outboard, hinged to the wing; travels with the leg): curved panel with stiffener
    b.setMaterial(paint(6));
    {
      const yb = [-1.15, -1.7, -2.25, -2.72], xs = [0.24, 0.255, 0.25, 0.22], hz = [0.42, 0.43, 0.41, 0.37];
      for (let i = 0; i < 3; i++) {
        plate(b, [[MAIN.x + xs[i], yb[i], MAIN.z - hz[i]], [MAIN.x + xs[i], yb[i], MAIN.z + hz[i]], [MAIN.x + xs[i + 1], yb[i + 1], MAIN.z + hz[i + 1]], [MAIN.x + xs[i + 1], yb[i + 1], MAIN.z - hz[i + 1]]], 0.02, 'gear.legDoor');
      }
      b.setMaterial(gearGrey);
      for (const y of [-1.5, -2.35]) tube(b, [[MAIN.x + 0.13, y, MAIN.z], [MAIN.x + 0.235, y, MAIN.z]], 0.018, { segments: 6, name: 'gear.doorLink' });
    }
    // axle, brake units (non-rotating, inside the rims) + torque rods, twin wheels with hub caps
    b.setPart(P.mainSliderR).setMaterial(MATERIALS.chrome());
    cylinder(b, [MAIN.x - MAIN.dx - 0.05, axleY, MAIN.z], [MAIN.x + MAIN.dx + 0.05, axleY, MAIN.z], 0.06, { segments: d(12, 6), name: 'gear.axle' });
    b.setMaterial(MATERIALS.steelDark());
    for (const sx of [-1, 1]) {
      const x0 = MAIN.x + sx * 0.11, x1 = MAIN.x + sx * (MAIN.dx - MAIN.w * 0.36 - 0.005);
      cylinder(b, [x0, axleY, MAIN.z], [x1, axleY, MAIN.z], 0.19, { segments: d(18, 8), name: 'gear.brake' });
      if (hi) {
        for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; cylinder(b, [x0 + sx * 0.01, axleY + Math.cos(a) * 0.15, MAIN.z + Math.sin(a) * 0.15], [x0 - sx * 0.015, axleY + Math.cos(a) * 0.15, MAIN.z + Math.sin(a) * 0.15], 0.022, { segments: 6, name: 'gear.brakePiston' }); }
        tube(b, [[x0, axleY - 0.12, MAIN.z + 0.12], [MAIN.x + sx * 0.06, axleY + 0.22, MAIN.z + 0.12]], 0.02, { segments: 6, name: 'gear.torqueRod' });
      }
    }
    if (hi) {
      b.setMaterial({ color: [0.1, 0.1, 0.1], roughness: 0.6, metallic: 0.2, emissive: 0, livery: 0 });
      for (const sx of [-1, 1]) tube(b, [[MAIN.x + 0.035 * sx, yCol + 0.06, MAIN.z + 0.15], [MAIN.x + 0.09 * sx, yCol - 0.05, MAIN.z + 0.24], [MAIN.x + 0.14 * sx, axleY + 0.18, MAIN.z + 0.15]], 0.01, { segments: 6, name: 'gear.brakeHose' });
    }
    b.setPart(P.mainWheelR);
    for (const sx of [-1, 1]) {
      b.push().translate(MAIN.x + sx * MAIN.dx, axleY, MAIN.z);
      wheel(b, { radius: MAIN.r, width: MAIN.w, segments: d(40, 14), grooves: 4 });
      if (hi) {
        const z0 = MAIN.w * 0.36;
        b.push().rotateY(sx * Math.PI / 2).setMaterial(metal(0.7, 0.2));
        lathe(b, [[0, z0], [0.07, z0], [0.066, z0 + 0.03], [0.035, z0 + 0.055], [0, z0 + 0.06]], { segments: 14, name: 'gear.hubCap' });
        b.pop();
      }
      b.pop();
    }
    // belly bay door (hinged at its inboard edge)
    b.setPart(P.mainDoorR).setMaterial(paint(6));
    const yb = (x: number) => -1.55 - 0.81 * Math.pow(1 - Math.pow(x / 2.08, 3.5), 1 / 3.5) - 0.006;
    plate(b, [[0.35, yb(0.35), 0.35], [1.35, yb(1.35), 0.35], [1.35, yb(1.35), 1.95], [0.35, yb(0.35), 1.95]].reverse() as [V3, V3, V3, V3], 0.02, 'gear.bayDoor');
  }

  // ------------------------------------------------------------ mirror right-side assemblies
  const LR: Record<number, number> = {
    [P.wingInnerR]: P.wingInnerL, [P.wingOuterR]: P.wingOuterL, [P.engineR]: P.engineL, [P.fanR]: P.fanL,
    [P.slatInR]: P.slatInL, [P.slatOutR]: P.slatOutL, [P.flapInR]: P.flapInL, [P.flapOutR]: P.flapOutL, [P.aileronR]: P.aileronL,
    [P.spoilerInR]: P.spoilerInL, [P.spoilerOutR]: P.spoilerOutL, [P.mainLegR]: P.mainLegL, [P.mainSliderR]: P.mainSliderL,
    [P.mainWheelR]: P.mainWheelL, [P.mainDoorR]: P.mainDoorL,
  };
  void engStart; void mainStart;
  const vEndR = b.vertexCount;
  b.mirrorX({ fromVertex: vWing, fromTri: tWing, partMap: (p) => LR[p] ?? p, suffix: '.L' });
  for (let i = vEndR; i < b.vertexCount; i++) if (b.mat[i * 4 + 2] > 0.05 && b.col[i * 3 + 1] > 0.5 && b.col[i * 3] < 0.5) { b.col[i * 3] = NAV_RED[0]; b.col[i * 3 + 1] = NAV_RED[1]; b.col[i * 3 + 2] = NAV_RED[2]; }
  for (const [r, l, pl] of [['slatInR', 'slatInL', P.slatInL], ['slatOutR', 'slatOutL', P.slatOutL], ['flapInR', 'flapInL', P.flapInL], ['flapOutR', 'flapOutL', P.flapOutL], ['aileronR', 'aileronL', P.aileronL], ['spoilerInR', 'spoilerInL', P.spoilerInL], ['spoilerOutR', 'spoilerOutL', P.spoilerOutL]] as [string, string, number][]) hinges[l] = mirrorHinge(hinges[r], pl, l);
  // fans are built per side (not mirrored): both CFM56 fans turn the same way, blades keep their handedness
  buildFan(b, ENG.x, P.fanR, P.fanBladesR, hi, d);
  buildFan(b, -ENG.x, P.fanL, P.fanBladesL, hi, d);

  // ------------------------------------------------------------ nose gear (forward retracting) + bay doors
  {
    const pivot: V3 = [0, NOSE.pivotY, NOSE.z], axleY = GROUND_NOSE + NOSE.r;
    const crown: V3 = [0, axleY + 0.32, NOSE.z];
    b.setPart(P.noseLeg).setMaterial(gearGrey);
    cylinder(b, [-0.2, pivot[1], pivot[2]], [0.2, pivot[1], pivot[2]], 0.07, { segments: d(12, 6), name: 'noseGear.trunnion' });
    const nol = oleo(b, { top: pivot, bottom: crown, rOuter: 0.09, rInner: 0.065, travel: NOSE.travel, upperPart: P.noseLeg, lowerPart: P.noseSlider, linkDir: [0, 0, -1], segments: d(14, 6), material: gearGrey });
    b.setMaterial(gearGrey);
    // drag brace (aft, to the bay roof) with knee and lock link
    const dKnee: V3 = [0, pivot[1] - 0.42, pivot[2] + 0.42];
    tube(b, [[0, pivot[1] - 0.9, pivot[2] - 0.05], dKnee], 0.04, { segments: d(8, 5), name: 'noseGear.drag' });
    tube(b, [dKnee, [0, pivot[1] + 0.05, pivot[2] + 0.85]], 0.036, { segments: d(8, 5), name: 'noseGear.dragUpper' });
    if (hi) {
      sphere(b, dKnee, 0.048, 10, 'noseGear.dragKnee');
      tube(b, [[0, pivot[1] - 0.25, pivot[2] + 0.06], [0.03, pivot[1] - 0.32, pivot[2] + 0.25], [0, dKnee[1] + 0.02, dKnee[2] - 0.03]], 0.016, { segments: 6, name: 'noseGear.lockLink' });
      // steering collar + twin steering actuators on the upper strut
      const yS = nol.outerEnd[1] + 0.22;
      cylinder(b, [0, yS + 0.06, NOSE.z], [0, yS - 0.06, NOSE.z], 0.125, { segments: d(16, 8), name: 'noseGear.steerCollar' });
      for (const sx of [-1, 1]) {
        cylinder(b, [sx * 0.13, yS, NOSE.z - 0.25], [sx * 0.13, yS, NOSE.z + 0.02], 0.035, { segments: 8, name: 'noseGear.steerAct' });
        b.setMaterial(MATERIALS.chrome());
        cylinder(b, [sx * 0.13, yS, NOSE.z + 0.02], [sx * 0.13, yS, NOSE.z + 0.1], 0.016, { segments: 6, name: 'noseGear.steerRod' });
        b.setMaterial(gearGrey);
      }
      // hydraulic lines along the strut
      b.setMaterial({ color: [0.1, 0.1, 0.1], roughness: 0.5, metallic: 0.3, emissive: 0, livery: 0 });
      for (const sx of [-1, 1]) tube(b, [[sx * 0.06, pivot[1] - 0.05, NOSE.z + 0.08], [sx * 0.1, yS + 0.1, NOSE.z + 0.09], [sx * 0.15, yS, NOSE.z + 0.05]], 0.009, { segments: 6, name: 'noseGear.line' });
      // aft gear doors: linked to the strut, open (hanging) while the gear is down, swing into the bay with it
      b.setMaterial(paint(6));
      for (const sx of [-1, 1]) {
        const xd = sx * 0.33, yt = bottomAt(-11.6, 0.33) + 0.03;
        plate(b, (sx > 0
          ? [[xd, yt, -11.95], [xd, yt, -11.3], [xd + sx * 0.03, yt - 0.42, -11.33], [xd + sx * 0.03, yt - 0.42, -11.92]]
          : [[xd, yt, -11.3], [xd, yt, -11.95], [xd + sx * 0.03, yt - 0.42, -11.92], [xd + sx * 0.03, yt - 0.42, -11.33]]) as [V3, V3, V3, V3], 0.018, 'noseGear.aftDoor');
        b.setMaterial(gearGrey);
        tube(b, [[sx * 0.09, pivot[1] - 0.35, NOSE.z - 0.02], [xd - sx * 0.01, yt - 0.25, -11.62]], 0.012, { segments: 6, name: 'noseGear.doorLink' });
        b.setMaterial(paint(6));
      }
      b.setMaterial(gearGrey);
    }
    b.setPart(P.noseSlider).setMaterial(MATERIALS.chrome());
    cylinder(b, [0, crown[1], NOSE.z], [0, axleY, NOSE.z], 0.06, { segments: d(10, 6), name: 'noseGear.lower' });
    cylinder(b, [-NOSE.dx - 0.05, axleY, NOSE.z], [NOSE.dx + 0.05, axleY, NOSE.z], 0.035, { segments: 8, name: 'noseGear.axle' });
    // axle fork / towing lugs
    b.setMaterial(gearGrey);
    rboxLike(b, [0, axleY + 0.03, NOSE.z], 0.2, 0.1, 0.14);
    if (hi) for (const sx of [-1, 1]) cylinder(b, [sx * 0.1, axleY - 0.02, NOSE.z - 0.07], [sx * 0.1, axleY - 0.02, NOSE.z - 0.2], 0.022, { segments: 6, name: 'noseGear.towLug' });
    // taxi / take-off and runway turn-off lights on the strut
    b.setMaterial(MATERIALS.lens([1, 0.95, 0.85], false));
    sphere(b, [0, crown[1] + 0.25, NOSE.z - 0.1], [0.09, 0.07, 0.05], d(10, 6), 'taxiLight');
    for (const sx of [-1, 1]) sphere(b, [sx * 0.1, crown[1] + 0.42, NOSE.z - 0.08], [0.05, 0.05, 0.04], d(8, 6), 'turnoffLight');
    b.setPart(P.noseWheel);
    for (const sx of [-1, 1]) {
      b.push().translate(sx * NOSE.dx, axleY, NOSE.z);
      wheel(b, { radius: NOSE.r, width: NOSE.w, segments: d(32, 12), grooves: 3 });
      if (hi) {
        const z0 = NOSE.w * 0.36;
        b.push().rotateY(sx * Math.PI / 2).setMaterial(metal(0.7, 0.2));
        lathe(b, [[0, z0], [0.045, z0], [0.042, z0 + 0.02], [0.022, z0 + 0.036], [0, z0 + 0.04]], { segments: 12, name: 'noseGear.hubCap' });
        b.pop();
      }
      b.pop();
    }
    for (const [part, sx] of [[P.noseDoorR, 1], [P.noseDoorL, -1]] as [number, number][]) {
      b.setPart(part).setMaterial(paint(6));
      const z0 = -13.95, z1 = -11.95, xo = 0.36 * sx, xi = 0.004 * sx;
      const yb = (x: number, z: number) => surf(z, Math.PI + Math.asin(Math.max(-1, Math.min(1, -x / section(z).hw))) * 0, 0)[1] * 0 + bottomAt(z, x) - 0.006;
      const q: [V3, V3, V3, V3] = [[xi, yb(xi, z0), z0], [xo, yb(xo, z0), z0], [xo, yb(xo, z1), z1], [xi, yb(xi, z1), z1]];
      plate(b, (sx > 0 ? q.slice().reverse() : q) as [V3, V3, V3, V3], 0.02, 'noseGear.door');
    }
  }

  // ------------------------------------------------------------ horizontal tail (right, mirrored)
  const vStab = b.vertexCount, tStab = b.triangleCount;
  b.setPart(P.stabR).setMaterial(paint(3));
  const sr = wing(b, {
    name: 'stab', root: [0.0, 0.6, 15.5], rootChord: 3.6, tipChord: 1.3, span: 6.22 / Math.cos(6 * DEG), sweepLE: 29, dihedral: 6,
    airfoilRoot: '0012', airfoilTip: '0010', tipShape: 'round', tipLength: 0.12, sections: d(6, 3), chordPoints: d(30, 12),
    surfaces: [{ name: 'elevatorR', kind: 'elevator', spanStart: 0.2, spanEnd: 0.97, chord: 0.3, part: P.elevR }],
  });
  hinges.elevatorR = sr.surfaces[0];
  if (hi) {
    b.setPart(P.elevR).setMaterial(dark);
    for (const s of [0.45, 0.75, 0.95]) { const te = sr.point(s, 1); cylinder(b, [te[0], te[1], te[2] - 0.02], [te[0], te[1], te[2] + 0.12], 0.005, { segments: 5, name: 'wick' }); }
  }
  b.mirrorX({ fromVertex: vStab, fromTri: tStab, partMap: (p) => (p === P.stabR ? P.stabL : p === P.elevR ? P.elevL : p), suffix: '.L' });
  hinges.elevatorL = mirrorHinge(hinges.elevatorR, P.elevL, 'elevatorL');

  // ------------------------------------------------------------ fin + rudder, dorsal fillet
  b.setPart(P.fin).setMaterial(paint(4));
  const fr = wing(b, {
    name: 'fin', root: [0, 1.0, 13.2], rootChord: 5.9, tipChord: 1.9, span: 6.69, sweepLE: 34, dihedral: 90,
    airfoilRoot: '0012', airfoilTip: '0010', tipShape: 'square', sections: d(7, 3), chordPoints: d(30, 12),
    surfaces: [{ name: 'rudder', kind: 'rudder', spanStart: 0.1, spanEnd: 0.97, chord: 0.32, part: P.rudder }],
  });
  hinges.rudder = fr.surfaces[0];
  b.setMaterial(paint(4));
  b.push().basis([0, 0, 0], [0, 0, 1], [0, 1, 0], [-1, 0, 0]);
  extrudeOutline(b, [[11.6, 1.88], [13.4, 2.4], [14.2, 2.9], [14.5, 1.6], [11.6, 1.6]], 0.3, { bevel: 0.08, name: 'dorsalFillet' });
  b.pop();
  // logo-light wash on the lower fin (emissive gradient, night only): two ≈ 400 cd logo lights 6–9 m away light the
  // white fin to ≈ 5 cd/m² at the root (a lit surface, not a lamp – the old value was ~150× brighter than that)
  const logoWash = emissiveForNits(5, 0.82);
  for (let i = 0; i < b.vertexCount; i++) if (b.part[i] === P.fin && b.mat[i * 4 + 3] > 0.5) { const y = b.pos[i * 3 + 1]; b.mat[i * 4 + 2] = logoWash * Math.max(0, 1 - (y - 2.0) / 3.2); }
  if (hi) {
    b.setPart(P.rudder).setMaterial(dark);
    for (const s of [0.5, 0.85]) { const te = fr.point(s, 1); cylinder(b, [te[0], te[1], te[2] - 0.02], [te[0], te[1] - 0.01, te[2] + 0.12], 0.005, { segments: 5, name: 'wick' }); }
  }

  // ------------------------------------------------------------ APU exhaust, antennas, probes, beacons
  b.setPart(P.tailCone).setMaterial(metal(0.15, 0.6));
  {
    const s = section(Z_TAIL);
    cylinder(b, [0, s.yw, Z_TAIL - 0.05], [0, s.yw, Z_TAIL + 0.06], 0.17, { r2: 0.18, segments: d(20, 10), name: 'apu.exhaust' });
  }
  const topY = (z: number) => surf(z, 0)[1];
  const botY = (z: number) => bottomAt(z, 0);
  const blade = (z: number, y: number, h: number, down: boolean, part: number) => {
    b.setPart(part).setMaterial(MATERIALS.greyPaint(0.75));
    b.push().translate(0, y, z).basis([0, 0, 0], [0, 0, 1], [0, down ? -1 : 1, 0], [down ? 1 : -1, 0, 0]);
    extrudeOutline(b, [[-0.25, -0.03], [0.2, -0.03], [0.12, h], [-0.02, h]], 0.03, { bevel: 0.008, name: 'antenna' });
    b.pop();
  };
  blade(-9.0, topY(-9.0) - 0.01, 0.36, false, pieceAt(-9));
  blade(4.5, topY(4.5) - 0.01, 0.3, false, pieceAt(4.5));
  blade(-6.5, botY(-6.5) + 0.01, 0.3, true, pieceAt(-6.5));
  blade(-2.0, topY(-2.0) - 0.01, 0.12, false, pieceAt(-2));
  if (hi) {
    b.setPart(P.fusNose).setMaterial(MATERIALS.chrome());
    for (const [side, y, z] of [[-1, -0.25, -15.4], [-1, -0.55, -15.2], [1, -0.25, -15.4]] as [number, number, number][]) {
      const x = halfWidthAt(z, y) * side;
      tube(b, [[x - side * 0.02, y, z + 0.06], [x + side * 0.09, y, z + 0.02], [x + side * 0.1, y, z - 0.2]], [0.018, 0.014, 0.01], { segments: 6, caps: 'round', name: 'pitot' });
    }
    b.setMaterial(dark);
    for (const side of [-1, 1]) {
      const y = -0.05, z = -14.9, x = halfWidthAt(z, y) * side;
      plate(b, [[x, y, z - 0.1], [x, y, z + 0.06], [x + side * 0.1, y + 0.02, z + 0.06], [x + side * 0.1, y + 0.02, z - 0.04]], 0.008, 'aoaVane');
    }
    // TAT probes (one per side, aft of the pitots): swept strut + intake housing, ≈ 12 cm proud of the skin
    b.setMaterial(MATERIALS.greyPaint(0.55));
    for (const side of [-1, 1]) {
      const y = -0.7, z = -14.6, x = halfWidthAt(z, y) * side;
      plate(b, [[x - side * 0.01, y, z - 0.03], [x - side * 0.01, y, z + 0.1], [x + side * 0.1, y - 0.03, z + 0.05], [x + side * 0.1, y - 0.03, z - 0.0]], 0.01, 'tatProbe.strut');
      cylinder(b, [x + side * 0.115, y - 0.035, z - 0.05], [x + side * 0.115, y - 0.035, z + 0.06], 0.018, { r2: 0.014, segments: 8, name: 'tatProbe' });
    }
    b.setMaterial(MATERIALS.greyPaint(0.6));
    for (const z of [-5.2, 7.5]) { const y = botY(z); b.setPart(pieceAt(z)); tube(b, [[0, y + 0.02, z], [0, y - 0.12, z + 0.08]], 0.015, { segments: 6, name: 'drainMast' }); }
    // wing inspection lights on the fuselage sides
    b.setPart(P.fusCentre).setMaterial(MATERIALS.lens([1, 0.97, 0.9], false));
    for (const side of [-1, 1]) { const z = -5.0, y = -0.05, x = halfWidthAt(z, y) * side; sphere(b, [x, y, z], [0.02, 0.04, 0.04], 8, 'inspectionLight'); }
  }
  b.setPart(P.fusCentre).setMaterial(MATERIALS.lens(BEACON_RED, false));
  sphere(b, [0, topY(-2.6) + 0.01, -2.6], [0.08, 0.06, 0.12], d(12, 8), 'beacon.top');
  b.setPart(P.fusFwd);
  sphere(b, [0, botY(-5.6) - 0.01, -5.6], [0.08, 0.06, 0.12], d(12, 8), 'beacon.bottom');
  b.setPart(P.tailCone).setMaterial(MATERIALS.lens(NAV_WHITE));
  sphere(b, [0, section(Z_TAIL).top - 0.08, Z_TAIL - 0.08], [0.05, 0.05, 0.05], d(10, 6), 'tailLights');

  // ------------------------------------------------------------ walk surfaces on the wings (overwing exits)
  for (const sx of [1, -1]) {
    const xa = 2.0, xb = 5.0;
    const pt = (x: number, c: number): V3 => { const p = wingPointR(x, c, 'upper'); return [sx * p[0], p[1], p[2]]; };
    let q: [V3, V3, V3, V3] = [pt(xa, 0.14), pt(xa, 0.7), pt(xb, 0.7), pt(xb, 0.14)];
    if (sx < 0) q = [q[3], q[2], q[1], q[0]];
    walk.push({ name: sx > 0 ? 'wingWalkR' : 'wingWalkL', part: sx > 0 ? P.wingInnerR : P.wingInnerL, corners: q, normal: [0, 1, 0], grip: 0.8 });
  }

  return { b, glass, hinges, walk, wingPoint, heads, paxSeats, seatCount, stabPivot: [0, 0.6, 18.4] };
}

/**
 * CFM56-5B fan at engine x = ex: spinner with the white spiral (part `fanPart`, rotating) and 36 wide-chord blades
 * (part `bladePart`, child of the fan, faded out at high rpm). Local frame: fan axis along z, z = 0 at the inlet.
 */
function buildFan(b: MeshBuilder, ex: number, fanPart: number, bladePart: number, hi: boolean, d: (n: number, min?: number) => number) {
  const metal = (v: number, r: number): Partial<Material> => ({ color: [v, v, v * 1.02], roughness: r, metallic: 0.85, emissive: 0, livery: 0 });
  b.push().translate(ex, ENG.y, ENG.zInlet);
  b.setPart(fanPart).setMaterial(metal(0.16, 0.3));
  const prof: V2[] = [[0, 0.28], [0.08, 0.31], [0.17, 0.4], [0.25, 0.52], [0.3, 0.64], [0.3, 0.7], [0, 0.7]];
  lathe(b, prof, { segments: d(36, 12), name: 'fan.spinner', smoothAngle: 60 });
  // spiral marking: one turn from near the tip to the spinner base, widening, 1.5 mm proud of the cone
  if (hi) {
    const t0 = b.triangleCount;
    b.setMaterial({ color: [0.86, 0.86, 0.84], roughness: 0.4, metallic: 0, emissive: 0, livery: 0 });
    const N = 28, rows: [number, number][] = [];
    for (let i = 0; i <= N; i++) {
      const s = 0.12 + (0.86 * i) / N;
      // position along the cone profile (points 0..4)
      const f = s * 4, k = Math.min(3, Math.floor(f)), t = f - k;
      const r = prof[k][0] + (prof[k + 1][0] - prof[k][0]) * t, z = prof[k][1] + (prof[k + 1][1] - prof[k][1]) * t;
      const th = 2 * Math.PI * s * 1.05, hw = (0.006 + 0.026 * s) / Math.max(0.03, r), rr = r + 0.0015;
      rows.push([b.vertex(rr * Math.cos(th - hw), rr * Math.sin(th - hw), z - 0.0008), b.vertex(rr * Math.cos(th + hw), rr * Math.sin(th + hw), z - 0.0008)]);
      if (i > 0) { const th0 = th; quadTo(b, rows[i - 1][0], rows[i - 1][1], rows[i][1], rows[i][0], [Math.cos(th0), Math.sin(th0), -0.6]); }
    }
    b.computeNormals(60, t0);
    b.markChunk('fan.spiral', t0, false);
  }
  // blades: 6 radial stations, cambered lens sections, stagger increasing towards the tip, swept tip
  b.setPart(bladePart).setMaterial(metal(0.42, 0.26));
  const nBl = hi ? 36 : 18;
  const radii = hi ? [0.27, 0.4, 0.54, 0.67, 0.77, 0.832] : [0.27, 0.55, 0.832];
  const secU = [-0.5, -0.3, 0.05, 0.5, 0.05, -0.3], secV = [0, 1, 0.75, 0, -0.55, -0.8];
  for (let k = 0; k < nBl; k++) {
    const t0 = b.triangleCount;
    const a = (k / nBl) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const rings = radii.map((r, j) => {
      const q = j / (radii.length - 1);
      const beta = (64 - 36 * q) * DEG, c = 0.2 + 0.1 * Math.sin(q * 2.2), th = 0.022 - 0.016 * q, sweep = 0.035 * q * q;
      return secU.map((u, i) => {
        const v = secV[i] * th + 0.012 * c * (1 - 4 * u * u);
        const tu = u * c * Math.cos(beta) - v * Math.sin(beta), zu = u * c * Math.sin(beta) + v * Math.cos(beta);
        return b.vertex(ca * r - sa * tu, sa * r + ca * tu, 0.68 + zu + sweep);
      });
    });
    const m = secU.length;
    for (let j = 0; j + 1 < rings.length; j++) for (let i = 0; i < m; i++) b.quad(rings[j][i], rings[j][(i + 1) % m], rings[j + 1][(i + 1) % m], rings[j + 1][i]);
    for (const [ring, rev] of [[rings[0], true], [rings[rings.length - 1], false]] as [number[], boolean][]) {
      for (let i = 1; i + 1 < m; i++) { if (rev) b.tri(ring[0], ring[i + 1], ring[i]); else b.tri(ring[0], ring[i], ring[i + 1]); }
    }
    b.markChunk('fan.blade', t0, true);
    b.computeNormals(55, t0);
  }
  b.pop();
}

/** Bevelled block centred at c (w along x, h along y, depth along z). */
function rboxLike(b: MeshBuilder, c: V3, w: number, h: number, depth: number) {
  b.push().translate(c[0], c[1], c[2]);
  extrudeOutline(b, [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], depth, { bevel: 0.01, name: 'block' });
  b.pop();
}

/** Offset a (z, ψ) polygon outward by ~d metres along the skin (ψ scaled by a nominal 1.3 m radius). */
function offsetZPsi(poly: V2[], d: number): V2[] {
  const RS = 1.3, n = poly.length;
  const P = poly.map(([z, p]) => [z, p * RS] as V2);
  let a = 0;
  for (let i = 0; i < n; i++) { const q = P[i], r = P[(i + 1) % n]; a += q[0] * r[1] - r[0] * q[1]; }
  const sgn = a >= 0 ? 1 : -1;
  const nrm = (i: number): V2 => { const q = P[i], r = P[(i + 1) % n]; const ez = r[0] - q[0], ep = r[1] - q[1], l = Math.hypot(ez, ep) || 1; return [(sgn * ep) / l, (-sgn * ez) / l]; };
  return P.map((p, i) => {
    const n1 = nrm((i + n - 1) % n), n2 = nrm(i);
    const k = d / Math.max(0.3, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, (p[1] + (n1[1] + n2[1]) * k) / RS] as V2;
  });
}

/** Conformal band between two (z, ψ) loops with equal vertex counts, `off` metres outside the skin. */
function skinRing(b: MeshBuilder, inner: V2[], outer: V2[], off: number, perEdge: number) {
  const t0 = b.triangleCount;
  const dens = (poly: V2[]) => {
    const out: V2[] = [];
    for (let i = 0; i < poly.length; i++) { const a = poly[i], c = poly[(i + 1) % poly.length]; for (let k = 0; k < perEdge; k++) out.push([a[0] + ((c[0] - a[0]) * k) / perEdge, a[1] + ((c[1] - a[1]) * k) / perEdge]); }
    return out;
  };
  const I = dens(inner), O = dens(outer);
  const vid = (z: number, p: number) => { const q = surf(z, p, -off); return b.vertex(q[0], q[1], q[2], 0, 1, 0, z, p); };
  const iId = I.map(([z, p]) => vid(z, p)), oId = O.map(([z, p]) => vid(z, p));
  for (let i = 0; i < I.length; i++) {
    const j = (i + 1) % I.length;
    quadTo(b, iId[i], iId[j], oId[j], oId[i], outwardAt(surf(I[i][0], I[i][1])));
  }
  b.computeNormals(50, t0);
  b.markChunk('fdWindow.frame', t0, false);
}

/** Lowest skin point of the section at z (at lateral position x). */
function bottomAt(z: number, x: number): number {
  const s = section(z);
  const t = Math.min(0.999, Math.abs(x) / Math.max(1e-6, s.hw));
  return s.yw - (s.yw - s.bot) * Math.pow(1 - Math.pow(t, s.nB), 1 / s.nB);
}

/** LOD1 door panels (no openings): thin conformal panels just proud of the skin. */
function lodDoors(b: MeshBuilder, P: Parts) {
  const panel = (z0: number, z1: number, y0: number, y1: number, side: number, part: number) => {
    b.setPart(part).setMaterial({ color: [0.82, 0.82, 0.82], roughness: 0.32, metallic: 0, emissive: 0, livery: 1 });
    const pp = (z: number, y: number): V2 => { const p = psiAtY(z, y)!; return [z, side < 0 ? p : -p]; };
    skinPatch(b, [pp(z0, y0), pp(z1, y0), pp(z1, y1), pp(z0, y1)], 0.004, 1, 2);
  };
  panel(Z_DOOR1 - 0.4, Z_DOOR1 + 0.4, FLOOR + 0.02, FLOOR + 1.84, -1, P.door1L);
  panel(Z_DOOR1 - 0.4, Z_DOOR1 + 0.4, FLOOR + 0.02, FLOOR + 1.84, 1, P.door1R);
  panel(Z_DOOR4 - 0.4, Z_DOOR4 + 0.4, FLOOR + 0.02, FLOOR + 1.84, -1, P.door4L);
  panel(Z_DOOR4 - 0.4, Z_DOOR4 + 0.4, FLOOR + 0.02, FLOOR + 1.84, 1, P.door4R);
  for (const z of Z_EXITS) { panel(z - 0.25, z + 0.25, EXIT.y0 + 0.01, EXIT.y1 - 0.01, -1, P.exitL); panel(z - 0.25, z + 0.25, EXIT.y0 + 0.01, EXIT.y1 - 0.01, 1, P.exitR); }
}

function mkHinge(name: string, part: number, a: V3, c: V3): SurfaceHinge {
  const axis = norm([c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
  return { name, kind: 'flap', part, hingeA: a, hingeB: c, pivot: lerp(a, c, 0.5), axis, aft: [0, 0, 1], chord: 0.5 };
}

// ---------------------------------------------------------------- animation
/** Flap / slat schedule (CONF 0, 1, 1+F, 2, 3, FULL at 0, .2, .4, .6, .8, 1). */
const FLAP_DEG = [0, 0, 10, 15, 20, 40], SLAT_DEG = [0, 18, 18, 22, 22, 27];
const sched = (tbl: number[], f: number) => { const x = Math.min(1, Math.max(0, f)) * 5, i = Math.min(4, Math.floor(x)); return tbl[i] + (tbl[i + 1] - tbl[i]) * (x - i); };

/** Plug door path: lift outward, then swing forward on its arm keeping its orientation. */
function plugDoorAnim(side: number, z0: number, channel: (c: AnimContext) => number) {
  const tmp = new Float64Array(16);
  return (c: AnimContext, out: M4) => {
    const t = Math.min(1, Math.max(0, channel(c)));
    const a = seq(t, 0.0, 0.2), sw = seq(t, 0.2, 1.0);
    const R = 0.52, ang = sw * 162 * DEG;
    // arm hinge at the forward frame; door centre starts R aft of it
    const dx = side * (0.1 * a + R * Math.sin(ang)), dz = R * Math.cos(ang) - R;
    mTranslation(out, dx, 0.04 * a - 0.02 * sw, dz);
    void tmp; void z0;
  };
}

function wireAnimation(parts: PartDef[], P: Parts, o: BuildOut) {
  const set = (i: number, h: SurfaceHinge | { pivot: V3; axis: V3 }, animate: PartDef['animate']) => { parts[i].pivot = [...h.pivot] as V3; parts[i].axis = [...h.axis] as V3; parts[i].animate = animate; };
  const H = o.hinges;
  set(P.aileronR, H.aileronR, hingeAnim((c) => c.state.aileronRight));
  set(P.aileronL, H.aileronL, hingeAnim((c) => c.state.aileronLeft));
  const flapA = (c: AnimContext) => sched(FLAP_DEG, c.state.flaps) * DEG;
  const flapT = (k: number) => (c: AnimContext) => k * Math.pow(sched(FLAP_DEG, c.state.flaps) / 40, 0.6);
  set(P.flapInR, H.flapInR, hingeSlideAnim(flapA, H.flapInR.aft, flapT(0.85)));
  set(P.flapInL, H.flapInL, hingeSlideAnim(flapA, H.flapInL.aft, flapT(0.85)));
  set(P.flapOutR, H.flapOutR, hingeSlideAnim(flapA, H.flapOutR.aft, flapT(0.7)));
  set(P.flapOutL, H.flapOutL, hingeSlideAnim(flapA, H.flapOutL.aft, flapT(0.7)));
  // slats: LE down + forward/down along the tracks
  for (const [i, h] of [[P.slatInR, H.slatInR], [P.slatOutR, H.slatOutR], [P.slatInL, H.slatInL], [P.slatOutL, H.slatOutL]] as [number, SurfaceHinge][]) {
    const fwd = norm([-h.aft[0], -h.aft[1] - 0.45, -h.aft[2]]);
    set(i, h, hingeSlideAnim((c) => -sched(SLAT_DEG, c.state.flaps) * DEG, fwd, (c) => (sched(SLAT_DEG, c.state.flaps) / 27) * 0.42));
  }
  // spoilers: speed brake / ground spoilers on all panels, roll assist on the outer panels
  const spIn = (c: AnimContext) => -Math.min(50, c.state.speedBrake * 40) * DEG;
  const spOut = (ail: (c: AnimContext) => number) => (c: AnimContext) => -Math.min(50 * DEG, c.state.speedBrake * 40 * DEG + Math.max(0, -ail(c)) * 1.6);
  set(P.spoilerInR, H.spoilerInR, hingeAnim(spIn));
  set(P.spoilerInL, H.spoilerInL, hingeAnim(spIn));
  set(P.spoilerOutR, H.spoilerOutR, hingeAnim(spOut((c) => c.state.aileronRight)));
  set(P.spoilerOutL, H.spoilerOutL, hingeAnim(spOut((c) => c.state.aileronLeft)));
  // trimmable horizontal stabiliser (THS) + elevators
  const ths = (c: AnimContext) => -(c.state.controls?.trim ?? 0) * 4 * DEG;
  set(P.stabR, { pivot: o.stabPivot, axis: [1, 0, 0] }, hingeAnim(ths));
  set(P.stabL, mirrorPivot(o.stabPivot, [1, 0, 0]), hingeAnim(ths));
  set(P.elevR, H.elevatorR, hingeAnim((c) => -c.state.elevator));
  set(P.elevL, H.elevatorL, hingeAnim((c) => -c.state.elevator));
  set(P.rudder, H.rudder, hingeAnim((c) => c.state.rudder));
  // fans: smoothed visual rate (N1 + windmilling), integrated per instance. The real fan (~520 rad/s at N1 100 %)
  // would alias; the visual rate is capped so the spinner spiral turns smoothly, and the blades (own part) fade out
  // (dithered visibility) once their per-frame step approaches the blade pitch, leaving the static fan disc.
  for (const [i, ib, sx, key] of [[P.fanR, P.fanBladesR, 1, 'a320FanR'], [P.fanL, P.fanBladesL, -1, 'a320FanL']] as [number, number, number, string][]) {
    parts[i].pivot = [sx * ENG.x, ENG.y, 0]; parts[i].axis = [0, 0, -1];
    parts[i].animate = (c, out, p) => {
      const s = c.state, n1 = Number.isFinite(s.engineN) ? Math.max(0, s.engineN) : 0;
      const wind = s.engineRunning ? 0 : Math.min(9, Math.max(0, Number.isFinite(s.tas) ? s.tas : 0) * 0.09);
      const target = Math.min(FAN_VISUAL_MAX, n1 * 520 + wind);
      const dt = Math.min(0.1, Math.max(0, c.dt));
      const w = c.smooth[key + 'w'] ?? 0;
      const rate = (c.smooth[key + 'w'] = w + (target - w) * Math.min(1, dt * 1.5));
      const a = (c.smooth[key] = ((c.smooth[key] ?? 0) + rate * dt) % (Math.PI * 2));
      mHinge(out, p.pivot, p.axis, a);
    };
    parts[ib].visibility = (c) => 1 - seq((c.smooth[key + 'w'] ?? 0) * Math.max(1 / 120, Math.min(0.1, c.dt)), FAN_FADE[0], FAN_FADE[1]);
  }
  // doors
  const ch = (k: string, def = 0) => (c: AnimContext) => c.smooth[k] ?? def;
  for (const [i, side, z, f] of [
    [P.door1L, -1, Z_DOOR1, (c: AnimContext) => c.doorOpen], [P.door1R, 1, Z_DOOR1, ch('a320Door1R')],
    [P.door4L, -1, Z_DOOR4, ch('a320Door4L')], [P.door4R, 1, Z_DOOR4, ch('a320Door4R')],
  ] as [number, number, number, (c: AnimContext) => number][]) {
    parts[i].pivot = [side * 1.95, FLOOR + 0.9, z - 0.45]; parts[i].axis = [0, 1, 0];
    parts[i].animate = plugDoorAnim(side, z, f);
  }
  // overwing hatches are removed (hidden) when opened
  for (const [i, k] of [[P.exitL, 'a320ExitL'], [P.exitR, 'a320ExitR']] as [number, string][]) {
    parts[i].pivot = [i === P.exitL ? -1.96 : 1.96, EXIT.y0, Z_EXITS[0]];
    parts[i].animate = slideAnim((c) => seq(c.smooth[k] ?? 0, 0, 0.5) * 0.15);
    parts[i].axis = [i === P.exitL ? -1 : 1, 0, 0];
    parts[i].visibility = (c) => ((c.smooth[k] ?? 0) > 0.5 ? 0 : 1);
  }
  // stairs: rest pose = deployed, folded up against the fuselage when stowed; only shown on the ground with door 1L open
  parts[P.stairs].pivot = [STAIRS.topX, FLOOR, Z_DOOR1]; parts[P.stairs].axis = [0, 0, 1];
  parts[P.stairs].animate = hingeAnim((c) => (1 - seq(c.doorOpen, 0.45, 1)) * (90 - STAIRS.angle) * DEG);
  parts[P.stairs].visibility = (c) => (c.state.onGround && c.doorOpen > 0.3 && !c.state.crashed ? 1 : 0);
  // cockpit door (opens into the flight deck), cabin mood light, passengers
  parts[P.cockpitDoor].pivot = [0.375, FLOOR, -13.6]; parts[P.cockpitDoor].axis = [0, 1, 0];
  parts[P.cockpitDoor].animate = hingeAnim((c) => -(c.smooth.a320CockpitDoor ?? 1) * 100 * DEG);
  // day cove light is static geometry; the night strip encloses it and covers it when shown
  // cabin mood: explicit channel, else follows the ambient darkness (night cruise lighting after dusk)
  parts[P.lightNight].visibility = (c) => ((c.smooth.a320CabinMood ?? c.night ?? 0) >= 0.5 && !c.state.crashed ? 1 : 0);
  parts[P.pax].visibility = (c) => ((c.smooth.a320HidePax ?? 0) > 0.5 ? 0 : 1);
}

// ---------------------------------------------------------------- livery
const EXIT_DZ = Z_EXITS[1] - Z_EXITS[0];
/** Exit marking canvas: rects [x, y, w, h] in metres from the top-left (canvas spans the decal), 5 cm red band just
 *  outside each door gap, small black instruction text with an arrow next to the handle. Transparent elsewhere. */
function exitMark(ctx: CanvasRenderingContext2D, w: number, h: number, rects: [number, number, number, number][], label: string, door: boolean) {
  ctx.clearRect(0, 0, w, h);
  const k = 250, band = 0.05 * k, gap = 0.012 * k;
  ctx.fillStyle = '#b3141b';
  for (const [x, y, rw, rh] of rects) {
    const x0 = x * k - gap - band, y0 = y * k - gap - band, ww = rw * k + 2 * (gap + band), hh = rh * k + 2 * (gap + band);
    ctx.fillRect(x0, y0, ww, band); ctx.fillRect(x0, y0 + hh - band, ww, band);
    ctx.fillRect(x0, y0, band, hh); ctx.fillRect(x0 + ww - band, y0, band, hh);
  }
  ctx.fillStyle = '#1c1c1f';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const [x, y, rw, rh] of rects) {
    // ≈ 3.5 cm lettering at the handle (door: aft upper third; overwing: top)
    ctx.font = `bold ${Math.round(0.035 * k)}px Helvetica, Arial, sans-serif`;
    const cx = (x + rw / 2) * k, cy = (y + (door ? rh * 0.42 : 0.12)) * k;
    ctx.fillText(label, cx, cy);
    ctx.font = `${Math.round(0.022 * k)}px Helvetica, Arial, sans-serif`;
    ctx.fillText(door ? 'LIFT HANDLE' : 'PULL', cx, cy + 0.04 * k);
    ctx.beginPath(); ctx.moveTo(cx - 0.03 * k, cy + 0.08 * k); ctx.lineTo(cx + 0.03 * k, cy + 0.08 * k); ctx.lineTo(cx, cy + 0.065 * k); ctx.closePath();
    ctx.fill();
  }
}

const DEFAULT_LIVERY = (): Livery => {
  const paint: PaintRegion[] = [
    { group: 1, color: BELLY, shape: { type: 'below', curve: [-1.42, 0, 0, 0], zMin: -15.5, zMax: 13.5 }, soft: 0.01 },
    { group: 4, color: SWISS_RED, shape: { type: 'box', min: [-5, -5, -30], max: [5, 20, 30] } },
    { group: 5, color: SWISS_RED, shape: { type: 'box', min: [-30, -10, -30], max: [30, 10, -1.25] } },
    { group: 5, color: [0.75, 0.75, 0.76], roughness: 0.4, shape: { type: 'box', min: [-30, -10, -1.25], max: [30, 10, 30] } },
    { group: 2, color: WING_GREY, shape: { type: 'box', min: [-30, -10, -30], max: [30, 10, 30] } },
    { group: 3, color: WING_GREY, shape: { type: 'box', min: [-30, -10, -30], max: [30, 10, 30] } },
    { group: 6, color: BELLY, shape: { type: 'box', min: [-30, -10, -30], max: [30, 10, 30] } },
    // red fin root band continuing onto the tail cone top
    { group: 1, color: SWISS_RED, shape: { type: 'above', curve: [1.25, 0, 0, 0], zMin: 12.8, zMax: 21 }, soft: 0.01 },
  ];
  return {
    name: 'Alpenflug (fictional) HB-JFS', paint, decals: [], stains: [], weathering: 0.3,
    panelLines: { spacingU: 1.05, spacingV: 0.533, width: 0.003, strength: 0.27, rivetSpacing: 0.04 },
    atlas: [
      { key: 'title', kind: 'text', width: 1000, height: 150, text: 'ALPENFLUG', color: '#c4161c', font: 'bold 128px Helvetica, Arial, sans-serif' },
      { key: 'reg', kind: 'text', width: 480, height: 110, text: 'HB-JFS', color: '#202024', font: 'bold 92px Helvetica, Arial, sans-serif' },
      { key: 'regWing', kind: 'text', width: 480, height: 110, text: 'HB-JFS', color: '#202024', font: 'bold 92px Helvetica, Arial, sans-serif' },
      { key: 'flag', kind: 'swissRoundel', width: 96, height: 96 },
      // exit markings (CS 25.811(f): 5 cm contrasting band around each exit) with the handle instructions; 250 px/m
      { key: 'doorMark', kind: 'custom', width: 236, height: 490, draw: (ctx, w, h) => exitMark(ctx, w, h, [[0.07, 0.07, 0.8, 1.82]], 'TO OPEN', true) },
      { key: 'exitMark', kind: 'custom', width: Math.round((0.65 + EXIT_DZ) * 250), height: 290, draw: (ctx, w, h) => exitMark(ctx, w, h, [[0.07, 0.07, 0.51, 1.02], [0.07 + EXIT_DZ, 0.07, 0.51, 1.02]], 'EXIT', false) },
      {
        key: 'cross', kind: 'custom', width: 256, height: 256,
        draw: (ctx, w, h) => { ctx.clearRect(0, 0, w, h); ctx.fillStyle = '#ffffff'; const a = w * 0.2, l = w * 0.62; ctx.fillRect((w - a) / 2, (h - l) / 2, a, l); ctx.fillRect((w - l) / 2, (h - a) / 2, l, a); },
      },
    ],
  };
};

// ---------------------------------------------------------------- assembly
/** Raw builders (validation tools / tests). */
export function a320Builders(detail = 1) {
  const { P } = makeParts();
  return { ...buildMeshes(detail, P), P };
}

export function buildA320(): AircraftModel {
  const { pl, P } = makeParts();
  const parts = pl.parts;
  const lod0 = buildMeshes(1, P);
  const lod1 = buildMeshes(0.45, P);
  wireAnimation(parts, P, lod0);
  const G = A320_GEOMETRY;

  // ---- gear: doors open 0–15 %, legs swing 15–85 %, doors close 85–100 %
  const retract = (c: AnimContext) => 1 - seq(c.state.gear, 0.15, 0.85);
  const doorOpen = (c: AnimContext) => seq(c.state.gear, 0.0, 0.15) * (1 - seq(c.state.gear, 0.85, 1.0));
  for (const [leg, slider, wheelP, sx, gi] of [[P.mainLegR, P.mainSliderR, P.mainWheelR, 1, 2], [P.mainLegL, P.mainSliderL, P.mainWheelL, -1, 1]] as [number, number, number, number, number][]) {
    const m = sx > 0 ? { pivot: [MAIN.x, MAIN.pivotY, MAIN.z] as V3, axis: [0, 0, 1] as V3 } : mirrorPivot([MAIN.x, MAIN.pivotY, MAIN.z], [0, 0, 1]);
    parts[leg].pivot = m.pivot; parts[leg].axis = m.axis;
    parts[leg].animate = hingeAnim((c) => -retract(c) * 90 * DEG);
    const axle: V3 = [sx * MAIN.x, GROUND_MAIN + MAIN.r, MAIN.z];
    parts[slider].pivot = axle; parts[slider].axis = [0, 1, 0];
    parts[slider].animate = slideAnim((c) => (c.state.gearCompression?.[gi] ?? 0) * MAIN.travel);
    parts[wheelP].pivot = axle; parts[wheelP].axis = [1, 0, 0];
    parts[wheelP].animate = hingeAnim((c) => -(c.state.wheelRotation?.[gi] ?? 0));
  }
  for (const [door, sx] of [[P.mainDoorR, 1], [P.mainDoorL, -1]] as [number, number][]) {
    const hp: V3 = [0.35, -2.36, 1.15];
    const m = sx > 0 ? { pivot: hp, axis: [0, 0, 1] as V3 } : mirrorPivot(hp, [0, 0, 1]);
    parts[door].pivot = m.pivot; parts[door].axis = m.axis;
    parts[door].animate = hingeAnim((c) => -doorOpen(c) * 80 * DEG);
  }
  const nPivot: V3 = [0, NOSE.pivotY, NOSE.z], nAxle: V3 = [0, GROUND_NOSE + NOSE.r, NOSE.z];
  parts[P.noseLeg].pivot = nPivot; parts[P.noseLeg].axis = [1, 0, 0];
  parts[P.noseLeg].animate = hingeAnim((c) => retract(c) * 92 * DEG);
  // nose slider: steering about the vertical strut axis, then compression along it (the two commute)
  parts[P.noseSlider].pivot = nAxle; parts[P.noseSlider].axis = [0, 1, 0];
  {
    const tmp = new Float64Array(16);
    parts[P.noseSlider].animate = (c, out, p) => {
      mHinge(out, p.pivot, p.axis, -(c.state.steering ?? 0) * (1 - retract(c)));
      const dS = (c.state.gearCompression?.[0] ?? 0) * NOSE.travel;
      mMul(out, mTranslation(tmp, 0, dS, 0), out);
    };
  }
  parts[P.noseWheel].pivot = nAxle; parts[P.noseWheel].axis = [1, 0, 0];
  parts[P.noseWheel].animate = hingeAnim((c) => -(c.state.wheelRotation?.[0] ?? 0));
  for (const [door, sx] of [[P.noseDoorR, 1], [P.noseDoorL, -1]] as [number, number][]) {
    parts[door].pivot = [0.36 * sx, bottomAt(-12.95, 0.36), -12.95];
    parts[door].axis = sx > 0 ? [0, 0, 1] : [0, 0, -1];
    parts[door].animate = hingeAnim((c) => doorOpen(c) * 85 * DEG);
  }
  // ---- pilot heads (look around)
  const headAnim = (key: string) => {
    const tmp = new Float64Array(16);
    return (c: AnimContext, out: M4, p: PartDef) => {
      const s = c.state, k = Math.min(1, c.dt * 2.5);
      const yawT = -(s.controls?.roll ?? 0) * 0.3 + 0.25 * Math.sin(c.time * 0.17 + key.length) * Math.sin(c.time * 0.05);
      const pitT = (s.onGround ? -0.05 : 0.02) + 0.05 * Math.sin(c.time * 0.11 + key.length);
      const yaw = (c.smooth[key + 'y'] = (c.smooth[key + 'y'] ?? 0) + (yawT - (c.smooth[key + 'y'] ?? 0)) * k);
      const pit = (c.smooth[key + 'p'] = (c.smooth[key + 'p'] ?? 0) + (pitT - (c.smooth[key + 'p'] ?? 0)) * k);
      mHinge(out, p.pivot, [0, 1, 0], yaw);
      mMul(out, out, mHinge(tmp, p.pivot, [1, 0, 0], pit));
    };
  };
  parts[P.capHead].pivot = lod0.heads.captain; parts[P.capHead].animate = headAnim('a320cap');
  parts[P.foHead].pivot = lod0.heads.fo; parts[P.foHead].animate = headAnim('a320fo');
  finalizeParts(parts, lod0.b);

  // ---- lights
  const tipR = lod0.wingPoint(17.08, 0.1, 'upper'), tipL: V3 = [-tipR[0], tipR[1], tipR[2]];
  const tipTE = lod0.wingPoint(17.08, 0.97, 'upper');
  const stabTip = (sx: number): V3 => [sx * 3.2, 0.6 + 3.2 * Math.tan(6 * DEG) + 0.12, 17.6];
  const tailY = section(Z_TAIL).top - 0.08;
  const llR = lod0.wingPoint(3.3, 0.1, 'lower');
  const lights: LightDef[] = [
    // nav: left RED, right GREEN (forward sectors 0…110° to each side), tail WHITE (aft 140°)
    { name: 'navLeft', type: 'nav', position: [tipL[0] - 0.08, tipL[1] - 0.05, tipL[2] + 0.1], part: P.wingOuterL, color: [...NAV_RED] as RGB, intensity: 200, size: 0.12, direction: norm([-Math.sin(55 * DEG), 0, -Math.cos(55 * DEG)]), sectorDeg: 55, pattern: 'steady' },
    { name: 'navRight', type: 'nav', position: [tipR[0] + 0.08, tipR[1] - 0.05, tipR[2] + 0.1], part: P.wingOuterR, color: [...NAV_GREEN] as RGB, intensity: 200, size: 0.12, direction: norm([Math.sin(55 * DEG), 0, -Math.cos(55 * DEG)]), sectorDeg: 55, pattern: 'steady' },
    { name: 'navTail', type: 'nav', position: [0, tailY, Z_TAIL + 0.02], part: P.tailCone, color: [...NAV_WHITE] as RGB, intensity: 150, size: 0.1, direction: [0, 0, 1], sectorDeg: 70, pattern: 'steady' },
    // strobes WHITE (wingtip trailing edges, tail cone), beacons RED (fuselage top / belly)
    { name: 'strobeLeft', type: 'strobe', position: [-tipTE[0] - 0.08, tipTE[1] - 0.05, tipTE[2]], part: P.wingOuterL, color: [...STROBE_WHITE] as RGB, intensity: 2000, size: 0.16, pattern: 'double', period: 1.0, phase: 0 },
    { name: 'strobeRight', type: 'strobe', position: [tipTE[0] + 0.08, tipTE[1] - 0.05, tipTE[2]], part: P.wingOuterR, color: [...STROBE_WHITE] as RGB, intensity: 2000, size: 0.16, pattern: 'double', period: 1.0, phase: 0 },
    { name: 'strobeTail', type: 'strobe', position: [0, tailY - 0.12, Z_TAIL + 0.03], part: P.tailCone, color: [...STROBE_WHITE] as RGB, intensity: 1600, size: 0.14, pattern: 'strobe', period: 1.0, phase: 0.5 },
    { name: 'beaconTop', type: 'beacon', position: [0, surf(-2.6, 0)[1] + 0.08, -2.6], part: P.fusCentre, color: [...BEACON_RED] as RGB, intensity: 600, size: 0.12, pattern: 'beacon', period: 1.0, phase: 0 },
    { name: 'beaconBottom', type: 'beacon', position: [0, bottomAt(-5.6, 0) - 0.08, -5.6], part: P.fusFwd, color: [...BEACON_RED] as RGB, intensity: 600, size: 0.12, pattern: 'beacon', period: 1.0, phase: 0.5 },
    { name: 'landingLeft', type: 'landing', position: [-llR[0], llR[1] - 0.04, llR[2]], part: P.wingInnerL, color: [1, 0.95, 0.85], intensity: 1800, size: 0.12, direction: norm([0, -Math.tan(7 * DEG), -1]), sectorDeg: 75, coneDeg: 8, coneLength: 70, pattern: 'steady' },
    { name: 'landingRight', type: 'landing', position: [llR[0], llR[1] - 0.04, llR[2]], part: P.wingInnerR, color: [1, 0.95, 0.85], intensity: 1800, size: 0.12, direction: norm([0, -Math.tan(7 * DEG), -1]), sectorDeg: 75, coneDeg: 8, coneLength: 70, pattern: 'steady' },
    { name: 'taxi', type: 'taxi', position: [0, GROUND_NOSE + NOSE.r + 0.57, NOSE.z - 0.16], part: P.noseSlider, color: [1, 0.93, 0.82], intensity: 1100, size: 0.1, direction: norm([0, -0.12, -1]), sectorDeg: 75, coneDeg: 14, coneLength: 35, pattern: 'steady' },
    { name: 'turnoffLeft', type: 'taxi', position: [-0.1, GROUND_NOSE + NOSE.r + 0.74, NOSE.z - 0.13], part: P.noseSlider, color: [1, 0.93, 0.82], intensity: 700, size: 0.07, direction: norm([-0.5, -0.1, -0.86]), sectorDeg: 60, coneDeg: 18, coneLength: 20, pattern: 'steady' },
    { name: 'turnoffRight', type: 'taxi', position: [0.1, GROUND_NOSE + NOSE.r + 0.74, NOSE.z - 0.13], part: P.noseSlider, color: [1, 0.93, 0.82], intensity: 700, size: 0.07, direction: norm([0.5, -0.1, -0.86]), sectorDeg: 60, coneDeg: 18, coneLength: 20, pattern: 'steady' },
    { name: 'logoLeft', type: 'logo', position: stabTip(-1), part: P.stabL, color: [1, 0.95, 0.85], intensity: 260, size: 0.08, direction: norm([3.2, 1.6, -0.6]), sectorDeg: 60, pattern: 'steady' },
    { name: 'logoRight', type: 'logo', position: stabTip(1), part: P.stabR, color: [1, 0.95, 0.85], intensity: 260, size: 0.08, direction: norm([-3.2, 1.6, -0.6]), sectorDeg: 60, pattern: 'steady' },
    { name: 'wingInspLeft', type: 'formation', position: [-halfWidthAt(-5.0, -0.05) - 0.02, -0.05, -5.0], part: P.fusCentre, color: [1, 0.97, 0.9], intensity: 120, size: 0.05, direction: norm([-0.9, -0.15, 0.4]), sectorDeg: 50, pattern: 'steady' },
    { name: 'wingInspRight', type: 'formation', position: [halfWidthAt(-5.0, -0.05) + 0.02, -0.05, -5.0], part: P.fusCentre, color: [1, 0.97, 0.9], intensity: 120, size: 0.05, direction: norm([0.9, -0.15, 0.4]), sectorDeg: 50, pattern: 'steady' },
  ];

  // ---- livery decals (≤ 16), stains (≤ 8), occluders (≤ 8)
  const livery = DEFAULT_LIVERY();
  const up: V3 = [0, 1, 0];
  const side = (z: number, y: number): V3 => [halfWidthAt(z, y), y, z];
  const finS = 0.42, finLE = 13.2 + 6.69 * finS * Math.tan(34 * DEG), finCh = 5.9 + (1.9 - 5.9) * finS;
  const finC: V3 = [0.15, 1.0 + 6.69 * finS, finLE + finCh * 0.45];
  const decals: DecalDef[] = [
    { source: 'title', center: side(-6.6, 1.05), right: [0, 0, -1], up, width: 6.2, height: 0.93, depth: 0.3, group: 1 },
    { source: 'reg', center: side(10.6, 0.98), right: [0, 0, -1], up, width: 1.75, height: 0.4, depth: 0.3, group: 1 },
    { source: 'flag', center: side(-10.95, 1.42), right: [0, 0, -1], up, width: 0.42, height: 0.42, depth: 0.3, group: 1 },
    { source: 'cross', center: finC, right: [0, 0, -1], up, width: 2.3, height: 2.3, depth: 0.4, group: 4 },
    // exit markings (decal is 0.94 × 1.96 m / (0.65 + exit spacing) × 1.16 m, centred on the door / overwing pair)
    { source: 'doorMark', center: side(Z_DOOR1, FLOOR + 0.93), right: [0, 0, -1], up, width: 0.944, height: 1.96, depth: 0.15, group: 1 },
    { source: 'doorMark', center: side(Z_DOOR4, FLOOR + 0.93), right: [0, 0, -1], up, width: 0.944, height: 1.96, depth: 0.15, group: 1 },
    { source: 'exitMark', center: side((Z_EXITS[0] + Z_EXITS[1]) / 2, (EXIT.y0 + EXIT.y1) / 2), right: [0, 0, -1], up, width: Math.round((0.65 + EXIT_DZ) * 250) / 250, height: 1.16, depth: 0.15, group: 1 },
  ];
  const wl = lod0.wingPoint(-10.5, 0.45, 'lower');
  livery.decals = [...decals, ...decals.map(mirrorDecal), { source: 'regWing', center: wl, right: [-1, 0, 0], up: [0, 0, -1], width: 3.6, height: 0.82, depth: 0.3, group: 2 }];
  const wingLow = (x: number, z: number) => { const ch = chordAt(x), le = lod0.wingPoint(x, 0, 'lower')[2]; return lod0.wingPoint(x, Math.max(0, Math.min(1, (z - le) / ch)), 'lower'); };
  const pyAft = wingLow(ENG.x, ENG.zInlet + 4.2);
  const stains: Stain[] = [
    // core exhaust soot on the core cowl / plug and the APU exhaust
    { start: [ENG.x, ENG.y - 0.2, ENG.zInlet + 3.1], dir: [0, 0.05, 1], length: 1.4, radius: 0.35, strength: 0.4, mirrorX: true },
    { start: [0, section(Z_TAIL).yw, Z_TAIL - 1.6], dir: [0, 0.05, 1], length: 1.6, radius: 0.35, strength: 0.45 },
    // exhaust soot on the pylon aft fairing and the wing underside / flap behind the engine
    { start: [ENG.x, pyAft[1] - 0.12, pyAft[2] - 0.4], dir: [0, 0.12, 1], length: 2.4, radius: 0.42, strength: 0.32, mirrorX: true, color: SOOT, roughness: 0.75 },
    // flap-track canoe grime
    { start: [8.2, lod0.wingPoint(8.2, 0.8, 'lower')[1] - 0.25, lod0.wingPoint(8.2, 0.8, 'lower')[2]], dir: [0, 0.02, 1], length: 1.6, radius: 0.16, strength: 0.35, mirrorX: true },
    // hydraulic / oil streaks aft of the main gear bays and the nose gear bay (glossy brown)
    { start: [1.05, bottomAt(2.0, 1.05) + 0.02, 1.9], dir: [0.05, 0.03, 1], length: 2.6, radius: 0.13, strength: 0.4, mirrorX: true, color: OIL, roughness: 0.22 },
    { start: [0, bottomAt(-11.2, 0) + 0.02, -11.2], dir: [0, 0.03, 1], length: 2.2, radius: 0.11, strength: 0.35, color: OIL, roughness: 0.22 },
    // belly grime along the drain masts / wing box
    { start: [0, -2.3, -3.0], dir: [0, 0, 1], length: 7, radius: 0.9, strength: 0.12 },
    { start: [0, bottomAt(-5.2, 0), -5.2], dir: [0, 0.02, 1], length: 3.2, radius: 0.18, strength: 0.22, color: OIL, roughness: 0.3 },
  ];
  livery.stains = stains;
  // analytic AO: wing root / belly fairing junction, gear bays, pylon–wing junction, intake
  const occluders: Occluder[] = [
    { center: [1.95, -1.25, -0.6], radii: [0.55, 0.55, 3.4], strength: 0.42, mirrorX: true },
    { center: [1.55, -1.75, -0.4], radii: [0.6, 0.45, 2.6], strength: 0.3, mirrorX: true },
    { center: [1.35, -2.0, 1.15], radii: [1.15, 0.45, 0.95], strength: 0.55, mirrorX: true },
    { center: [MAIN.x, -1.45, MAIN.z], radii: [0.45, 0.4, 0.6], strength: 0.4, mirrorX: true },
    { center: [0, -1.95, -12.75], radii: [0.42, 0.32, 1.25], strength: 0.55 },
    { center: [ENG.x, wingLow(ENG.x, 0)[1] - 0.05, 0.0], radii: [0.45, 0.32, 2.2], strength: 0.4, mirrorX: true },
    { center: [ENG.x, ENG.y, ENG.zInlet + 0.95], radii: [0.88, 0.88, 0.75], strength: 0.45, mirrorX: true },
    // horizontal stabiliser root, fin root on the tail cone, pylon / wing upper junction, nose gear doors
    { center: [1.55, 0.72, 17.2], radii: [0.4, 0.3, 1.9], strength: 0.35, mirrorX: true },
    { center: [0, section(15.6).top + 0.05, 15.6], radii: [0.42, 0.32, 2.6], strength: 0.3 },
    { center: [ENG.x, wingLow(ENG.x, 0.4)[1] + 0.05, -0.6], radii: [0.4, 0.3, 1.6], strength: 0.25, mirrorX: true },
    { center: [0, -1.95, -10.2], radii: [0.3, 0.25, 0.9], strength: 0.4 },
  ];
  livery.occluders = occluders;
  livery.clearcoat = 0.7;
  livery.panelLines = { ...livery.panelLines, variation: 0.35 };

  // ---- mesh data
  const L0 = { mesh: lod0.b.build(), glass: lod0.glass.build(), minPixels: 260 };
  const L1 = { mesh: lod1.b.build(), glass: lod1.glass.build(), minPixels: 0 };
  const bounds = L0.mesh.bounds;
  const radius = Math.max(...[0, 1, 2].map((k) => Math.max(Math.abs(bounds.min[k]), Math.abs(bounds.max[k])))) * 1.02;
  const pilotParts = (tag: string) => parts.map((p, i) => (p.tags?.includes(tag) ? i : -1)).filter((i) => i >= 0);
  const eye = (h: V3): V3 => [h[0], h[1] + 0.12, h[2] - 0.1];
  const exitWing = (sx: number, z: number): V3 => { const x = 2.45; const c = (z - lod0.wingPoint(x, 0, 'upper')[2]) / chordAt(x); const p = lod0.wingPoint(sx * x, c, 'upper'); return [p[0], p[1], z]; };
  const allSeats = ['captain', 'firstOfficer', ...lod0.paxSeats.map((s) => s.name)];
  return {
    id: 'a320',
    name: 'Airbus A320-200',
    parts,
    lods: [L0, L1],
    lightsOnlyPixels: 3,
    lights,
    anchors: {
      exhausts: [-1, 1].map((sx) => ({ name: sx < 0 ? 'exhaustL' : 'exhaustR', position: [sx * ENG.x, ENG.y, ENG.zInlet + 4.2] as V3, direction: [0, 0, 1] as V3, radius: 0.4, kind: 'turboprop' as const, part: sx < 0 ? P.engineL : P.engineR, length: 4 })),
      props: [],
      wheels: [
        { name: 'nose', contact: G.wheels[0], radius: NOSE.r, part: P.noseSlider },
        { name: 'left', contact: G.wheels[1], radius: MAIN.r, part: P.mainSliderL },
        { name: 'right', contact: G.wheels[2], radius: MAIN.r, part: P.mainSliderR },
      ],
      wingtips: [{ position: [tipL[0] - 0.05, tipL[1], tipTE[2]], part: P.wingOuterL }, { position: [tipR[0] + 0.05, tipR[1], tipTE[2]], part: P.wingOuterR }],
      flapEdges: [{ position: lod0.wingPoint(-12.4, 1.0, 'upper'), part: P.flapOutL }, { position: lod0.wingPoint(12.4, 1.0, 'upper'), part: P.flapOutR }],
      contrails: [-1, 1].map((sx) => ({ position: [sx * ENG.x, ENG.y, ENG.zInlet + 4.7] as V3, part: sx < 0 ? P.engineL : P.engineR })),
    },
    livery,
    walk: {
      surfaces: lod0.walk,
      exits: [
        { name: 'door1L', position: [STAIRS.landingX + 0.2, FLOOR, Z_DOOR1], outward: [-1, 0, 0], part: P.door1L, channel: 'door', seats: allSeats },
        { name: 'overwingL', position: exitWing(-1, Z_EXITS[0]), outward: [-1, 0, 0], part: P.exitL, channel: 'door', seats: [] },
        { name: 'overwingR', position: exitWing(1, Z_EXITS[0]), outward: [1, 0, 0], part: P.exitR, channel: 'door', seats: [] },
        { name: 'door4L', position: [-halfWidthAt(Z_DOOR4, FLOOR) + 0.1, FLOOR, Z_DOOR4], outward: [-1, 0, 0], part: P.door4L, channel: 'door', seats: [] },
      ],
      seats: [
        { name: 'captain', eye: eye(lod0.heads.captain), seat: [...FLIGHT_DECK.captainHip] as V3, exit: 'door1L', pilotParts: pilotParts('seat:captain') },
        { name: 'firstOfficer', eye: eye(lod0.heads.fo), seat: [...FLIGHT_DECK.foHip] as V3, exit: 'door1L', pilotParts: pilotParts('seat:firstOfficer') },
        ...lod0.paxSeats.map((s) => ({ name: s.name, eye: [s.hip[0], s.hip[1] + 0.7, s.hip[2] - 0.06] as V3, seat: s.hip, exit: 'door1L', pilotParts: [] as number[] })),
      ],
    },
    interiorVolume: { center: [0, 0.3, -0.3], radii: [1.95, 1.65, 17.0] },
    // passenger cabin: warm cabin light + AO for the lining, furnishing, seats and carpet (shader)
    // passenger cabin aft of the flight-deck wall (the flight deck has its own flood / panel lighting)
    cabin: {
      zMin: Z_FD_WALL, zMax: Z_LINING1, floorY: FLOOR, centreY: 0, radius: section(0).hw - SKIN_T + 0.03, warmth: 0.55,
      windows: {
        first: WINDOWS[0], pitch: WIN.pitch, count: Math.round((WINDOWS[WINDOWS.length - 1] - WINDOWS[0]) / WIN.pitch) + 1,
        halfW: WIN.w / 2, y0: WIN.y0, y1: WIN.y1, corner: WIN_CORNER, skip: [...Z_EXITS], skipR: 0.38,
      },
    },
    bounds,
    radius,
  };
}

/** Register under 'a320' (wired by the lead: `registerA320()` next to the other registrations). */
export function registerA320() { registerAircraftModel('a320', buildA320); }

function norm(v: V3): V3 { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function lerp(a: V3, c: V3, t: number): V3 { return [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t]; }
void outwardAt; void SKIN_T;

/** Neutral AircraftState-like object for tests. */
export function a320RestState(): AircraftState {
  return {
    id: 'a320', position: new Float64Array(3), orientation: new Float64Array([0, 0, 0, 1]), velocity: new Float64Array(3), angularVelocity: new Float64Array(3), gForce: new Float64Array([0, 1, 0]),
    ias: 0, tas: 0, mach: 0, groundSpeed: 0, altitude: 0, agl: 0, verticalSpeed: 0, heading: 0, pitch: 0, roll: 0, aoa: 0, sideslip: 0,
    windAtAircraft: new Float64Array(3), airDensity: 1.225, throttle: 0, afterburner: 0, engineN: 0, propRpm: 0, thrust: 0, fuel: 12000, fuelFlow: 0, fuelCapacity: 19000, engineRunning: false,
    aileronLeft: 0, aileronRight: 0, elevator: 0, rudder: 0, flaps: 0, gear: 1, speedBrake: 0, gearCompression: [0, 0, 0], wheelRotation: [0, 0, 0], steering: 0,
    onGround: true, onWater: false, floatImmersion: 0, stalled: false, buffet: 0, overspeed: false, crashed: false, crash: null, occupied: true,
    controls: { pitch: 0, roll: 0, yaw: 0, throttle: 0, trim: 0, flaps: 0, gearDown: true, brake: 0, parkingBrake: false, speedBrake: 0, engineOn: false, navLights: true, landingLights: false, strobes: true, autopilot: false },
  };
}
