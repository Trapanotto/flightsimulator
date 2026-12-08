// Skydiver freefall: point mass with pose-dependent drag/lift, ISA density (via an AirSampler),
// wind, and a relative-wind-aligned body attitude that tumbles after an unstable exit and
// stabilises within ~3 s. Pure logic (no engine dependency).
import { clamp, quat, v3, type Quat, type Vec3 } from '../core/math';
import { G0, RHO0 } from '../sim/atmosphere';
import { createAirSample, type AirSample, type AirSampler } from '../sim/env';
import { approach, qErrorWorld, qFromBasis, qIntegrateWorld, wrapAngle } from './mathx';

/** Jumper + rig mass (kg). */
export const JUMPER_MASS = 95;
/** Sea-level terminal velocities the drag areas are calibrated to (m/s). */
export const VT_BELLY = 55;
export const VT_HEADDOWN = 85;
/** Tracking: vertical (= horizontal, glide 1:1) sea-level speed. */
export const VT_TRACK_VERTICAL = 45;

const W = JUMPER_MASS * G0;
/** Drag areas CdA (m²) from v_t = sqrt(2 m g / (rho CdA)). */
export const CDA_BELLY = (2 * W) / (RHO0 * VT_BELLY * VT_BELLY);
export const CDA_HEADDOWN = (2 * W) / (RHO0 * VT_HEADDOWN * VT_HEADDOWN);
/** Tracking: CdA = ClA (L/D = 1) chosen so the 45° glide has VT_TRACK_VERTICAL sink. */
export const CA_TRACK = (2 * W) / (RHO0 * 2 * VT_TRACK_VERTICAL * VT_TRACK_VERTICAL * Math.SQRT2);

/** Controls in freefall (−1..1 axes). */
export interface FreefallControls {
  /** −1 = track forward (W), +1 = backslide (S). */
  pitch: number;
  /** Turn: −1 left, +1 right. */
  turn: number;
  /** Side slide: −1 left, +1 right. */
  slide: number;
  /** Head-down dive (Shift). */
  headDown: boolean;
}
export function createFreefallControls(): FreefallControls { return { pitch: 0, turn: 0, slide: 0, headDown: false }; }

/** Smoothed body configuration (0..1 blends). */
export interface FreefallPose { track: number; backslide: number; headDown: number; slide: number }

const SUBSTEP = 1 / 120;
const _bx = v3(), _by = v3(), _bz = v3(), _err = [0, 0, 0];

export class FreefallBody {
  readonly position: Vec3 = v3();
  readonly velocity: Vec3 = v3();
  /** Figure frame → world (+Y head, −Z face/belly direction). */
  readonly orientation: Quat = quat();
  /** World angular velocity (rad/s). */
  readonly angularVelocity: Vec3 = v3();
  /** Heading the jumper "faces" (head direction projected, rad). */
  heading = 0;
  readonly pose: FreefallPose = { track: 0, backslide: 0, headDown: 0, slide: 0 };
  /** 0 = tumbling, 1 = stable (ramps up after exit). */
  stability = 1;
  /** Extra drag area (pilot chute / inflating canopy added by the parachute), m². */
  extraDragArea = 0;
  /** Rocket (ejection seat) acceleration in m/s² along `thrustDir`, active for thrustTime seconds. */
  thrustAccel = 0;
  thrustTime = 0;
  readonly thrustDir: Vec3 = v3(0, 1, 0);
  // ---- outputs
  readonly air: AirSample = createAirSample();
  /** Relative wind speed (m/s), dynamic pressure (Pa), felt load (g). */
  airspeed = 0;
  dynamicPressure = 0;
  gLoad = 1;
  readonly acceleration: Vec3 = v3();
  private acc = 0;
  private readonly target: Quat = quat();
  private readonly vRel = v3();

  /** Start falling: world position/velocity, initial attitude and tumble rate; instability 0..1. */
  start(pos: ArrayLike<number>, vel: ArrayLike<number>, heading: number, attitude: ArrayLike<number> | null, angVel: ArrayLike<number> | null, instability: number) {
    for (let i = 0; i < 3; i++) { this.position[i] = pos[i]; this.velocity[i] = vel[i]; this.angularVelocity[i] = angVel ? angVel[i] : 0; }
    this.heading = heading;
    if (attitude) { for (let i = 0; i < 4; i++) this.orientation[i] = attitude[i]; }
    else { this.computeTarget(this.orientation); }
    this.stability = 1 - clamp(instability, 0, 1);
    this.pose.track = this.pose.backslide = this.pose.headDown = this.pose.slide = 0;
    this.extraDragArea = 0;
    this.thrustTime = 0;
    this.acc = 0;
  }

  /** Effective drag area (m²) and lift area for the current pose. */
  dragArea(): number {
    const p = this.pose;
    let cd = CDA_BELLY + (CA_TRACK - CDA_BELLY) * p.track;
    cd += (CDA_HEADDOWN - cd) * p.headDown;
    cd *= 1 + 0.08 * p.backslide;
    // tumbling presents a changing, on average larger area
    cd *= 1 + 0.25 * (1 - this.stability);
    return cd + this.extraDragArea;
  }
  liftArea(): number {
    const p = this.pose;
    return (CA_TRACK * p.track - 0.12 * p.backslide) * (1 - p.headDown) * this.stability;
  }

  step(dt: number, c: FreefallControls, air: AirSampler) {
    if (dt <= 0) return;
    // pose blending (body reconfiguration ≈ 0.6 s)
    const k = approach(dt, 0.6), p = this.pose;
    p.track += (clamp(-c.pitch, 0, 1) * (c.headDown ? 0 : 1) - p.track) * k;
    p.backslide += (clamp(c.pitch, 0, 1) * (c.headDown ? 0 : 1) - p.backslide) * k;
    p.headDown += ((c.headDown ? 1 : 0) - p.headDown) * approach(dt, 1.2);
    p.slide += (clamp(c.slide, -1, 1) - p.slide) * k;
    // turns: fast on belly, slower in a track, head-down carves slowly
    const turnRate = 1.7 * (1 - 0.6 * p.track) * (1 - 0.5 * p.headDown) * this.stability;
    this.heading = wrapAngle(this.heading + clamp(c.turn, -1, 1) * turnRate * dt);
    this.stability = Math.min(1, this.stability + dt / 3);

    this.acc += dt;
    let n = 0;
    while (this.acc >= SUBSTEP && n < 40) { this.substep(SUBSTEP, air); this.acc -= SUBSTEP; n++; }
    if (n >= 40) this.acc = 0;
  }

  private substep(h: number, air: AirSampler) {
    const v = this.velocity, a = this.acceleration;
    const s = air.sample(this.position, h, this.airspeed, 1.8, this.air);
    const vr = this.vRel;
    vr[0] = v[0] - s.wind[0]; vr[1] = v[1] - s.wind[1]; vr[2] = v[2] - s.wind[2];
    const V = Math.hypot(vr[0], vr[1], vr[2]);
    const q = 0.5 * s.density * V * V;
    this.airspeed = V; this.dynamicPressure = q;
    a[0] = 0; a[1] = 0; a[2] = 0;
    if (V > 1e-3) {
      const ux = vr[0] / V, uy = vr[1] / V, uz = vr[2] / V;
      const D = (q * this.dragArea()) / JUMPER_MASS;
      a[0] -= D * ux; a[1] -= D * uy; a[2] -= D * uz;
      // lift towards the heading (tracking) perpendicular to the relative wind
      const hx = Math.sin(this.heading), hz = -Math.cos(this.heading);
      let lx = hx - (hx * ux + hz * uz) * ux, ly = -(hx * ux + hz * uz) * uy, lz = hz - (hx * ux + hz * uz) * uz;
      const ll = Math.hypot(lx, ly, lz);
      const L = (q * this.liftArea()) / JUMPER_MASS;
      if (ll > 1e-6 && L !== 0) { a[0] += (L * lx) / ll; a[1] += (L * ly) / ll; a[2] += (L * lz) / ll; }
      // side slide: lateral force (right of heading)
      const Ls = (q * 0.06 * this.pose.slide * this.stability) / JUMPER_MASS;
      a[0] += Ls * -hz; a[2] += Ls * hx;
    }
    if (this.thrustTime > 0) {
      const f = Math.min(h, this.thrustTime) / h;
      a[0] += this.thrustDir[0] * this.thrustAccel * f; a[1] += this.thrustDir[1] * this.thrustAccel * f; a[2] += this.thrustDir[2] * this.thrustAccel * f;
      this.thrustTime -= h;
    }
    this.gLoad = Math.hypot(a[0], a[1], a[2]) / G0;
    a[1] -= G0;
    v[0] += a[0] * h; v[1] += a[1] * h; v[2] += a[2] * h;
    this.position[0] += v[0] * h; this.position[1] += v[1] * h; this.position[2] += v[2] * h;
    this.attitude(h, V);
  }

  /** Target attitude: belly faces the relative wind, head towards the heading, pitched by the pose. */
  computeTarget(out: Quat): Quat {
    const vr = this.vRel;
    const V = Math.hypot(vr[0], vr[1], vr[2]);
    // belly direction b (figure −Z) = direction of motion through the air (default: down)
    let bx = 0, by = -1, bz = 0;
    if (V > 2) { bx = vr[0] / V; by = vr[1] / V; bz = vr[2] / V; }
    const hx = Math.sin(this.heading), hz = -Math.cos(this.heading);
    // head = heading projected perpendicular to b
    const d = hx * bx + hz * bz;
    let ux = hx - d * bx, uy = -d * by, uz = hz - d * bz;
    let ul = Math.hypot(ux, uy, uz);
    if (ul < 1e-4) { ux = 0; uy = 1; uz = 0; const d2 = by; ux -= d2 * bx; uy -= d2 * by; uz -= d2 * bz; ul = Math.hypot(ux, uy, uz) || 1; }
    ux /= ul; uy /= ul; uz /= ul;
    // pose pitch: track ≈ 12° head-low, backslide 8° head-high, head-down 90°
    const p = this.pose;
    const th = 0.21 * p.track - 0.14 * p.backslide + (Math.PI / 2 - 0.21 * p.track) * p.headDown;
    const c = Math.cos(th), s = Math.sin(th);
    // head' = head·c + b·s, belly' = b·c − head·s
    const hdx = ux * c + bx * s, hdy = uy * c + by * s, hdz = uz * c + bz * s;
    const blx = bx * c - ux * s, bly = by * c - uy * s, blz = bz * c - uz * s;
    // figure axes: Y = head, Z = −belly, X = Y × Z
    _by[0] = hdx; _by[1] = hdy; _by[2] = hdz;
    _bz[0] = -blx; _bz[1] = -bly; _bz[2] = -blz;
    _bx[0] = _by[1] * _bz[2] - _by[2] * _bz[1];
    _bx[1] = _by[2] * _bz[0] - _by[0] * _bz[2];
    _bx[2] = _by[0] * _bz[1] - _by[1] * _bz[0];
    return qFromBasis(out, _bx, _by, _bz);
  }

  private attitude(h: number, V: number) {
    this.computeTarget(this.target);
    const e = qErrorWorld(_err, this.orientation, this.target);
    const w = this.angularVelocity;
    // aerodynamic authority grows with dynamic pressure; a tumbling jumper has little control
    const auth = clamp(V / 25, 0.15, 1) * (0.25 + 0.75 * this.stability);
    const kp = 9 * auth, kd = 5.5 * Math.sqrt(auth);
    for (let i = 0; i < 3; i++) w[i] += (kp * e[i] - kd * w[i]) * h;
    qIntegrateWorld(this.orientation, w, h);
  }

  /** Angle (rad) between the current attitude and the stable target attitude. */
  attitudeError(): number {
    this.computeTarget(this.target);
    const e = qErrorWorld(_err, this.orientation, this.target);
    return Math.hypot(e[0], e[1], e[2]);
  }
}

/** Sea-level-equivalent terminal velocity for a drag area at density rho. */
export function terminalVelocity(cda: number, rho: number, mass = JUMPER_MASS): number {
  return Math.sqrt((2 * mass * G0) / (rho * cda));
}
