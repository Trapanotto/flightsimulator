// Airbus A320-200 (CFM56-5B4).
//
// Sources / assumptions:
//  - Airbus A320 AC (aircraft characteristics) document, Jane's: span 34.10 m, length 37.57 m,
//    height 11.76 m, wing area 122.6 m², 25° quarter-chord sweep, AR 9.5, MAC 4.29 m, wheelbase
//    12.64 m, main-gear track 7.59 m, OEW ≈ 42 600 kg, MTOW 78 000 kg, fuel capacity
//    ≈ 19 000 kg (23 860 l), typical TOW 64 000 kg.
//  - 2 × CFM56-5B4 27 000 lbf (120 kN) take-off thrust, bypass 5.7; SL static TSFC ≈ 0.36
//    lb/lbf/h, cruise ≈ 0.6; thrust lapse ∝ σ^0.9 with a ram-drag Mach lapse (high bypass).
//    Spool idle → TOGA ≈ 7 s. Reversers ≈ 30 % of forward thrust at reverse N1.
//  - Speeds (64 t): Vs1g clean ≈ 160 kt, FULL ≈ 112 kt, VLS FULL = 1.23·Vs1g ≈ 138 kt, V2 (1+F)
//    ≈ 147 kt. VMO 350 KCAS, MMO 0.82. Normal law limits +2.5/−1 g clean, +2/0 g flaps.
//  - Inertias from Roskam radii of gyration (R̄x 0.246, R̄y 0.38, R̄z 0.44) at 64 t.
//  - Body axes: origin at the CG (25 % MAC) on the fuselage centreline; nose z −17.3,
//    tail z +20.3; fuselage diameter 3.95 m (belly y −1.97).
//  - Flap lever: 0 / 0.2 / 0.4 / 0.6 / 0.8 / 1 = CONF 0 / 1 / 1+F / 2 / 3 / FULL
//    (slats 0/18/18/22/22/27°, flaps 0/0/10/15/20/40°).
import { CH_AILERON, CH_ELEVATOR, CH_FLAP, CH_LEF, CH_RUDDER, CH_SPOILER, finPanel, symmetricPanels, type Airfoil } from '../aero';
import type { AircraftDef } from '../defs';
import { DEG, finalize, KT } from './common';

/** Supercritical wing section (aft loaded: strong nose-down cm0). */
const WING: Airfoil = { alpha0: -2.5 * DEG, clmax: 1.42, clmin: -0.9, cd0: 0.0055, kcd: 0.006, clDmin: 0.3, cd90: 1.25, cm0: -0.08 };
const TAIL: Airfoil = { alpha0: 0, clmax: 1.1, clmin: -1.1, cd0: 0.0055, kcd: 0.008, clDmin: 0, cd90: 1.2, cm0: 0 };

/** Flap lever positions for the Airbus configurations. */
export const A320_CONF = { CONF0: 0, CONF1: 0.2, CONF1F: 0.4, CONF2: 0.6, CONF3: 0.8, FULL: 1 } as const;

/** Geometry constants shared with the exterior model (body coords, m; see header). */
export const A320_GEOMETRY = {
  /** Captain design eye (cockpit model: hip (−0.53, −0.06, −14.56) of FLIGHT_DECK, seated eye 0.76 m above it). */
  eye: [-0.53, 0.70, -14.72] as [number, number, number],
  noseWheel: [0, -4.05, -11.49] as [number, number, number],
  mainWheelL: [-3.795, -4.15, 1.15] as [number, number, number],
  mainWheelR: [3.795, -4.15, 1.15] as [number, number, number],
  /** nacelle centreline at the fan face; nacelle bottom ≈ y −3.45 */
  engineL: [-5.75, -2.3, -6.0] as [number, number, number],
  engineR: [5.75, -2.3, -6.0] as [number, number, number],
  /** door sill centres (left side; mirror x for the right side) */
  doorFwd: [-1.98, -0.6, -13.6] as [number, number, number],
  overwingExitFwd: [-1.98, -0.3, -0.5] as [number, number, number],
  overwingExitAft: [-1.98, -0.3, 0.45] as [number, number, number],
  doorAft: [-1.98, -0.6, 14.7] as [number, number, number],
  noseTip: -17.3,
  tailEnd: 20.3,
};

export function buildA320(): AircraftDef {
  const G = A320_GEOMETRY;
  const wing = symmetricPanels({
    name: 'wing', root: [0, -1.25, -3.16], semispan: 17.05, rootChord: 5.8, tipChord: 1.39, sweepQC: 25 * DEG, dihedral: 5.1 * DEG,
    incRoot: 2.5 * DEG, incTip: -0.5 * DEG, strips: 6, airfoil: WING, ar: 9.5, e: 0.85, isWing: true,
    controls: [
      { ch: CH_LEF, eta0: 0.12, eta1: 0.97, tau: 0.05, kmax: 0, dclmax: 1.45, cdk: 0.02, cmk: 0 },
      { ch: CH_FLAP, eta0: 0.06, eta1: 0.78, cf: 0.32, kmax: 0.9, cdk: 0.12, cmk: -0.3 },
      { ch: CH_AILERON, eta0: 0.78, eta1: 0.97, cf: 0.22, gainL: 1, gainR: -1, kmax: 0.5, cdk: 0.08, cmk: -0.15 },
      { ch: CH_SPOILER, eta0: 0.25, eta1: 0.75, tau: 0.42, gainL: -1, gainR: -1, kmax: 0.6, cdk: 0.16, cmk: 0 },
    ],
  });
  const stab = symmetricPanels({
    name: 'stab', root: [0, 0.9, 13.9], semispan: 6.22, rootChord: 3.6, tipChord: 1.4, sweepQC: 29 * DEG, dihedral: 6 * DEG,
    incRoot: -1.5 * DEG, incTip: -1.5 * DEG, strips: 2, airfoil: TAIL, ar: 5.0, e: 0.8, inDownwash: true, allMoving: true, groundEffect: false,
    controls: [{ ch: CH_ELEVATOR, eta0: 0, eta1: 1, tau: 1, gainL: -1, gainR: -1, kmax: 0, cdk: 0.02, cmk: 0 }],
  });
  const fin = finPanel({
    name: 'fin', root: [0, 1.97, 12.8], semispan: 5.87, rootChord: 5.8, tipChord: 1.6, sweepQC: 34 * DEG, dihedral: 0,
    incRoot: 0, incTip: 0, strips: 3, airfoil: TAIL, ar: 2.6, e: 0.8,
    controls: [{ ch: CH_RUDDER, eta0: 0.05, eta1: 0.95, cf: 0.32, kmax: 0.4, cdk: 0.1, cmk: 0 }],
  }, 'C');
  const mainWheel = (pos: [number, number, number]) => ({
    pos, travel: 0.45, staticFrac: 0.5, zetaComp: 0.45, zetaExt: 0.9, radius: 0.57, steerMax: 0, brake: true, mu: 0.8, brakeMu: 0.27, collapseSink: 4.5,
  });
  const def: AircraftDef = {
    id: 'a320',
    info: {
      id: 'a320', name: 'Airbus A320-200',
      vs: 160 * KT, vs0: 112 * KT, vy: 290 * KT, vne: 350 * KT, vle: 280 * KT, vfe: 215 * KT, vapp: 138 * KT, vr: 140 * KT,
      maxG: 2.5, minG: -1, hasAfterburner: false, hasPropeller: false, retractableGear: true, floats: false,
      eyePoint: G.eye,
      wheels: [G.noseWheel, G.mainWheelL, G.mainWheelR],
      span: 34.1, length: 37.57, height: 11.76,
    },
    massEmpty: 42600,
    payload: 9400,
    fuelMax: 19000,
    fuelDefault: 12000,
    inertia: [3.26e6, 4.34e6, 1.16e6, 0],
    inertiaMass: 64000,
    sRef: 122.6,
    bRef: 34.1,
    cRef: 4.29,
    cd0Target: 0.0205,
    // supercritical wing: drag divergence ≈ M0.79
    waveDrag: [[0.7, 0], [0.76, 0.0006], [0.79, 0.002], [0.82, 0.0055], [0.85, 0.014], [0.9, 0.038], [1.0, 0.07], [1.2, 0.065]],
    surfaces: [...wing, ...stab, ...fin],
    bodies: [{ pos: [0, 0, -7], frontalArea: 12.25, sideArea: 125, planArea: 120, cnK: 0.5 }],
    bodyCdA: 0,
    downwashK: (2 / (Math.PI * 9.5)) * 0.9,
    tailArm: 17,
    gearCdA: 2.4,
    gearDragPos: [0, -3.0, -3.0],
    speedBrakeCdA: 0,
    speedBrakePos: [0, 0, 0],
    flapDetents: [0, 0.2, 0.4, 0.6, 0.8, 1],
    flapMax: 40 * DEG,
    flapAngles: [0, 0, 10, 15, 20, 40].map((v) => v * DEG),
    slatAngles: [0, 18, 18, 22, 22, 27].map((v) => v * DEG),
    flapRate: 1.4 * DEG,
    spoilerMax: 50 * DEG,
    spoilerFlightMax: 0.6,
    groundSpoilers: true,
    ditch: { maxSpeed: 76, maxSink: 3.2, maxRoll: 10 * DEG, buoyArea: 160, dragArea: 2.0, floatTime: 1200 },
    gearTime: 10,
    wheels: [
      { pos: G.noseWheel, travel: 0.4, staticFrac: 0.5, zetaComp: 0.45, zetaExt: 0.9, radius: 0.38, steerMax: 75 * DEG, brake: false, mu: 0.8, collapseSink: 4.5 },
      mainWheel(G.mainWheelL),
      mainWheel(G.mainWheelR),
    ],
    hull: [
      { pos: [0, -1.6, -15.0], kind: 'hull', crashSpeed: 3 },
      { pos: [0, -1.95, -9.0], kind: 'hull', crashSpeed: 3 },
      { pos: [0, -1.97, -2.0], kind: 'hull', crashSpeed: 3 },
      { pos: [0, -1.95, 5.0], kind: 'hull', crashSpeed: 3 },
      { pos: [0, -1.37, 13.0], kind: 'tail', crashSpeed: 3 },
      { pos: [-5.75, -3.45, -4.6], kind: 'hull', crashSpeed: 3 },
      { pos: [5.75, -3.45, -4.6], kind: 'hull', crashSpeed: 3 },
      { pos: [-17.0, 0.27, 4.8], kind: 'tipL', crashSpeed: 3 },
      { pos: [17.0, 0.27, 4.8], kind: 'tipR', crashSpeed: 3 },
    ],
    engine: {
      kind: 'turbofan', milThrust: 2 * 120e3, abThrust: 2 * 120e3, nIdle: 0.22, idleThrustFrac: 0.04, tauUp: 1.45, tauDown: 1.8,
      tsfcDry: 1.0e-5, tsfcAb: 0, afterburner: false, lapseExp: 0.9, tsfcMach: 0.8, reverseFrac: 0.3,
      machDry: [[0, 1], [0.2, 0.86], [0.4, 0.75], [0.6, 0.67], [0.8, 0.61], [0.9, 0.59]],
      machAb: [[0, 1]],
      startTime: 45,
    },
    thrustPos: [0, -1.6, -2.0], // effective thrust line (CG sits below the fuselage centreline)
    pFactor: 0,
    swirl: 0,
    fcs: {
      kind: 'fbw', elevUp: 0.32, elevDown: 0.22, aileron: 25 * DEG, rudder: 30 * DEG, trimRange: 0,
      qForce: 1e9, rateElev: 15 * DEG, rateAil: 45 * DEG, rateRud: 40 * DEG, lag: 0.06,
      fbw: {
        law: 'airbus',
        nMax: 2.5, nMin: -1, alphaMax: 20 * DEG, alphaMaxPA: 20 * DEG, pMax: 15 * DEG, pMaxPA: 15 * DEG, qMaxPA: 5 * DEG,
        qRef: 10000, kq: 1.0, kn: 0.02, ki: 0.05, kqPA: 1, kiPA: 1,
        rollKp: 1.5, rollKi: 1.0, yawKr: 1.5, yawKb: 0.8,
        airbus: {
          pitchMax: 30 * DEG, pitchMin: -15 * DEG,
          // body AoA; alpha max ≈ 1° below the CLmax AoA of each configuration
          alphaProt: [9, 11.5, 12, 11.5, 11.5, 10.5].map((v) => v * DEG),
          alphaFloor: [10.5, 13, 13.5, 13, 13, 12].map((v) => v * DEG),
          alphaMax: [12, 14, 14.5, 14, 14, 13].map((v) => v * DEG),
          vmo: 350 * KT, mmo: 0.82, bankHold: 33 * DEG, bankMax: 67 * DEG, nMaxFlaps: 2, nMinFlaps: 0, flareAgl: 50 * 0.3048, groundTrim: -2 * DEG,
        },
      },
    },
    ap: { hdgK: 1.2, bankMax: 25 * DEG, rollKp: 1.0, rollKd: 0.3, altK: 0.08, vsMax: 10, vsKp: 0.05, vsKi: 0.01, qKd: 0 },
    steerFadeSpeed: 15,
    mmo: 0.82,
  };
  return finalize(def);
}
