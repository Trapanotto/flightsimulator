// McDonnell Douglas F/A-18C Hornet.
//
// Sources / assumptions:
//  - NAVAIR/Boeing fact sheets, Jane's: span 37.5 ft (11.43 m, without tip rails 40.4 ft w/ AIM-9),
//    length 17.07 m, height 4.66 m, wing area 400 ft² (37.16 m²), empty 23 830 lb (10 810 kg),
//    internal fuel 10 860 lb (4 930 kg), typical take-off (fighter escort) ~36 800 lb (16 700 kg),
//    Mach 1.8 at altitude, +7.5/-3 g FCS limits.
//  - 2× F404-GE-402: 11 000 lbf (48.9 kN) mil, 17 750 lbf (79 kN) max AB, uninstalled; 5 %
//    installation loss assumed. Mach/altitude lapse: generic low-bypass turbofan (thrust ∝ σ^0.7
//    in the troposphere, ram-recovery multipliers vs Mach), TSFC 0.81 / ~1.85 lb/lbf/h.
//  - Inertias from NASA F/A-18 HARV data (Ixx 22 789, Iyy 176 809, Izz 191 744 slug ft² at
//    ~15 100 kg) – Ixz neglected.
//  - Aero: NACA 65A005-mod wing (thin, cambered by scheduled leading/trailing-edge flaps),
//    LEX modelled as two low-aspect-ratio vortex-lift strips, all-moving stabilators with
//    differential deflection for roll, twin 20° canted fins. CD0 0.0235 (typical loading: tip
//    AIM-9s, pylons). Wave drag rise sized so that max level speed is ≈ M1.0 at SL and
//    ≈ M1.75 at 11 km with full afterburner. Stall speeds are estimates (no published 1-g
//    stall – the FCS limits AoA): ≈125 KCAS clean, ≈118 KCAS PA at 16.7 t.
//  - Take-off with max AB at ~16 t: ground roll ≈ 1700 ft (≈ 520 m), rotation ≈ 145 KCAS.
//  - Mil-power SL climb rate > 20 000 ft/min (≈ 110 m/s) at combat weights.
import { CH_AILERON, CH_ELEVATOR, CH_FLAP, CH_LEF, CH_RUDDER, finPanel, symmetricPanels, type Airfoil } from '../aero';
import type { AircraftDef } from '../defs';
import { DEG, finalize, KT } from './common';

const WING: Airfoil = { alpha0: -0.5 * DEG, clmax: 0.95, clmin: -0.9, cd0: 0.0048, kcd: 0.012, clDmin: 0.05, cd90: 1.25, cm0: -0.01 };
const LEX: Airfoil = { alpha0: 0, clmax: 1.25, clmin: -0.8, cd0: 0.002, kcd: 0.02, clDmin: 0, cd90: 1.2, cm0: 0 };
const TAIL: Airfoil = { alpha0: 0, clmax: 1.0, clmin: -1.0, cd0: 0.005, kcd: 0.01, clDmin: 0, cd90: 1.2, cm0: 0 };

export function buildFA18(): AircraftDef {
  const wing = symmetricPanels({
    name: 'wing', root: [0, 0.2, -0.75], semispan: 5.715, rootChord: 4.82, tipChord: 1.68, sweepQC: 20 * DEG, dihedral: -3 * DEG,
    incRoot: 0, incTip: -2.5 * DEG, strips: 3, airfoil: WING, ar: 3.52, e: 0.8, isWing: true,
    controls: [
      { ch: CH_LEF, eta0: 0, eta1: 1, tau: 0.06, kmax: 0, dclmax: 1.05, cdk: 0.03, cmk: 0.02 },
      { ch: CH_FLAP, eta0: 0.05, eta1: 0.6, cf: 0.25, gainL: 1, gainR: 1, kmax: 0.7, cdk: 0.25, cmk: -0.25 },
      { ch: CH_FLAP, eta0: 0.6, eta1: 0.95, cf: 0.22, gainL: 0.5, gainR: 0.5, kmax: 0.6, cdk: 0.1, cmk: -0.2 },
      { ch: CH_AILERON, eta0: 0.6, eta1: 0.95, cf: 0.22, gainL: 1, gainR: -1, kmax: 0.5, cdk: 0.1, cmk: -0.15 },
    ],
  });
  const lex = symmetricPanels({
    name: 'lex', root: [0.55, 0.25, -3.6], semispan: 0.7, rootChord: 4.2, tipChord: 3.8, sweepQC: 0, dihedral: 0,
    incRoot: 0, incTip: 0, strips: 1, airfoil: LEX, ar: 1.0, e: 0.9, isWing: false,
  });
  const stab = symmetricPanels({
    name: 'stab', root: [1.05, 0.0, 6.0], semispan: 2.3, rootChord: 2.4, tipChord: 1.15, sweepQC: 35 * DEG, dihedral: -2 * DEG,
    incRoot: 0, incTip: 0, strips: 2, airfoil: TAIL, ar: 3.0, e: 0.8, inDownwash: true, allMoving: true,
    controls: [
      { ch: CH_ELEVATOR, eta0: 0, eta1: 1, tau: 1, gainL: -1, gainR: -1, kmax: 0, cdk: 0.02, cmk: 0 },
      { ch: CH_AILERON, eta0: 0, eta1: 1, tau: 1, gainL: 0.4, gainR: -0.4, kmax: 0, cdk: 0.02, cmk: 0 },
    ],
  });
  const finSpec = {
    name: 'fin', root: [1.35, 0.7, 4.6] as [number, number, number], semispan: 2.8, rootChord: 2.6, tipChord: 0.86, sweepQC: 35 * DEG, dihedral: 20 * DEG,
    incRoot: 0, incTip: 0, strips: 2, airfoil: TAIL, ar: 2.1, e: 0.75,
    controls: [{ ch: CH_RUDDER, eta0: 0, eta1: 0.75, cf: 0.3, kmax: 0.4, cdk: 0.1, cmk: 0 }],
  };
  const fins = [...finPanel(finSpec, 'L'), ...finPanel(finSpec, 'R')];
  const def: AircraftDef = {
    id: 'fa18',
    info: {
      id: 'fa18', name: 'F/A-18C Hornet',
      vs: 125 * KT, vs0: 118 * KT, vy: 480 * KT, vne: 750 * KT, vle: 250 * KT, vfe: 250 * KT, vapp: 140 * KT, vr: 150 * KT,
      maxG: 7.5, minG: -3, hasAfterburner: true, hasPropeller: false, retractableGear: true, floats: false,
      eyePoint: [0, 0.95, -4.6],
      wheels: [[0, -2.0, -4.6], [-1.55, -2.0, 0.85], [1.55, -2.0, 0.85]],
      span: 12.31, length: 17.07, height: 4.66,
    },
    massEmpty: 10810,
    payload: 960,
    fuelMax: 4930,
    fuelDefault: 4930,
    inertia: [239700, 260000, 30900, 0],
    inertiaMass: 15110,
    sRef: 37.16,
    bRef: 11.43,
    cRef: 3.51,
    cd0Target: 0.0235,
    waveDrag: [[0.75, 0], [0.85, 0.003], [0.92, 0.012], [0.97, 0.028], [1.0, 0.04], [1.06, 0.048], [1.2, 0.05], [1.5, 0.044], [1.8, 0.039], [2.2, 0.034]],
    surfaces: [...wing, ...lex, ...stab, ...fins],
    bodies: [{ pos: [0, 0, -3.0], frontalArea: 4.0, sideArea: 28, planArea: 32, cnK: 0.6 }],
    bodyCdA: 0,
    downwashK: 2 / (Math.PI * 3.52) * 0.8,
    tailArm: 6.0,
    gearCdA: 1.3,
    gearDragPos: [0, -1.3, -1.5],
    speedBrakeCdA: 1.1,
    speedBrakePos: [0, 1.0, 3.5],
    flapDetents: [0, 0.5, 1],
    flapMax: 45 * DEG,
    flapRate: 18 * DEG,
    gearTime: 6,
    wheels: [
      { pos: [0, -2.0, -4.6], travel: 0.45, staticFrac: 0.4, zetaComp: 0.5, zetaExt: 0.9, radius: 0.28, steerMax: 1.3, brake: false, mu: 0.8, collapseSink: 7.5 },
      { pos: [-1.55, -2.0, 0.85], travel: 0.38, staticFrac: 0.4, zetaComp: 0.5, zetaExt: 0.9, radius: 0.38, steerMax: 0, brake: true, mu: 0.8, collapseSink: 7.8 },
      { pos: [1.55, -2.0, 0.85], travel: 0.38, staticFrac: 0.4, zetaComp: 0.5, zetaExt: 0.9, radius: 0.38, steerMax: 0, brake: true, mu: 0.8, collapseSink: 7.8 },
    ],
    hull: [
      { pos: [0, -0.75, 6.8], kind: 'tail', crashSpeed: 4 },
      { pos: [0, -1.05, 0.0], kind: 'hull', crashSpeed: 5 },
      { pos: [0, -0.4, -8.4], kind: 'hull', crashSpeed: 4 },
      { pos: [-6.15, -0.1, 1.5], kind: 'tipL', crashSpeed: 3.5 },
      { pos: [6.15, -0.1, 1.5], kind: 'tipR', crashSpeed: 3.5 },
      { pos: [0, 1.25, -4.5], kind: 'hull', crashSpeed: 3 },
      { pos: [-2.3, 3.3, 6.2], kind: 'hull', crashSpeed: 3 },
      { pos: [2.3, 3.3, 6.2], kind: 'hull', crashSpeed: 3 },
    ],
    engine: {
      kind: 'turbofan', milThrust: 2 * 48.9e3 * 0.95, abThrust: 2 * 79.0e3 * 0.95, nIdle: 0.68, idleThrustFrac: 0.05, tauUp: 0.9, tauDown: 0.8,
      tsfcDry: 2.3e-5, tsfcAb: 8.0e-5,
      machDry: [[0, 1], [0.4, 1.0], [0.8, 1.15], [1.0, 1.2], [1.4, 1.2], [2.0, 1.2]],
      machAb: [[0, 1], [0.4, 1.02], [0.8, 1.15], [1.0, 1.25], [1.4, 1.52], [1.8, 1.8], [2.2, 1.9]],
      startTime: 25,
    },
    thrustPos: [0, 0, 6.6],
    pFactor: 0,
    swirl: 0,
    fcs: {
      kind: 'fbw', elevUp: 24 * DEG, elevDown: 10.5 * DEG, aileron: 25 * DEG, rudder: 30 * DEG, trimRange: 0,
      qForce: 1e9, rateElev: 40 * DEG, rateAil: 100 * DEG, rateRud: 80 * DEG, lag: 0.04,
      fbw: {
        nMax: 7.5, nMin: -3, alphaMax: 35 * DEG, alphaMaxPA: 20 * DEG, pMax: 220 * DEG, pMaxPA: 100 * DEG, qMaxPA: 15 * DEG,
        qRef: 20000, kq: 0.25, kn: 0.015, ki: 0.06, kqPA: 1.2, kiPA: 1.5,
        rollKp: 0.25, rollKi: 0.3, yawKr: 1.2, yawKb: 0.6,
      },
    },
    ap: { hdgK: 1.5, bankMax: 30 * DEG, rollKp: 1.0, rollKd: 0.2, altK: 0.15, vsMax: 20, vsKp: 0.02, vsKi: 0.006, qKd: 0.0 },
    steerFadeSpeed: 30,
    lefSchedule: { k: 1.35, max: 34 * DEG, bias: 0 },
    mmo: 1.8,
  };
  return finalize(def);
}
