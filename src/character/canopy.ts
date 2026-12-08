// Ram-air parachute: deployment sequence (pilot chute → snivel/inflation with opening shock) and a
// steerable canopy flight model (point-mass glider in the vertical plane + heading, brake toggles,
// bank, flare energy trade, wind). Plus AAD logic and landing classification. Pure logic.
import { clamp, v3, type Vec3 } from '../core/math';
import { G0, RHO0 } from '../sim/atmosphere';
import { createAirSample, type AirSample, type AirSampler } from '../sim/env';
import { JUMPER_MASS, type FreefallBody } from './freefall';
import type { LandingKind } from './types';
import { approach, moveTowards, wrapAngle } from './mathx';

export type ChutePhase = 'packed' | 'pilot' | 'inflating' | 'open' | 'collapsed';

/** Canopy area (m², ≈ 230 sq ft) and timing. */
export const CANOPY_AREA = 21.4;
export const PILOT_CHUTE_TIME = 1.0;
export const INFLATION_TIME = 2.5;
/** AAD firing altitude (m AGL) and minimum descent rate (m/s). */
export const AAD_ALTITUDE = 250;
export const AAD_MIN_SINK = 20;

/** Steady-state glide targets at sea level: [brake, horizontal speed, sink]. */
const POLAR: [number, number, number][] = [
  [0, 11.0, 4.5],
  [0.5, 8.0, 3.7],
  [1.0, 4.5, 4.8],
];
const W = JUMPER_MASS * G0;
/** Lift / drag coefficients reproducing POLAR at sea level. */
const COEF = POLAR.map(([b, vh, sink]) => {
  const V = Math.hypot(vh, sink), gam = Math.atan2(sink, vh);
  const qS = 0.5 * RHO0 * V * V * CANOPY_AREA;
  return { b, cl: (W * Math.cos(gam)) / qS, cd: (W * Math.sin(gam)) / qS };
});
function interp(b: number, key: 'cl' | 'cd'): number {
  b = clamp(b, 0, 1);
  for (let i = 1; i < COEF.length; i++) {
    if (b <= COEF[i].b) { const a = COEF[i - 1], c = COEF[i]; const t = (b - a.b) / (c.b - a.b); return a[key] + (c[key] - a[key]) * t; }
  }
  return COEF[COEF.length - 1][key];
}
export const canopyCL = (b: number) => interp(b, 'cl');
export const canopyCD = (b: number) => interp(b, 'cd');

/** Brake toggle inputs (0 = hands up, 1 = full). */
export interface ToggleInput { left: number; right: number }

/** Largest vertical air velocity (m/s) that acts on the descending canopy. */
export const MAX_AIR_LIFT = 1.2;
const SUBSTEP = 1 / 120;
/** Toggle travel rate (full range per second). */
const TOGGLE_RATE = 1.6;
/** Yaw rate (rad/s) for full one-sided toggle at trim speed. */
const TURN_RATE = 1.15;

export class Parachute {
  phase: ChutePhase = 'packed';
  /** Time in the current phase (s). */
  t = 0;
  /** 0..1 visual inflation, 0..1 collapse (ground). */
  inflation = 0;
  collapse = 0;
  /** Deployed by the AAD rather than the jumper. */
  byAAD = false;
  // ---- flight state (valid while 'open')
  /** Airspeed along the flight path (m/s), descent angle (rad, + = descending), heading (rad), bank (rad). */
  V = 11;
  gamma = 0.4;
  heading = 0;
  bank = 0;
  yawRate = 0;
  /** Actual toggle positions and lagged brake effects on lift / drag. */
  brakeL = 0;
  brakeR = 0;
  private bCL = 0;
  private bCD = 0;
  /** Canopy pitch relative to the path (visual surge/flare, rad). */
  pitch = 0;
  readonly position: Vec3 = v3();
  readonly velocity: Vec3 = v3();
  readonly air: AirSample = createAirSample();
  gLoad = 1;
  private acc = 0;
  private pendGust = 0;

  reset() {
    this.phase = 'packed'; this.t = 0; this.inflation = 0; this.collapse = 0; this.byAAD = false;
    this.brakeL = this.brakeR = this.bCL = this.bCD = 0; this.bank = 0; this.yawRate = 0; this.pitch = 0;
  }

  /** Throw the pilot chute (jumper or AAD). Returns false if already deployed. */
  deploy(byAAD = false): boolean {
    if (this.phase !== 'packed') return false;
    this.phase = 'pilot'; this.t = byAAD ? PILOT_CHUTE_TIME * 0.6 : 0; this.byAAD = byAAD;
    return true;
  }

  get deployed() { return this.phase !== 'packed'; }
  get flying() { return this.phase === 'open'; }

  /**
   * Advance the deployment while the jumper is still a freefall body. Adds the canopy drag area to the body.
   * Returns true when the canopy is fully open (caller switches to step()).
   */
  stepDeployment(dt: number, body: FreefallBody): boolean {
    this.t += dt;
    if (this.phase === 'pilot') {
      body.extraDragArea = 0.35; // pilot chute + bridle
      this.inflation = 0;
      if (this.t >= PILOT_CHUTE_TIME) { this.phase = 'inflating'; this.t = 0; }
      return false;
    }
    if (this.phase === 'inflating') {
      const x = clamp(this.t / INFLATION_TIME, 0, 1);
      // snivel (slider holds the canopy back), then rapid inflation – drag area ∝ x³ up to ~6 m²
      this.inflation = x * x * (3 - 2 * x);
      body.extraDragArea = 0.35 + 8.0 * x * x * x;
      if (this.t >= INFLATION_TIME) {
        this.phase = 'open'; this.t = 0;
        body.extraDragArea = 0;
        this.beginFlight(body.position, body.velocity, body.air.wind, body.heading);
        return true;
      }
    }
    return this.phase === 'open';
  }

  /** Initialise the glider state from a world velocity (e.g. after inflation or in tests). */
  beginFlight(pos: ArrayLike<number>, vel: ArrayLike<number>, wind: ArrayLike<number>, heading: number) {
    this.phase = 'open'; this.inflation = 1; this.collapse = 0;
    for (let i = 0; i < 3; i++) { this.position[i] = pos[i]; this.velocity[i] = vel[i]; }
    const rx = vel[0] - wind[0], ry = vel[1] - wind[1], rz = vel[2] - wind[2];
    const vh = Math.hypot(rx, rz);
    this.heading = heading;
    // horizontal component projected on the heading (canopy opens facing the heading)
    const along = Math.max(0, rx * Math.sin(heading) - rz * Math.cos(heading));
    this.V = clamp(Math.hypot(Math.max(along, vh * 0.3), ry), 4, 30);
    this.gamma = clamp(Math.atan2(-ry, Math.max(along, 0.5)), 0, 1.45);
    this.bank = 0; this.yawRate = 0;
  }

  /** Canopy flight (phase 'open'). */
  step(dt: number, t: ToggleInput, air: AirSampler, turbulence = 0) {
    if (dt <= 0 || this.phase !== 'open') return;
    this.t += dt;
    this.brakeL = moveTowards(this.brakeL, clamp(t.left, 0, 1), TOGGLE_RATE, dt);
    this.brakeR = moveTowards(this.brakeR, clamp(t.right, 0, 1), TOGGLE_RATE, dt);
    this.acc += dt;
    let n = 0;
    while (this.acc >= SUBSTEP && n < 40) { this.substep(SUBSTEP, air, turbulence); this.acc -= SUBSTEP; n++; }
    if (n >= 40) this.acc = 0;
  }

  private substep(h: number, air: AirSampler, turbulence: number) {
    const s = air.sample(this.position, h, this.V, 9, this.air);
    const rho = s.density;
    const diff = this.brakeR - this.brakeL;
    // a one-sided toggle mostly warps the canopy (turn) rather than braking it
    const bAvg = Math.max(0, 0.5 * (this.brakeL + this.brakeR) - 0.3 * Math.abs(diff));
    // lift responds fast (angle of attack), drag slower (trailing edge / canopy reshaping)
    this.bCL += (bAvg - this.bCL) * approach(h, 0.25);
    this.bCD += (bAvg - this.bCD) * approach(h, 0.9);
    const qS = 0.5 * rho * this.V * this.V * CANOPY_AREA;
    const L = qS * canopyCL(this.bCL);
    const D = qS * (canopyCD(this.bCD) + 0.06 * Math.abs(diff));
    // turn: yaw rate from differential brake, bank follows the coordinated-turn angle
    const rT = TURN_RATE * diff * clamp(this.V / 11.9, 0.3, 1.6);
    this.yawRate += (rT - this.yawRate) * approach(h, 0.5);
    const bankT = Math.atan2(this.V * this.yawRate, G0);
    this.bank += (bankT - this.bank) * approach(h, 0.6);
    this.heading = wrapAngle(this.heading + this.yawRate * h);
    // gusts near terrain (vertical, slow random walk)
    if (turbulence > 0) {
      this.pendGust += (Math.random() * 2 - 1) * turbulence * 6 * h - this.pendGust * h * 0.8;
    } else this.pendGust *= 1 - h;
    // point-mass glider equations (gamma = descent angle)
    const m = JUMPER_MASS;
    const dV = G0 * Math.sin(this.gamma) - D / m;
    const dG = (G0 * Math.cos(this.gamma) - (L / m) * Math.cos(this.bank)) / Math.max(this.V, 2);
    this.V = clamp(this.V + dV * h, 1.5, 40);
    this.gamma = clamp(this.gamma + dG * h, -0.6, 1.5);
    this.gLoad = L / (m * G0);
    // canopy pitch (visual): surge forward when diving, rock back in the flare
    this.pitch += (clamp(-dG * 0.5 + (this.bCL - this.bCD) * 0.6, -0.5, 0.5) - this.pitch) * approach(h, 0.4);
    const ch = Math.cos(this.gamma) * this.V, sv = Math.sin(this.gamma) * this.V;
    const hx = Math.sin(this.heading), hz = -Math.cos(this.heading);
    const v = this.velocity;
    v[0] = hx * ch + s.wind[0];
    // vertical air motion (lee / ridge lift, thermals) is attenuated and bounded: a canopy never hovers
    v[1] = -sv + clamp(s.wind[1] * 0.3, -MAX_AIR_LIFT, MAX_AIR_LIFT) + clamp(this.pendGust, -1, 1);
    v[2] = hz * ch + s.wind[2];
    this.position[0] += v[0] * h; this.position[1] += v[1] * h; this.position[2] += v[2] * h;
  }

  /** Steady horizontal airspeed and sink (m/s) from the current state (for UI / tests). */
  get horizontalAirspeed() { return Math.cos(this.gamma) * this.V; }
  get sinkRate() { return Math.sin(this.gamma) * this.V; }

  /** Ground contact: collapse the canopy (animation over ~2 s). */
  touchdown() {
    if (this.phase === 'open' || this.phase === 'inflating' || this.phase === 'pilot') { this.phase = 'collapsed'; this.t = 0; }
  }

  /** Collapse animation (after touchdown / cut-away). Returns seconds since collapse. */
  stepCollapsed(dt: number): number {
    if (this.phase !== 'collapsed') return 0;
    this.t += dt;
    this.collapse = clamp(this.t / 2.2, 0, 1);
    this.inflation = Math.max(0, 1 - this.t / 1.6);
    return this.t;
  }
}

/** Automatic activation device: fire when still in freefall below AAD_ALTITUDE with a high descent rate. */
export function aadShouldFire(phase: ChutePhase, agl: number, sinkRate: number): boolean {
  return phase === 'packed' && agl < AAD_ALTITUDE && sinkRate > AAD_MIN_SINK;
}

/**
 * Landing classification from the vertical (sink) and horizontal ground speed at touchdown (m/s).
 * steep / obstacle landings are always 'tumble'.
 */
export function classifyLanding(sink: number, horizontal: number, rough = false): LandingKind {
  if (rough) return 'tumble';
  if (sink <= 2.6 && horizontal <= 6.5) return 'standup';
  if (sink <= 4.0 && horizontal <= 9) return 'slide';
  return 'tumble';
}
