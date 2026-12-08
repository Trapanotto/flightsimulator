// Numerical trim: Newton iteration with a finite-difference Jacobian on the full nonlinear
// model (same force code as the simulation). Unknowns: AoA, sideslip, elevator, aileron,
// rudder and throttle (or flight-path angle when the throttle is fixed). Wings level.
import { clamp, qfromHPR, v3 } from '../core/math';
import { CH_AILERON, CH_ELEVATOR, CH_LEF, CH_RUDDER, CH_SPOILER } from './aero';
import { G0, isa } from './atmosphere';
import { copyControls, type FlightModel } from './model';
import type { ControlInput } from './types';

export interface TrimCondition {
  /** world position (y = altitude) */
  position: ArrayLike<number>;
  tas: number;
  heading?: number;
  /** flight-path angle (rad) when the throttle is solved for */
  gamma?: number;
  /** fixed throttle: solve for the flight-path angle instead */
  throttle?: number;
  flaps?: number;
  gearDown?: boolean;
  speedBrake?: number;
  /** engine on (default true) */
  engineOn?: boolean;
}

export interface TrimResult {
  ok: boolean;
  alpha: number;
  beta: number;
  elevator: number;
  aileron: number;
  rudder: number;
  throttle: number;
  gamma: number;
  theta: number;
  residual: number;
  iterations: number;
}

const gb = v3();

/** Set the model to the candidate trim point and return residual accelerations (in g / rad s⁻²). */
export function evalTrim(m: FlightModel, c: TrimCondition, x: number[], res: number[]) {
  const st = m.state, d = m.def;
  const fixedThr = c.throttle !== undefined;
  const [alpha, beta, de, da, dr, last] = x;
  const gamma = fixedThr ? last : c.gamma ?? 0;
  const thr = fixedThr ? c.throttle! : last;
  const theta = alpha + Math.asin(clamp(Math.sin(gamma) / Math.cos(beta), -1, 1));
  st.position[0] = c.position[0]; st.position[1] = c.position[1]; st.position[2] = c.position[2];
  qfromHPR(st.orientation, c.heading ?? 0, theta, 0);
  m.updateRotation();
  const V = c.tas;
  m.toWorld(st.velocity, V * Math.sin(beta), -V * Math.cos(beta) * Math.sin(alpha), -V * Math.cos(beta) * Math.cos(alpha));
  st.angularVelocity.fill(0);
  isa(st.position[1], m.air);
  m.air.wind.fill(0); m.air.windRot.fill(0);
  m.defl[CH_ELEVATOR] = de; m.defl[CH_AILERON] = da; m.defl[CH_RUDDER] = dr;
  const flaps = c.flaps ?? 0;
  m.flapPos = flaps;
  m.defl[CH_LEF] = 0;
  m.setFlapSurfaces();
  if (d.lefSchedule) m.defl[CH_LEF] = clamp(d.lefSchedule.k * alpha + d.lefSchedule.bias, 0, d.lefSchedule.max);
  st.gear = d.gearTime === 0 ? 1 : c.gearDown ? 1 : 0;
  st.speedBrake = c.speedBrake ?? 0;
  m.defl[CH_SPOILER] = d.spoilerMax ? (c.speedBrake ?? 0) * d.spoilerMax * (d.spoilerFlightMax ?? 1) : 0;
  m.eff.gearDown = st.gear > 0.5;
  st.onGround = false; st.onWater = false;
  m.aglCG = Infinity;
  m.flightData();
  m.engine.setSteady(thr, { ...m.engineInputs(st.ias), lever: thr, on: c.engineOn ?? true, reverse: false });
  m.Fb.fill(0); m.Mb.fill(0);
  m.aeroForces(true, 0);
  m.thrustForces();
  m.toBody(gb, 0, -G0, 0);
  const mass = m.mass;
  res[0] = (m.Fb[0] / mass + gb[0]) / G0;
  res[1] = (m.Fb[1] / mass + gb[1]) / G0;
  res[2] = (m.Fb[2] / mass + gb[2]) / G0;
  const I = m.Iinv, M = m.Mb;
  res[3] = I[0] * M[0] + I[1] * M[1] + I[2] * M[2];
  res[4] = I[3] * M[0] + I[4] * M[1] + I[5] * M[2];
  res[5] = I[6] * M[0] + I[7] * M[1] + I[8] * M[2];
  return res;
}

function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

export function solveTrim(m: FlightModel, c: TrimCondition): TrimResult {
  const r = solveTrimFrom(m, c, 4.5);
  if (r.ok) return r;
  // transonic: the lift curve flattens early – start further down the linear range
  const r2 = solveTrimFrom(m, c, 8);
  if (r2.ok) return r2;
  evalTrim(m, c, [r.alpha, r.beta, r.elevator, r.aileron, r.rudder, c.throttle !== undefined ? r.gamma : r.throttle], [0, 0, 0, 0, 0, 0]);
  return r;
}

function solveTrimFrom(m: FlightModel, c: TrimCondition, slope: number): TrimResult {
  const d = m.def;
  const fixedThr = c.throttle !== undefined;
  const rho = isa(c.position[1], m.air).density;
  const qS = 0.5 * rho * c.tas * c.tas * d.sRef;
  const cl = (m.mass * G0) / Math.max(qS, 1);
  const x = [clamp(cl / slope, -0.1, 0.3), 0, 0, 0, 0, fixedThr ? 0 : 0.5];
  const r = [0, 0, 0, 0, 0, 0], r2 = [0, 0, 0, 0, 0, 0];
  const steps = [1e-5, 1e-5, 1e-5, 1e-5, 1e-5, 1e-5];
  const maxStep = [0.04, 0.03, 0.05, 0.05, 0.05, fixedThr ? 0.03 : 0.15];
  let it = 0, err = 1;
  for (; it < 80; it++) {
    evalTrim(m, c, x, r);
    err = Math.max(...r.map(Math.abs));
    if (err < 1e-7) break;
    const J: number[][] = [[], [], [], [], [], []];
    for (let j = 0; j < 6; j++) {
      const xj = x[j];
      x[j] = xj + steps[j];
      evalTrim(m, c, x, r2);
      x[j] = xj;
      for (let i = 0; i < 6; i++) J[i][j] = (r2[i] - r[i]) / steps[j];
    }
    const dx = solveLinear(J, r.map((v) => -v));
    if (!dx) break;
    let s = 1;
    for (let j = 0; j < 6; j++) if (Math.abs(dx[j]) * s > maxStep[j]) s = maxStep[j] / Math.abs(dx[j]);
    for (let j = 0; j < 6; j++) x[j] += dx[j] * s;
    if (!fixedThr) x[5] = clamp(x[5], -0.2, 1.3);
  }
  evalTrim(m, c, x, r);
  err = Math.max(...r.map(Math.abs));
  const f = d.fcs;
  const thr = fixedThr ? c.throttle! : x[5];
  // reject post-stall (back-side) solutions
  const ok = err < 1e-4 && m.wingAttached > 0.9 && x[0] > -0.3 && x[0] < 0.6 && x[2] <= f.elevUp + 1e-6 && x[2] >= -f.elevDown - 1e-6
    && Math.abs(x[3]) <= f.aileron && Math.abs(x[4]) <= f.rudder && thr >= -1e-6 && thr <= 1 + 1e-6;
  const gamma = fixedThr ? x[5] : c.gamma ?? 0;
  return {
    ok, alpha: x[0], beta: x[1], elevator: x[2], aileron: x[3], rudder: x[4], throttle: clamp(thr, 0, 1), gamma,
    theta: x[0] + Math.asin(clamp(Math.sin(gamma) / Math.cos(x[1]), -1, 1)), residual: err, iterations: it,
  };
}

/** Leave the model in the trimmed state and set FCS trims + the given controls to match. */
export function applyTrim(m: FlightModel, c: TrimCondition, t: TrimResult, controls?: ControlInput) {
  const x = [t.alpha, t.beta, t.elevator, t.aileron, t.rudder, c.throttle !== undefined ? t.gamma : t.throttle];
  evalTrim(m, c, x, [0, 0, 0, 0, 0, 0]);
  m.clwLag = m.clwNow;
  const f = m.def.fcs, fcs = m.fcs;
  let trimIn = 0;
  fcs.resetLaw();
  if (f.kind === 'fbw') {
    fcs.trimElev = 0; fcs.iPitch = t.elevator; fcs.iRoll = t.aileron; fcs.trimAil = 0; fcs.trimRud = t.rudder;
  } else {
    trimIn = f.trimRange > 0 ? clamp(t.elevator / f.trimRange, -1, 1) : 0;
    fcs.trimElev = t.elevator - trimIn * f.trimRange;
    fcs.trimAil = t.aileron; fcs.trimRud = t.rudder;
  }
  fcs.elev = t.elevator; fcs.ail = t.aileron; fcs.rud = t.rudder;
  if (controls) {
    controls.trim = trimIn;
    controls.throttle = t.throttle;
    controls.flaps = c.flaps ?? 0;
    controls.gearDown = m.state.gear > 0.5;
    controls.pitch = controls.roll = controls.yaw = 0;
    controls.speedBrake = c.speedBrake ?? 0;
    controls.engineOn = c.engineOn ?? true;
    controls.brake = 0;
    controls.parkingBrake = false;
    controls.autopilot = false;
    copyControls(m.eff, controls);
  }
  m.state.gForce[0] = 0; m.state.gForce[1] = Math.cos(t.theta); m.state.gForce[2] = 0;
  m.state.crashed = false; m.state.crash = null;
  m.deriveState();
}

/**
 * Reset the model in the air trimmed for level flight at `tas` (falls back to a descending
 * idle/full-power trim or an untrimmed attitude if level trim is impossible).
 */
export function resetTrimmed(m: FlightModel, opts: { position: ArrayLike<number>; heading: number; tas: number; flaps?: number; gearDown?: boolean; gamma?: number; throttle?: number }, controls?: ControlInput): TrimResult {
  const info = m.def.info;
  m.placeAir(opts.position, opts.heading, 0, opts.tas);
  const gearDown = opts.gearDown ?? (!info.retractableGear || opts.tas < info.vle * 0.85);
  const flaps = opts.flaps ?? 0;
  let c: TrimCondition = { position: opts.position, tas: opts.tas, heading: opts.heading, gamma: opts.gamma ?? 0, throttle: opts.throttle, flaps, gearDown };
  let t = solveTrim(m, c);
  if (!t.ok && opts.throttle === undefined) {
    for (const thr of [1, 0]) {
      const c2 = { ...c, throttle: thr, gamma: undefined };
      const t2 = solveTrim(m, c2);
      if (t2.ok) { c = c2; t = t2; break; }
    }
  }
  if (!t.ok) {
    m.placeAir(opts.position, opts.heading, 0.05, opts.tas);
    if (controls) { controls.throttle = 0.7; controls.trim = 0; controls.flaps = flaps; controls.gearDown = gearDown; }
    m.state.gear = gearDown ? 1 : 0;
    m.fcs.trimElev = 0; m.fcs.trimAil = 0; m.fcs.trimRud = 0; m.fcs.iPitch = 0; m.fcs.iRoll = 0;
    m.engine.setSteady(0.7, { ...m.engineInputs(opts.tas), lever: 0.7, on: true });
    m.deriveState();
    return t;
  }
  applyTrim(m, c, t, controls);
  return t;
}

/**
 * Sensible configuration for an air start at `tas`: gear up (retractable types) once the speed is clearly above
 * approach speed (and always above the gear limit speed), otherwise approach configuration with gear down and
 * flaps scaled with how close to the stall speed the start is (snapped to the type's detents).
 */
export function airStartConfig(m: FlightModel, tas: number): { gearDown: boolean; flaps: number } {
  const info = m.def.info;
  const gearUpFrom = Math.min(Math.max(1.15 * info.vapp, 1.4 * info.vs0), 0.85 * info.vle);
  const gearDown = !info.retractableGear || tas < gearUpFrom;
  let flaps = 0;
  if (tas < Math.min(1.7 * info.vs0, 0.95 * info.vfe)) {
    const f = clamp((1.7 * info.vs0 - tas) / (0.5 * info.vs0), 0, 1);
    let best = 0;
    for (const dtn of m.def.flapDetents) if (Math.abs(dtn - f) < Math.abs(best - f)) best = dtn;
    flaps = best;
  }
  return { gearDown, flaps };
}
