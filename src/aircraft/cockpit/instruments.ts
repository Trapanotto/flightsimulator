// Instrument physics: pure functions (testable) + InstrumentModel, which turns an AircraftState into the
// values the gauges/displays show, including lags (VSI, compass, ball, warm-up) and caution logic.
import type { AircraftId, AircraftInfo, AircraftState } from '../../sim/types';

export const M2FT = 3.280839895;
export const MS2KT = 1 / 0.514444;
export const MS2FPM = 196.8503937;
export const RAD2DEG = 180 / Math.PI;
export const DEG2RAD = Math.PI / 180;
/** Magnetic declination in Switzerland (~2026), east positive (deg). Magnetic = true − declination. */
export const DECLINATION_DEG = 3.2;
/** Magnetic dip (inclination) over Switzerland (deg). */
export const DIP_DEG = 63;

const TWO_PI = Math.PI * 2;
export const fin = (x: number, d = 0) => (Number.isFinite(x) ? x : d);
export const clampN = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : Number.isFinite(x) ? x : lo);
/** Normalise degrees to [0, 360). */
export const wrap360 = (d: number) => { d = fin(d) % 360; return d < 0 ? d + 360 : d; };
/** Normalise degrees to (-180, 180]. */
export const wrap180 = (d: number) => { d = wrap360(d); return d > 180 ? d - 360 : d; };

// ---------------------------------------------------------------- quaternion helpers (no allocation)
/** Rotate world vector (x,y,z) into the body frame: out = conj(q) · v. */
export function worldToBody(q: ArrayLike<number>, x: number, y: number, z: number, out: number[] | Float64Array) {
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
}
/** Rotate body vector into the world frame: out = q · v. */
export function bodyToWorld(q: ArrayLike<number>, x: number, y: number, z: number, out: number[] | Float64Array) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
}

export interface Attitude { pitch: number; roll: number; heading: number }
const _u = [0, 0, 0], _f = [0, 0, 0], _bu = [0, 0, 0];
/**
 * Attitude from the body→world quaternion without Euler gimbal flips: pitch/roll come from the world-up
 * vector seen in the body frame (continuous through inverted flight); heading uses the nose direction blended
 * with the body-up vector near the vertical so it stays defined in loops. Radians; heading 0..2π, roll right +.
 */
export function attitudeFromQuat(q: ArrayLike<number>, out: Attitude = { pitch: 0, roll: 0, heading: 0 }): Attitude {
  worldToBody(q, 0, 1, 0, _u); // world up in body coordinates
  out.pitch = Math.asin(clampN(-_u[2], -1, 1));
  const h = Math.hypot(_u[0], _u[1]);
  out.roll = h > 1e-9 ? Math.atan2(-_u[0], _u[1]) : 0;
  bodyToWorld(q, 0, 0, -1, _f); // nose in world
  bodyToWorld(q, 0, 1, 0, _bu); // body up in world
  // nose direction; only near the vertical blend in the body-up vector (belly leads the heading when nose-up)
  const ay = Math.abs(_f[1]), k = ay > 0.98 ? Math.min(1, (ay - 0.98) / 0.019) * _f[1] : 0;
  const hx = _f[0] - _bu[0] * k, hz = _f[2] - _bu[2] * k;
  let hd = Math.hypot(hx, hz) > 1e-12 ? Math.atan2(hx, -hz) : 0;
  if (hd < 0) hd += TWO_PI;
  out.heading = hd;
  return out;
}

/** Rate of turn about the world vertical (rad/s, right turn positive) from the body angular velocity (x pitch-up, y yaw-left, z roll-left). */
export function turnRate(q: ArrayLike<number>, w: ArrayLike<number>): number {
  worldToBody(q, 0, 1, 0, _u);
  // body angular velocity vector in standard right-hand body axes: (wx, wy, wz) already right-handed about +X,+Y,+Z
  return -(w[0] * _u[0] + w[1] * _u[1] + w[2] * _u[2]);
}

/**
 * Turn-coordinator gyro signal (rad/s, right +): rate gyro canted 30° so it senses roll rate as well as yaw rate.
 * Body rates: y = yaw-left, z = roll-left.
 */
export function turnCoordinatorRate(w: ArrayLike<number>, cantDeg = 30): number {
  const c = cantDeg * DEG2RAD;
  return -(w[1] * Math.cos(c) + w[2] * Math.sin(c));
}

/** Standard-rate (3°/s) turn → symbol tilt of 20° (rad). Saturates at ±40°. */
export function tcSymbolAngle(rateRadS: number): number {
  const k = (20 / 3);
  return clampN(rateRadS * RAD2DEG * k, -40, 40) * DEG2RAD;
}

/**
 * Inclinometer ball equilibrium angle (rad, + = ball to the right) from the felt body acceleration (g).
 * The ball sits where the apparent gravity (−specific force) points: skidding right turn → ball left.
 */
export function ballAngle(g: ArrayLike<number>, maxDeg = 16): number {
  const gx = fin(g[0]), gy = fin(g[1], 1);
  const a = Math.atan2(-gx, Math.max(Math.abs(gy), 1e-3) * (gy < 0 ? -1 : 1));
  // inverted: apparent gravity points to the roof – the ball rests against whichever end is lower
  if (gy < 0) return (gx > 0 ? -1 : 1) * maxDeg * DEG2RAD;
  return clampN(a, -maxDeg * DEG2RAD, maxDeg * DEG2RAD);
}

// ---------------------------------------------------------------- altimeter / VSI / ASI dials
/** Indicated altitude (ft) with a Kollsman setting (hPa). The sim air mass is ISA with MSL pressure 1013.25 hPa. */
export function indicatedAltitudeFt(altM: number, qnhHpa = 1013.25): number {
  return fin(altM) * M2FT + (qnhHpa - 1013.25) * 27.3;
}

export interface AltPointers { hundreds: number; thousands: number; tenThousands: number }
/** Three-pointer altimeter angles (rad, clockwise from 12 o'clock). Negative altitudes wind backwards. */
export function altimeterPointers(ft: number, out: AltPointers = { hundreds: 0, thousands: 0, tenThousands: 0 }): AltPointers {
  ft = clampN(ft, -99999, 999999);
  out.hundreds = ((ft % 1000) / 1000) * TWO_PI;
  out.thousands = ((ft % 10000) / 10000) * TWO_PI;
  out.tenThousands = ((ft % 100000) / 100000) * TWO_PI;
  return out;
}

/** C172 vertical speed dial: ±2000 fpm over ±170° (0 at 9 o'clock = −90°), clockwise up. Returns angle from 12 o'clock (rad). */
export function vsiAngle(fpm: number, fullScale = 2000, sweepDeg = 170): number {
  const a = (clampN(fpm, -fullScale * 1.04, fullScale * 1.04) / fullScale) * sweepDeg;
  return (-90 + a) * DEG2RAD;
}

/** Piecewise-linear dial mapping: [value, angleDeg] knots (sorted by value). Clamps at the ends. Returns rad. */
export function dialAngle(v: number, knots: [number, number][]): number {
  v = fin(v);
  if (v <= knots[0][0]) return knots[0][1] * DEG2RAD;
  for (let i = 1; i < knots.length; i++) {
    if (v <= knots[i][0]) {
      const [x0, a0] = knots[i - 1], [x1, a1] = knots[i];
      return (a0 + ((a1 - a0) * (v - x0)) / (x1 - x0)) * DEG2RAD;
    }
  }
  return knots[knots.length - 1][1] * DEG2RAD;
}

/** C172 airspeed indicator scale (knots → deg from 12 o'clock): compressed below 40 kt, 40–200 kt over 310°. */
export const ASI_C172: [number, number][] = [[0, 0], [40, 28], [200, 338], [210, 345]];
export const ASI_STBY: [number, number][] = [[0, 0], [60, 20], [100, 90], [200, 210], [300, 300], [400, 340]];
export const ASI_FA18_STBY: [number, number][] = [[0, 0], [60, 10], [100, 50], [200, 150], [400, 260], [600, 315], [850, 350]];

// ---------------------------------------------------------------- tapes / digits
/** Call `cb(value, offsetUnits)` for every multiple of `step` within ±halfRange of `center` (offset = value − center). */
export function forTape(center: number, step: number, halfRange: number, cb: (value: number, offset: number) => void) {
  center = fin(center);
  if (!(step > 0) || !(halfRange > 0)) return;
  const first = Math.ceil((center - halfRange) / step);
  const last = Math.floor((center + halfRange) / step);
  if (last - first > 400) return;
  for (let k = first; k <= last; k++) {
    const v = k * step;
    cb(Math.abs(v) < 1e-9 ? 0 : v, v - center);
  }
}

export interface Rolling { sign: number; major: number; minor: number; next: number; frac: number }
/**
 * Rolling digit counter as used in altitude/airspeed boxes: the value is split into a major part
 * (|value| / base, floored) and a rolling minor drum in `step` increments with a scroll fraction 0..1.
 * rollingDigits(12345, 20, 100) → major 123, minor 40, next 60, frac 0.25.
 */
export function rollingDigits(value: number, step = 20, base = 100, out: Rolling = { sign: 1, major: 0, minor: 0, next: 0, frac: 0 }): Rolling {
  value = fin(value);
  out.sign = value < 0 ? -1 : 1;
  const a = Math.abs(value);
  out.major = Math.floor(a / base);
  const low = a - out.major * base;
  const m = Math.floor(low / step + 1e-9) * step;
  out.minor = m;
  out.next = (m + step) % base;
  out.frac = clampN((low - m) / step, 0, 1);
  return out;
}

/** Round to the nearest multiple of step. */
export const roundTo = (x: number, step: number) => Math.round(fin(x) / step) * step;
/** Heading as three digits (001..360; 0 → 360 as on compass cards). */
export function fmtHeading(deg: number): string {
  let d = Math.round(wrap360(deg));
  if (d === 0) d = 360;
  return d < 10 ? '00' + d : d < 100 ? '0' + d : String(d);
}
export function pad(n: number, w: number, ch = '0'): string {
  const s = String(Math.abs(Math.trunc(fin(n))));
  return (n < 0 ? '-' : '') + (s.length >= w ? s : ch.repeat(w - s.length) + s);
}
/** "hh:mm:ss" from a local time of day in hours. */
export function fmtClock(hours: number, seconds = true): string {
  const t = ((fin(hours) % 24) + 24) % 24;
  const h = Math.floor(t), m = Math.floor((t - h) * 60), s = Math.floor(((t - h) * 60 - m) * 60);
  return pad(h, 2) + ':' + pad(m, 2) + (seconds ? ':' + pad(s, 2) : '');
}

// ---------------------------------------------------------------- filters
/** Exponential first-order lag towards target. */
export const lag = (cur: number, target: number, dt: number, tau: number) => cur + (target - cur) * (1 - Math.exp(-Math.max(0, dt) / Math.max(1e-4, tau)));

/** Damped second-order follower (ball, compass card). */
export class Spring {
  x = 0;
  v = 0;
  constructor(public omega: number, public zeta: number) {}
  reset(x: number) { this.x = x; this.v = 0; }
  step(target: number, dt: number, wrapDeg = false) {
    let err = target - this.x;
    if (wrapDeg) err = wrap180(err);
    // sub-step for stability at large dt
    const n = Math.max(1, Math.ceil(dt / 0.02));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = this.omega * this.omega * err - 2 * this.zeta * this.omega * this.v;
      this.v += a * h;
      this.x += this.v * h;
      err = target - this.x;
      if (wrapDeg) err = wrap180(err);
    }
    if (wrapDeg) this.x = wrap360(this.x);
    if (!Number.isFinite(this.x)) this.reset(target);
    return this.x;
  }
}

// ---------------------------------------------------------------- engine readouts
export interface EngineReadout {
  running: boolean;
  /** Raw 0..1 engine speed (Ng / N2 / rpm fraction). */
  n: number;
  /** PC-21 */
  torquePct: number;
  ittC: number;
  ngPct: number;
  npRpm: number;
  /** F/A-18 (per engine, both identical) */
  rpmPct: number;
  egtC: number;
  nozPct: number;
  ffPph: number;
  /** Piston */
  rpm: number;
  egtNorm: number;
  ffGph: number;
  /** Common */
  ffKgH: number;
  oilPsi: number;
  oilTempC: number;
  fuelLKg: number;
  fuelRKg: number;
  fuelTotalKg: number;
  fuelFrac: number;
  volts: number;
  amps: number;
  vacuumInHg: number;
  hydPsi: number;
}

export function newEngineReadout(): EngineReadout {
  return {
    running: false, n: 0, torquePct: 0, ittC: 15, ngPct: 0, npRpm: 0, rpmPct: 0, egtC: 15, nozPct: 0, ffPph: 0, rpm: 0, egtNorm: 0, ffGph: 0,
    ffKgH: 0, oilPsi: 0, oilTempC: 15, fuelLKg: 0, fuelRKg: 0, fuelTotalKg: 0, fuelFrac: 0, volts: 24, amps: 0, vacuumInHg: 0, hydPsi: 0,
  };
}

export type GearLight = 'up' | 'transit' | 'down';

// ---------------------------------------------------------------- the model
export class InstrumentModel {
  readonly att: Attitude = { pitch: 0, roll: 0, heading: 0 };
  iasKt = 0;
  tasKt = 0;
  gsKt = 0;
  mach = 0;
  /** Airspeed trend: predicted IAS in 10 s (kt). */
  iasTrendKt = 0;
  altFt = 0;
  qnhHpa = 1013.25;
  readonly altPtr: AltPointers = { hundreds: 0, thousands: 0, tenThousands: 0 };
  radarAltFt = 0;
  vsFpm = 0;
  /** Lagged VSI (fpm). */
  vsiFpm = 0;
  /** Turn rate about the world vertical (deg/s, right +) and turn-coordinator signal (deg/s). */
  turnRateDps = 0;
  tcRateDps = 0;
  tcAngle = 0;
  /** Ball (rad, + right), damped. */
  readonly ball = new Spring(9, 0.35);
  /** Magnetic heading (deg) and heading indicator (DG) (deg). */
  hdgMag = 0;
  hdgTrue = 0;
  dg = 0;
  /** Magnetic compass card heading (deg) + tilt (rad). */
  readonly compass = new Spring(2.2, 0.28);
  compassTiltRoll = 0;
  compassTiltPitch = 0;
  gLoad = 1;
  gMax = 1;
  gMin = 1;
  aoaDeg = 0;
  betaDeg = 0;
  /** Flight path marker angles in the body frame (rad): azimuth (right +) and elevation (up +). */
  fpmAz = 0;
  fpmEl = 0;
  trackTrue = 0;
  windDirFrom = 0;
  windKt = 0;
  timeOfDay = 12;
  clock = '12:00:00';
  readonly eng: EngineReadout = newEngineReadout();
  /** Warnings / cautions */
  stallWarn = false;
  masterCaution = false;
  masterWarning = false;
  lowFuel = false;
  overG = false;
  readonly cas: string[] = [];
  readonly gearLights: [GearLight, GearLight, GearLight] = ['down', 'down', 'down'];
  gearHandleLight = false;
  gearDownLocked = true;
  /** Hobbs / tach time (h). */
  hobbs = 1843.2;
  tachHours = 1611.7;
  flightTime = 0;
  /** Autopilot capture (deg / ft) while engaged. */
  apHdg = 0;
  apAlt = 0;
  apOn = false;
  /** Course for the HSI/CDI: bearing to the nearest airport (deg true) and distance (NM) (set by the map source). */
  brgNearest = 0;
  distNearestNm = 0;
  nearestIdent = '----';
  private first = true;
  private prevIas = 0;
  private wTmp = [0, 0, 0];
  private oilTemp = 15;
  private elapsed = 0;

  constructor(readonly id: AircraftId) {}

  reset() { this.first = true; }

  update(s: AircraftState, info: AircraftInfo, dt: number, timeOfDay: number) {
    dt = clampN(dt, 0, 0.25);
    this.elapsed += dt;
    const first = this.first;
    this.first = false;
    attitudeFromQuat(s.orientation, this.att);
    this.iasKt = clampN(fin(s.ias) * MS2KT, 0, 3000);
    this.tasKt = clampN(fin(s.tas) * MS2KT, 0, 4000);
    this.gsKt = clampN(fin(s.groundSpeed) * MS2KT, 0, 4000);
    this.mach = clampN(fin(s.mach), 0, 10);
    const dIas = dt > 0 ? (this.iasKt - this.prevIas) / dt : 0;
    this.prevIas = this.iasKt;
    this.iasTrendKt = first ? this.iasKt : lag(this.iasTrendKt, this.iasKt + clampN(dIas, -30, 30) * 10, dt, 0.8);
    this.altFt = indicatedAltitudeFt(clampN(s.altitude, -2000, 40000), this.qnhHpa);
    altimeterPointers(this.altFt, this.altPtr);
    this.radarAltFt = clampN(fin(s.agl) * M2FT, 0, 99999);
    this.vsFpm = clampN(fin(s.verticalSpeed) * MS2FPM, -60000, 60000);
    this.vsiFpm = first ? this.vsFpm : lag(this.vsiFpm, this.vsFpm, dt, this.id === 'fa18' ? 0.6 : 1.6);
    const w = s.angularVelocity ?? this.wTmp;
    this.turnRateDps = clampN(turnRate(s.orientation, w) * RAD2DEG, -90, 90);
    const tc = clampN(turnCoordinatorRate(w) * RAD2DEG, -60, 60);
    this.tcRateDps = first ? tc : lag(this.tcRateDps, tc, dt, 0.35);
    this.tcAngle = tcSymbolAngle(this.tcRateDps * DEG2RAD);
    const ballT = ballAngle(s.gForce);
    if (first) this.ball.reset(ballT); else this.ball.step(ballT, dt);
    this.ball.x = clampN(this.ball.x, -0.3, 0.3);
    this.hdgTrue = this.att.heading * RAD2DEG;
    this.hdgMag = wrap360(this.hdgTrue - DECLINATION_DEG);
    this.dg = this.hdgMag;
    // magnetic compass: pendulous card, northerly turning error + acceleration error, damped with overshoot
    const bank = this.att.roll;
    const hm = this.hdgMag * DEG2RAD;
    const turnErr = -Math.atan(Math.tan(DIP_DEG * DEG2RAD) * Math.sin(clampN(bank, -0.6, 0.6))) * Math.cos(hm) * 0.55;
    const accErr = -clampN(dIas * 0.51444 / 9.81, -0.5, 0.5) * Math.sin(hm) * 0.6;
    const target = wrap360(this.hdgMag + (turnErr + accErr) * RAD2DEG);
    if (first) this.compass.reset(target); else this.compass.step(target, dt, true);
    this.compassTiltRoll = lag(this.compassTiltRoll, clampN(bank, -0.3, 0.3), dt, 0.5);
    this.compassTiltPitch = lag(this.compassTiltPitch, clampN(this.att.pitch * 0.5 + dIas * 0.004, -0.25, 0.25), dt, 0.6);
    // g, aoa, sideslip
    this.gLoad = clampN(fin(s.gForce[1], 1), -15, 15);
    if (first) { this.gMax = Math.max(1, this.gLoad); this.gMin = Math.min(1, this.gLoad); }
    else { this.gMax = Math.max(this.gMax, this.gLoad); this.gMin = Math.min(this.gMin, this.gLoad); }
    this.aoaDeg = clampN(fin(s.aoa) * RAD2DEG, -90, 90);
    this.betaDeg = clampN(fin(s.sideslip) * RAD2DEG, -90, 90);
    // flight path marker: velocity in body axes
    const v = s.velocity;
    const sp = Math.hypot(fin(v[0]), fin(v[1]), fin(v[2]));
    if (sp > 2) {
      worldToBody(s.orientation, v[0], v[1], v[2], this.wTmp);
      const fwd = -this.wTmp[2];
      this.fpmAz = Math.atan2(this.wTmp[0], Math.max(fwd, 1e-3));
      this.fpmEl = Math.atan2(this.wTmp[1], Math.max(fwd, 1e-3));
      if (fwd <= 0) { this.fpmAz = 0; this.fpmEl = 0; }
      let tr = Math.atan2(fin(v[0]), -fin(v[2])) * RAD2DEG;
      if (Math.hypot(v[0], v[2]) < 1) tr = this.hdgTrue;
      this.trackTrue = wrap360(tr);
    } else {
      this.fpmAz = 0; this.fpmEl = -this.aoaDeg * 0; this.trackTrue = this.hdgTrue;
    }
    this.fpmAz = clampN(this.fpmAz, -0.5, 0.5);
    this.fpmEl = clampN(this.fpmEl, -0.5, 0.5);
    const wa = s.windAtAircraft;
    if (wa) {
      this.windKt = clampN(Math.hypot(fin(wa[0]), fin(wa[2])) * MS2KT, 0, 300);
      this.windDirFrom = wrap360(Math.atan2(-fin(wa[0]), fin(wa[2])) * RAD2DEG);
    }
    this.timeOfDay = ((fin(timeOfDay, 12) % 24) + 24) % 24;
    this.clock = fmtClock(this.timeOfDay);
    // autopilot capture
    const ap = !!s.controls?.autopilot;
    if (ap && !this.apOn) { this.apHdg = this.hdgMag; this.apAlt = roundTo(this.altFt, 100); }
    this.apOn = ap;
    this.updateEngine(s, dt, first);
    this.updateWarnings(s, info);
    if (s.engineRunning) { this.hobbs += dt / 3600; this.tachHours += (dt / 3600) * clampN(this.eng.rpm / 2400, 0, 1.2); }
    if (!s.onGround) this.flightTime += dt;
  }

  private updateEngine(s: AircraftState, dt: number, first: boolean) {
    const e = this.eng;
    const n = clampN(fin(s.engineN), 0, 1.2);
    const run = !!s.engineRunning;
    e.running = run;
    e.n = n;
    const ffKgS = clampN(fin(s.fuelFlow), 0, 50);
    e.ffKgH = ffKgS * 3600;
    const fuel = clampN(fin(s.fuel), 0, 1e6), cap = Math.max(1, fin(s.fuelCapacity, 1));
    e.fuelTotalKg = fuel;
    e.fuelFrac = clampN(fuel / cap, 0, 1);
    // small asymmetric imbalance for visual realism (left tank feeds slightly faster)
    e.fuelLKg = fuel * 0.5 * (1 + 0.012 * Math.sin(this.elapsed * 0.01));
    e.fuelRKg = fuel - e.fuelLKg;
    if (this.id === 'pc21') {
      const ngIdle = 0.6;
      const x = clampN((n - ngIdle) / (1 - ngIdle), 0, 1);
      e.ngPct = n * 104;
      e.torquePct = run ? clampN(6 + 94 * Math.pow(x, 1.25) * (0.55 + 0.45 * clampN(this.iasKt / 170, 0, 1)), 0, 120) : 0;
      e.ittC = run ? 520 + 260 * x + 40 * x * x : lag(e.ittC, 20, dt, 30);
      e.npRpm = clampN(fin(s.propRpm), 0, 3000);
      e.rpm = e.npRpm;
      e.oilPsi = run ? 85 + 25 * x : lag(e.oilPsi, 0, dt, 3);
      e.hydPsi = run ? 3000 : lag(e.hydPsi, 0, dt, 20);
      e.volts = run ? 28.2 : 24.1;
      e.amps = run ? 35 + 20 * (1 - x) : -12;
    } else if (this.id === 'fa18') {
      const ab = clampN(fin(s.afterburner), 0, 1);
      e.rpmPct = n * 100;
      const x = clampN((n - 0.68) / 0.32, 0, 1);
      e.egtC = run ? 380 + 420 * Math.pow(x, 1.6) + 60 * ab : lag(e.egtC, 20, dt, 40);
      // nozzle: open at idle (~80 %), closing towards MIL (~5 %), opening again with afterburner (to 100 %)
      e.nozPct = run ? clampN(80 * (1 - x) + 5 * x + 95 * ab, 0, 100) : 0;
      e.ffPph = (ffKgS * 3600 * 2.20462) / 2;
      e.oilPsi = run ? 40 + 50 * x : lag(e.oilPsi, 0, dt, 3);
      e.hydPsi = run ? 3000 : 0;
      e.rpm = e.rpmPct;
      e.volts = run ? 28 : 24;
    } else {
      const rpm = clampN(fin(s.propRpm), 0, 3500);
      e.rpm = rpm;
      e.n = rpm / 2700;
      const thr = clampN(fin(s.throttle), 0, 1);
      e.ffGph = (ffKgS * 3600) / 0.72 / 3.785;
      // EGT: rises with power, slightly lean of peak at cruise
      e.egtNorm = run ? clampN(0.35 + 0.45 * thr + 0.1 * clampN(rpm / 2700, 0, 1), 0, 1) : lag(e.egtNorm, 0, dt, 25);
      e.oilPsi = run ? clampN(25 + 50 * clampN(rpm / 2400, 0, 1.1), 0, 115) : lag(e.oilPsi, 0, dt, 2);
      e.vacuumInHg = run ? clampN(4.0 + 1.3 * clampN((rpm - 700) / 1600, 0, 1), 0, 6.5) : lag(e.vacuumInHg, 0, dt, 2);
      e.amps = run ? clampN(4 + 10 * Math.exp(-this.elapsed / 60), 0, 60) : -8;
      e.volts = run ? 28.0 : 24.2;
    }
    // oil temperature warm-up (°C)
    const target = run ? (this.id === 'c172' || this.id === 'c172f' ? 82 + 10 * clampN(e.rpm / 2700, 0, 1) : 70 + 20 * n) : 15;
    if (first && run) this.oilTemp = target;
    this.oilTemp = lag(this.oilTemp, target, dt, run ? 180 : 600);
    e.oilTempC = this.oilTemp;
  }

  private updateWarnings(s: AircraftState, info: AircraftInfo) {
    const g = clampN(fin(s.gear), 0, 1);
    const light: GearLight = g >= 0.999 ? 'down' : g <= 0.001 ? 'up' : 'transit';
    // nose locks first on extension, last on retraction (visual sequencing)
    const lead = clampN(g * 1.08, 0, 1), lagd = clampN(g * 0.96, 0, 1);
    const lt = (x: number): GearLight => (x >= 0.999 ? 'down' : x <= 0.001 ? 'up' : 'transit');
    this.gearLights[0] = info.retractableGear ? lt(lead) : 'down';
    this.gearLights[1] = info.retractableGear ? light : 'down';
    this.gearLights[2] = info.retractableGear ? lt(g < 1 ? lagd : 1) : 'down';
    const handleDown = s.controls?.gearDown ?? true;
    this.gearDownLocked = light === 'down';
    // gear warning: transit, or low/slow with gear up
    const lowSlowUp = info.retractableGear && light !== 'down' && !s.onGround && this.radarAltFt < 1000 && this.iasKt < info.vapp * MS2KT * 1.05 && this.vsFpm < -250;
    this.gearHandleLight = info.retractableGear && (light === 'transit' || handleDown !== (light === 'down') || lowSlowUp);
    this.stallWarn = !!s.stalled || fin(s.buffet) > 0.05;
    this.lowFuel = this.eng.fuelFrac < 0.1;
    this.overG = this.gLoad > info.maxG || this.gLoad < info.minG;
    this.cas.length = 0;
    if (s.stalled) this.cas.push('STALL');
    if (s.overspeed) this.cas.push('OVERSPEED');
    if (this.overG) this.cas.push('OVER G');
    if (this.lowFuel) this.cas.push('FUEL LOW');
    if (!s.engineRunning) this.cas.push(this.id === 'fa18' ? 'L GEN  R GEN' : 'ENGINE');
    if (this.eng.oilPsi < 20 && !s.engineRunning) this.cas.push('OIL PRESS');
    if (this.gearHandleLight) this.cas.push('GEAR');
    if (s.controls?.parkingBrake) this.cas.push('PARK BRK');
    if (s.speedBrake > 0.05) this.cas.push('SPD BRK');
    if (s.controls?.autopilot) this.cas.push('AP ENGD');
    this.masterWarning = !!s.stalled || !!s.overspeed || this.overG || (!s.engineRunning && !s.onGround);
    this.masterCaution = this.masterWarning || this.lowFuel || !!s.overspeed || this.gearHandleLight;
  }
}

// ---------------------------------------------------------------- gnomonic HUD projection
/**
 * Project a world direction into HUD tangent-plane coordinates (tan units, x right, y up) for the body
 * attitude q, with the HUD boresight along body −Z depressed by `depRad`. Returns false if behind.
 */
export function hudProject(q: ArrayLike<number>, wx: number, wy: number, wz: number, depRad: number, out: number[] | Float64Array): boolean {
  worldToBody(q, wx, wy, wz, out);
  // rotate about body X by +dep so a direction depressed by dep maps to the HUD centre
  const c = Math.cos(depRad), s = Math.sin(depRad);
  const y = out[1] * c - out[2] * s, z = out[1] * s + out[2] * c;
  const f = -z;
  if (f <= 1e-4) return false;
  out[0] = out[0] / f;
  out[1] = y / f;
  return true;
}
