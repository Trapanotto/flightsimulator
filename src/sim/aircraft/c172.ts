// Cessna 172S Skyhawk SP (and the 172 on amphibious floats, see c172f.ts).
//
// Sources / assumptions:
//  - Cessna 172S POH (rev. 2004) Sec.1/2/5: MTOW 2550 lb (1157 kg), wing area 174 ft² (16.2 m²),
//    span 36 ft 1 in (11.0 m), IO-360-L2A 180 hp @ 2700 rpm, 75" fixed-pitch McCauley prop,
//    stall 53 KCAS flaps up / 48 KCAS flaps 30° (power off, 2550 lb), Vy 74 KIAS, ROC 730 fpm SL,
//    max speed 126 KTAS SL, Vne 163 KIAS, Vfe 110 (10°) / 85 KIAS, takeoff ground roll 960 ft,
//    usable fuel 53 gal (~145 kg avgas), flaps 0/10/20/30°, elevator 28° up / 23° down,
//    ailerons 20° up / 15° down, rudder ±17°.
//  - Inertias (kg m²) from the widely used JSBSim c172 model / Roskam: Ixx 1285 (roll),
//    Iyy 1825 (pitch), Izz 2667 (yaw) at ~1043 kg. Tail areas from the same: S_h 21.9 ft²,
//    S_v 16.5 ft², tail arm ~15.7 ft.
//  - CD0 ≈ 0.031 (gear incl.), Oswald e ≈ 0.75, NACA 2412 section.
//  - The POH's "VS0 40 KIAS" is an indicated value (large position error at high AoA); the
//    calibrated values above are used for validation.
import { CH_AILERON, CH_ELEVATOR, CH_FLAP, CH_RUDDER, finPanel, symmetricPanels, type Airfoil } from '../aero';
import type { AircraftDef, FloatDef, HullPoint, WheelDef } from '../defs';
import { DEG, finalize, KT } from './common';

const NACA2412: Airfoil = { alpha0: -2.1 * DEG, clmax: 1.8, clmin: -1.05, cd0: 0.0065, kcd: 0.007, clDmin: 0.2, cd90: 1.3, cm0: -0.045 };
const NACA0012: Airfoil = { alpha0: 0, clmax: 1.1, clmin: -1.1, cd0: 0.0075, kcd: 0.006, clDmin: 0, cd90: 1.25, cm0: 0 };

export function buildC172(floats: boolean): AircraftDef {
  const wing = symmetricPanels({
    name: 'wing', root: [0, 0.95, -0.05], semispan: 5.5, rootChord: 1.63, tipChord: 1.32, sweepQC: 0, dihedral: 1.73 * DEG,
    incRoot: 1.5 * DEG, incTip: -1.5 * DEG, strips: 3, airfoil: NACA2412, ar: 7.47, e: 0.75, isWing: true,
    controls: [
      { ch: CH_FLAP, eta0: 0.06, eta1: 0.55, cf: 0.33, gainL: 1, gainR: 1, kmax: 0.75, cdk: 0.28, cmk: -0.3 },
      { ch: CH_AILERON, eta0: 0.55, eta1: 0.98, cf: 0.18, gainL: 0.75, gainNegL: 1.0, gainR: -1.0, gainNegR: -0.75, kmax: 0.5, cdk: 0.1, cmk: -0.2 },
    ],
    propwash: (eta) => (eta < 0.34 ? 0.2 : 0),
  });
  const htail = symmetricPanels({
    name: 'htail', root: [0, 0.12, 4.55], semispan: 1.72, rootChord: 1.36, tipChord: 0.98, sweepQC: 4 * DEG, dihedral: 0,
    incRoot: -2.5 * DEG, incTip: -2.5 * DEG, strips: 2, airfoil: NACA0012, ar: 5.0, e: 0.8, inDownwash: true,
    controls: [{ ch: CH_ELEVATOR, eta0: 0.05, eta1: 1, cf: 0.42, gainL: -1, gainR: -1, kmax: 0.4, cdk: 0.1, cmk: -0.15 }],
    propwash: (eta) => (eta < 0.5 ? 0.7 : 0.15),
  });
  // the htail strips were scaled to S_h = 2.03 m²
  const fin = finPanel({
    name: 'fin', root: [0, 0.4, 4.55], semispan: 1.45, rootChord: 1.45, tipChord: 0.66, sweepQC: 32 * DEG, dihedral: 0,
    incRoot: 0, incTip: 0, strips: 2, airfoil: NACA0012, ar: 2.2, e: 0.75,
    controls: [{ ch: CH_RUDDER, eta0: 0, eta1: 1, cf: 0.4, kmax: 0.4, cdk: 0.1, cmk: 0 }],
    propwash: (eta) => (eta < 0.5 ? 0.6 : 0.2),
  }, 'C', 1);

  const yW = floats ? -0.75 : 0; // the seaplane sits on floats: wheels are in the floats
  const wheels: [WheelDef, WheelDef, WheelDef] = floats
    ? [
        { pos: [0, -2.02, -2.55], travel: 0.12, staticFrac: 0.45, zetaComp: 0.45, zetaExt: 0.9, radius: 0.15, steerMax: 0.35, brake: false, mu: 0.8, collapseSink: 4.0 },
        { pos: [-1.25, -2.02, 0.42], travel: 0.12, staticFrac: 0.45, zetaComp: 0.45, zetaExt: 0.9, radius: 0.18, steerMax: 0, brake: true, mu: 0.8, collapseSink: 4.0 },
        { pos: [1.25, -2.02, 0.42], travel: 0.12, staticFrac: 0.45, zetaComp: 0.45, zetaExt: 0.9, radius: 0.18, steerMax: 0, brake: true, mu: 0.8, collapseSink: 4.0 },
      ]
    : [
        { pos: [0, -1.33, -1.2], travel: 0.15, staticFrac: 0.45, zetaComp: 0.45, zetaExt: 0.9, radius: 0.16, steerMax: 0.3, brake: false, mu: 0.8, collapseSink: 4.2 },
        { pos: [-1.27, -1.3, 0.48], travel: 0.11, staticFrac: 0.45, zetaComp: 0.45, zetaExt: 0.9, radius: 0.19, steerMax: 0, brake: true, mu: 0.8, collapseSink: 4.5 },
        { pos: [1.27, -1.3, 0.48], travel: 0.11, staticFrac: 0.45, zetaComp: 0.45, zetaExt: 0.9, radius: 0.19, steerMax: 0, brake: true, mu: 0.8, collapseSink: 4.5 },
      ];
  const hull: HullPoint[] = [
    { pos: [0, -0.05 - 0.95, -2.05], kind: 'prop', crashSpeed: 3 },
    { pos: [0, -0.6, -1.6], kind: 'hull', crashSpeed: 4 },
    { pos: [0, -0.7, 0.2], kind: 'hull', crashSpeed: 4.5 },
    { pos: [0, -0.3, 4.3], kind: 'tail', crashSpeed: 4 },
    { pos: [-5.5, 1.0, 0.0], kind: 'tipL', crashSpeed: 3.5 },
    { pos: [5.5, 1.0, 0.0], kind: 'tipR', crashSpeed: 3.5 },
    { pos: [0, 1.3, -0.3], kind: 'hull', crashSpeed: 3 },
    { pos: [0, 1.95, 5.2], kind: 'hull', crashSpeed: 3 },
  ];
  const floatDefs: FloatDef[] | undefined = floats
    ? [-1.25, 1.25].map((x) => ({
        x,
        // bow rises, flat forebody to the step, afterbody rises ~7° behind a 12 cm step (Wipline 2350-like, 7.1 m)
        keel: [[-3.75, -1.2], [-2.9, -1.62], [-2.2, -1.75], [0.45, -1.75], [0.45, -1.63], [3.35, -1.28]] as [number, number][],
        stepZ: 0.45,
        beam: 0.66,
        deadrise: 22 * DEG,
        depth: 0.62,
        sections: 10,
      }))
    : undefined;

  const def: AircraftDef = {
    id: floats ? 'c172f' : 'c172',
    info: {
      id: floats ? 'c172f' : 'c172',
      name: floats ? 'Cessna 172 Amphibian' : 'Cessna 172S Skyhawk SP',
      vs: (floats ? 55 : 53) * KT,
      vs0: (floats ? 50 : 48) * KT,
      vy: (floats ? 72 : 74) * KT,
      vne: 163 * KT,
      vle: floats ? 110 * KT : 163 * KT,
      vfe: 85 * KT,
      vapp: (floats ? 70 : 65) * KT,
      vr: 51 * KT,
      maxG: 3.8,
      minG: -1.52,
      hasAfterburner: false,
      hasPropeller: true,
      retractableGear: floats,
      floats,
      eyePoint: [-0.25, 0.59, -0.38],
      wheels: [wheels[0].pos, wheels[1].pos, wheels[2].pos],
      span: 11.0,
      length: floats ? 9.8 : 8.28,
      height: floats ? 3.44 : 2.72,
    },
    massEmpty: floats ? 767 + 160 : 767,
    payload: floats ? 85 : 245,
    fuelMax: 145,
    fuelDefault: 145,
    inertia: [1825, 2667, 1285, 0],
    inertiaMass: 1043,
    sRef: 16.2,
    bRef: 11.0,
    cRef: 1.49,
    cd0Target: floats ? 0.046 : 0.0285,
    waveDrag: [[0.5, 0], [0.7, 0.01], [0.8, 0.04]],
    surfaces: [...wing, ...htail, ...fin],
    bodies: [{ pos: [0, 0, -0.9], frontalArea: 1.35, sideArea: 6.5, planArea: 5.0, cnK: 0.5 }],
    bodyCdA: 0,
    downwashK: 2 / (Math.PI * 7.47),
    tailArm: 4.6,
    gearCdA: floats ? 0.12 : 0.17,
    gearDragPos: [0, -1.0 + yW, 0],
    speedBrakeCdA: 0,
    speedBrakePos: [0, 0, 0],
    flapDetents: [0, 1 / 3, 2 / 3, 1],
    flapMax: 30 * DEG,
    flapRate: 3.5 * DEG,
    gearTime: floats ? 9 : 0,
    wheels,
    hull,
    floats: floatDefs,
    engine: {
      kind: 'piston', pRated: 134.2e3, rpmRated: 2700, rpmMax: 2800, propDiameter: 1.905,
      // landplane: McCauley 75" climb/cruise prop; seaplane: finer-pitch "seaplane" prop (more static rpm/thrust, less cruise speed)
      ct: floats ? [0.108, -0.03, -0.072] : [0.104, -0.02, -0.07], cp: floats ? [0.056, 0.004, -0.03] : [0.060, 0.004, -0.031], inertia: 2.2, idleMap: 0.13, frictionFrac: 0.1, bsfc: 8.5e-8, rotation: 1,
    },
    thrustPos: [0, -0.05, -2.05],
    propPos: [0, -0.05, -2.05],
    pFactor: 0.25,
    swirl: 0.12,
    fcs: {
      kind: 'mechanical', elevUp: 28 * DEG, elevDown: 23 * DEG, aileron: 20 * DEG, rudder: 17 * DEG, trimRange: 15 * DEG,
      qForce: 1800, rateElev: 90 * DEG, rateAil: 90 * DEG, rateRud: 90 * DEG, lag: 0.03,
    },
    ap: { hdgK: 1.2, bankMax: 20 * DEG, rollKp: 2.2, rollKd: 0.6, altK: 0.12, vsMax: 3.5, vsKp: 0.06, vsKi: 0.02, qKd: 0.8 },
    steerFadeSpeed: 25,
    mmo: 0.4,
  };
  // scale htail to the published area
  const hs = def.surfaces.filter((s) => s.name.startsWith('htail'));
  const ha = hs.reduce((a, s) => a + s.area, 0);
  for (const s of hs) s.area *= 2.03 / ha;
  const vs = def.surfaces.filter((s) => s.name.startsWith('fin'));
  const va = vs.reduce((a, s) => a + s.area, 0);
  for (const s of vs) s.area *= 1.53 / va;
  return finalize(def);
}
