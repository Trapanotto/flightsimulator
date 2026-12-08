// Pilatus PC-21 turboprop trainer.
//
// Sources / assumptions:
//  - Pilatus PC-21 brochure / Jane's: span 9.108 m, length 11.233 m, height 3.746 m, wing area
//    15.22 m², MTOW 3100 kg (aerobatic ~2800–3100), internal fuel ~535 kg, PT6A-68B flat rated
//    1600 shp (1193 kW), 5-blade Hartzell 2.39 m prop @ 2000 rpm, max level speed at SL
//    ≈ 320 KTAS, ROC ≈ 4250 ft/min (21.6 m/s), +8/-4 g, Vne 370 KIAS, stall 81 KCAS in landing
//    configuration, take-off ground roll ≈ 600 m (brief).
//  - The PC-21 power-management system limits power at low airspeed (to keep torque effects
//    jet-like); modelled as ~50 % of rated power below 80 KIAS rising to 100 % at 170 KIAS.
//    (Assumption – exact PMS schedule is not public.)
//  - Clean stall speed is an estimate (≈ 92 KCAS at MTOW, CLmax ≈ 1.45).
//  - Inertias estimated with Roskam's radii of gyration for single-engine trainers.
//  - CD0 ≈ 0.0225 chosen to reproduce the SL max speed with the installed power.
import { CH_AILERON, CH_ELEVATOR, CH_FLAP, CH_RUDDER, finPanel, symmetricPanels, type Airfoil } from '../aero';
import type { AircraftDef } from '../defs';
import { DEG, finalize, KT } from './common';

const WING: Airfoil = { alpha0: -2.0 * DEG, clmax: 1.66, clmin: -1.05, cd0: 0.006, kcd: 0.007, clDmin: 0.15, cd90: 1.3, cm0: -0.05 };
const TAIL: Airfoil = { alpha0: 0, clmax: 1.1, clmin: -1.1, cd0: 0.007, kcd: 0.006, clDmin: 0, cd90: 1.25, cm0: 0 };

export function buildPC21(): AircraftDef {
  const wing = symmetricPanels({
    name: 'wing', root: [0, -0.55, -0.02], semispan: 4.554, rootChord: 2.15, tipChord: 1.19, sweepQC: 3 * DEG, dihedral: 6 * DEG,
    incRoot: 1.5 * DEG, incTip: -1.0 * DEG, strips: 3, airfoil: WING, ar: 5.45, e: 0.78, isWing: true,
    controls: [
      { ch: CH_FLAP, eta0: 0.08, eta1: 0.62, cf: 0.3, gainL: 1, gainR: 1, kmax: 0.75, cdk: 0.3, cmk: -0.3 },
      { ch: CH_AILERON, eta0: 0.62, eta1: 0.98, cf: 0.27, gainL: 1, gainR: -1, kmax: 0.5, cdk: 0.1, cmk: -0.2 },
    ],
    propwash: (eta) => (eta < 0.34 ? 0.35 : 0),
  });
  const htail = symmetricPanels({
    name: 'htail', root: [0, 0.25, 5.35], semispan: 1.8, rootChord: 1.15, tipChord: 0.65, sweepQC: 8 * DEG, dihedral: 0,
    incRoot: -1.5 * DEG, incTip: -1.5 * DEG, strips: 2, airfoil: TAIL, ar: 4.3, e: 0.8, inDownwash: true,
    controls: [{ ch: CH_ELEVATOR, eta0: 0.05, eta1: 1, cf: 0.4, gainL: -1, gainR: -1, kmax: 0.4, cdk: 0.1, cmk: -0.15 }],
    propwash: (eta) => (eta < 0.5 ? 0.6 : 0.1),
  });
  const fin = finPanel({
    name: 'fin', root: [0, 0.55, 5.3], semispan: 1.55, rootChord: 1.9, tipChord: 0.85, sweepQC: 35 * DEG, dihedral: 0,
    incRoot: 0, incTip: 0, strips: 2, airfoil: TAIL, ar: 2.0, e: 0.75,
    controls: [{ ch: CH_RUDDER, eta0: 0, eta1: 1, cf: 0.38, kmax: 0.4, cdk: 0.1, cmk: 0 }],
    propwash: (eta) => (eta < 0.5 ? 0.5 : 0.15),
  }, 'C', 1);
  const def: AircraftDef = {
    id: 'pc21',
    info: {
      id: 'pc21', name: 'Pilatus PC-21',
      vs: 92 * KT, vs0: 81 * KT, vy: 160 * KT, vne: 370 * KT, vle: 150 * KT, vfe: 150 * KT, vapp: 110 * KT, vr: 95 * KT,
      maxG: 8, minG: -4, hasAfterburner: false, hasPropeller: true, retractableGear: true, floats: false,
      eyePoint: [0, 0.916, -1.262],
      wheels: [[0, -1.6, -2.85], [-1.3, -1.6, 0.42], [1.3, -1.6, 0.42]],
      span: 9.108, length: 11.233, height: 3.746,
    },
    massEmpty: 2330,
    payload: 235,
    fuelMax: 535,
    fuelDefault: 535,
    inertia: [9200, 11500, 3000, 0],
    inertiaMass: 3100,
    sRef: 15.22,
    bRef: 9.108,
    cRef: 1.75,
    cd0Target: 0.0225,
    waveDrag: [[0.55, 0], [0.65, 0.004], [0.72, 0.02], [0.8, 0.06]],
    surfaces: [...wing, ...htail, ...fin],
    bodies: [{ pos: [0, 0, -1.2], frontalArea: 1.4, sideArea: 8.5, planArea: 6.5, cnK: 0.5 }],
    bodyCdA: 0,
    downwashK: 2 / (Math.PI * 5.45),
    tailArm: 5.3,
    gearCdA: 0.42,
    gearDragPos: [0, -1.1, -0.6],
    speedBrakeCdA: 0.55,
    speedBrakePos: [0, -0.8, 0.6],
    flapDetents: [0, 0.4, 1],
    flapMax: 40 * DEG,
    flapRate: 6 * DEG,
    gearTime: 6,
    wheels: [
      { pos: [0, -1.6, -2.85], travel: 0.2, staticFrac: 0.45, zetaComp: 0.45, zetaExt: 0.9, radius: 0.2, steerMax: 0.6, brake: false, mu: 0.8, collapseSink: 5 },
      { pos: [-1.3, -1.6, 0.42], travel: 0.22, staticFrac: 0.45, zetaComp: 0.45, zetaExt: 0.9, radius: 0.27, steerMax: 0, brake: true, mu: 0.8, collapseSink: 5.5 },
      { pos: [1.3, -1.6, 0.42], travel: 0.22, staticFrac: 0.45, zetaComp: 0.45, zetaExt: 0.9, radius: 0.27, steerMax: 0, brake: true, mu: 0.8, collapseSink: 5.5 },
    ],
    hull: [
      { pos: [0, 0.05 - 1.195, -4.75], kind: 'prop', crashSpeed: 3 },
      { pos: [0, -0.6, -3.8], kind: 'hull', crashSpeed: 4 },
      { pos: [0, -0.95, 0.0], kind: 'hull', crashSpeed: 5 },
      { pos: [0, -0.55, 5.7], kind: 'tail', crashSpeed: 4 },
      { pos: [-4.55, -0.08, 0.2], kind: 'tipL', crashSpeed: 3.5 },
      { pos: [4.55, -0.08, 0.2], kind: 'tipR', crashSpeed: 3.5 },
      { pos: [0, 1.2, -1.2], kind: 'hull', crashSpeed: 3 },
      { pos: [0, 2.15, 6.0], kind: 'hull', crashSpeed: 3 },
    ],
    engine: {
      kind: 'turboprop', pRated: 1193e3, flatSigma: 0.68, ngIdle: 0.62, idlePower: 0.045, tauUp: 0.9, tauDown: 0.7,
      propDiameter: 2.39, propRpm: 2000, eta: 0.85, fom: 0.6, bsfc: 9.3e-8, propInertia: 12, rotation: 1,
      pms: { vLow: 80 * KT, vHigh: 170 * KT, fracLow: 0.5 }, startTime: 15,
    },
    thrustPos: [0, 0.05, -4.75],
    propPos: [0, 0.05, -4.75],
    pFactor: 0.22,
    swirl: 0.1,
    fcs: {
      kind: 'mechanical', elevUp: 25 * DEG, elevDown: 16 * DEG, aileron: 19 * DEG, rudder: 25 * DEG, trimRange: 12 * DEG,
      qForce: 9000, rateElev: 100 * DEG, rateAil: 120 * DEG, rateRud: 90 * DEG, lag: 0.03,
    },
    ap: { hdgK: 1.5, bankMax: 30 * DEG, rollKp: 1.2, rollKd: 0.25, altK: 0.15, vsMax: 8, vsKp: 0.03, vsKi: 0.01, qKd: 0.5 },
    steerFadeSpeed: 30,
    mmo: 0.72,
  };
  return finalize(def);
}
