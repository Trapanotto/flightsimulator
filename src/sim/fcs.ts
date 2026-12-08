// Flight control laws: mechanical (reduced authority at high dynamic pressure = finite pilot
// force), F/A-18-style fly-by-wire (g-command with gravity/bank compensation, AoA and g
// limiter, roll-rate command, yaw damper + sideslip feedback; PA mode = pitch-rate command
// attitude hold) and a heading/altitude-hold autopilot that drives the same stick inputs.
import { clamp, wrapPi } from '../core/math';
import type { AircraftDef, AirbusLawDef, FbwDef } from './defs';
import { G0 } from './atmosphere';

export interface FlightData {
  qbar: number;
  tas: number;
  alpha: number;
  beta: number;
  /** body-y specific force in g (1 in level flight) */
  nz: number;
  /** body rates: roll right, pitch up, yaw right (rad/s) */
  p: number;
  q: number;
  r: number;
  theta: number;
  phi: number;
  heading: number;
  altitude: number;
  vs: number;
  onGround: boolean;
  gearLever: boolean;
  /** CAS (m/s), Mach, radio height of the lowest wheel (m, 1e9 if unknown), flap lever position 0..1 */
  ias: number;
  mach: number;
  agl: number;
  flaps: number;
}

export interface StickInput { pitch: number; roll: number; yaw: number; trim: number }

export class Fcs {
  /** commanded surface deflections (rad): elevator (+ nose up), aileron (+ roll right), rudder (+ nose right) */
  elev = 0;
  ail = 0;
  rud = 0;
  /** lateral/longitudinal trim offsets set by the trim solver (rad) */
  trimElev = 0;
  trimAil = 0;
  trimRud = 0;
  /** FBW integrators */
  iPitch = 0;
  iRoll = 0;
  /** Airbus law: alpha-floor active (autothrust TOGA), alpha / high-speed protection, flare mode */
  alphaFloor = false;
  protAlpha = false;
  protSpeed = false;
  flare = false;
  private inFlight = false;
  private holding = false;
  private phiHold = 0;
  private flareRef = 0;
  private floorTimer = 0;
  private lastIas = 0;
  private lastMach = 0;
  private iasDot = 0;
  private machDot = 0;
  private lastAlpha = 0;
  private alphaDot = 0;
  constructor(public def: AircraftDef) {}

  reset() {
    this.iPitch = this.trimElev; this.iRoll = 0;
    this.resetLaw();
  }
  /** clear the Airbus-law modes (protections, flare, bank hold, speed trend) */
  resetLaw() {
    this.alphaFloor = this.protAlpha = this.protSpeed = this.flare = this.inFlight = this.holding = false;
    this.iasDot = this.machDot = 0;
  }

  update(dt: number, s: StickInput, fd: FlightData) {
    const f = this.def.fcs;
    if (f.kind === 'mechanical' || !f.fbw) {
      const k = 1 / Math.sqrt(1 + fd.qbar / f.qForce);
      const pe = s.pitch >= 0 ? s.pitch * f.elevUp : s.pitch * f.elevDown;
      this.elev = clamp(pe * k + s.trim * f.trimRange + this.trimElev, -f.elevDown, f.elevUp);
      this.ail = clamp(s.roll * f.aileron * k + this.trimAil, -f.aileron, f.aileron);
      this.rud = clamp(s.yaw * f.rudder * k + this.trimRud, -f.rudder, f.rudder);
      return;
    }
    const w = f.fbw;
    if (w.law === 'airbus' && w.airbus) { this.airbus(dt, s, fd, w, w.airbus); return; }
    const sc = w.qRef / Math.max(fd.qbar, 3000);
    if (fd.onGround && fd.tas < 70) {
      // weight on wheels: direct mode, integrators follow
      this.elev = clamp((s.pitch >= 0 ? s.pitch * f.elevUp : s.pitch * f.elevDown) + this.trimElev, -f.elevDown, f.elevUp);
      this.iPitch = this.elev;
      this.iRoll = 0;
      this.ail = s.roll * f.aileron * 0.6;
      this.rud = s.yaw * f.rudder;
      return;
    }
    // ---------------- pitch
    let e: number, elev: number;
    if (fd.gearLever) {
      let qCmd = s.pitch * w.qMaxPA + s.trim * 0.03;
      if (fd.alpha > w.alphaMaxPA - 3 * Math.PI / 180) qCmd = Math.min(qCmd, 1.5 * (w.alphaMaxPA - fd.alpha));
      if (fd.alpha < -8 * Math.PI / 180) qCmd = Math.max(qCmd, 1.5 * (-8 * Math.PI / 180 - fd.alpha));
      e = qCmd - fd.q;
      elev = this.iPitch + w.kqPA * sc * e;
      this.integratePitch(w.kiPA * sc * e * dt, elev);
    } else {
      const cphi = Math.cos(fd.phi);
      const base = Math.cos(fd.theta) * (cphi >= 0.5 ? 1 / cphi : 4 * Math.max(cphi, 0));
      let nCmd = s.pitch >= 0 ? base + s.pitch * (w.nMax - base) : base - s.pitch * (w.nMin - base);
      nCmd += s.trim * 0.5;
      // AoA limiter (soft) and negative AoA limit
      const aMargin = w.alphaMax - fd.alpha;
      if (aMargin < 6 * Math.PI / 180) nCmd = Math.min(nCmd, fd.nz + 12 * aMargin - 0.6 * fd.q * fd.tas / G0 * 0.1);
      if (fd.alpha < -10 * Math.PI / 180) nCmd = Math.max(nCmd, fd.nz + 12 * (-10 * Math.PI / 180 - fd.alpha));
      nCmd = clamp(nCmd, w.nMin, w.nMax);
      e = nCmd - fd.nz;
      elev = this.iPitch + w.kn * sc * e - w.kq * sc * fd.q;
      this.integratePitch(w.ki * sc * e * dt, elev);
    }
    this.elev = clamp(elev, -f.elevDown, f.elevUp);
    // ---------------- roll: rate command, attitude hold
    const pMax = (fd.gearLever ? w.pMaxPA : w.pMax) * Math.min(1, fd.qbar / 5000);
    const ep = s.roll * pMax - fd.p;
    this.iRoll = clamp(this.iRoll + w.rollKi * sc * ep * dt, -0.3 * f.aileron, 0.3 * f.aileron);
    this.ail = clamp(w.rollKp * sc * ep + this.iRoll, -f.aileron, f.aileron);
    // ---------------- yaw: pedals + sideslip feedback + yaw damper (turn-compensated)
    const rExp = (G0 * Math.sin(fd.phi) * Math.cos(fd.theta)) / Math.max(fd.tas, 30);
    const sy = Math.min(sc, 4);
    this.rud = clamp(s.yaw * f.rudder + w.yawKb * sy * fd.beta - w.yawKr * sy * (fd.r - rExp) * 0.3, -f.rudder, f.rudder);
  }

  /**
   * Airbus normal law. Pitch: C* (load factor + pitch rate) demand with automatic trim (the
   * integrator plays the trimmable horizontal stabiliser), stick neutral = 1 g flight-path hold
   * (bank-compensated up to 33°); pitch attitude limits; alpha protection (stick commands AoA
   * between alpha prot and alpha max, alpha floor → TOGA); high-speed protection (nose-up demand,
   * reduced nose-down authority, wings-level tendency); flare mode below 50 ft. Roll: rate
   * demand (15°/s), bank hold to 33°, spiral stability beyond, 67° hard limit. Yaw: turn
   * coordination + yaw damper. On the ground: direct law (stabiliser trim held).
   */
  private airbus(dt: number, s: StickInput, fd: FlightData, w: FbwDef, a: AirbusLawDef) {
    const f = this.def.fcs, D = Math.PI / 180;
    const det = this.def.flapDetents;
    const lim = (v: number | number[]) => (typeof v === 'number' ? v : interpArr(det, v, fd.flaps));
    if (fd.onGround) {
      this.inFlight = false; this.flare = false; this.protAlpha = false; this.protSpeed = false; this.alphaFloor = false; this.holding = false;
      // THS to the take-off setting (also after landing)
      const gt = a.groundTrim ?? 0;
      this.iPitch += clamp(gt - this.iPitch, -0.5 * D * dt, 0.5 * D * dt);
      this.lastIas = fd.ias; this.lastMach = fd.mach; this.iasDot = this.machDot = 0;
      this.elev = clamp(this.iPitch + (s.pitch >= 0 ? s.pitch * f.elevUp : s.pitch * f.elevDown), -f.elevDown, f.elevUp);
      this.iRoll = 0;
      this.ail = s.roll * f.aileron;
      this.rud = s.yaw * f.rudder;
      return;
    }
    if (!this.inFlight) {
      this.inFlight = true; this.iPitch = this.elev; this.iRoll = 0; this.holding = false;
      this.lastIas = fd.ias; this.lastMach = fd.mach; this.iasDot = this.machDot = 0;
      this.lastAlpha = fd.alpha; this.alphaDot = 0;
    }
    const sc = w.qRef / Math.max(fd.qbar, 2000);
    const V = Math.max(fd.tas, 40);
    const th = fd.theta, phi = fd.phi;
    const flapsOut = fd.flaps > 0.05;
    const nMax = flapsOut ? a.nMaxFlaps : w.nMax, nMin = flapsOut ? a.nMinFlaps : w.nMin;
    // ---- protections state
    const aProt = lim(a.alphaProt), aFloor = lim(a.alphaFloor), aMax = lim(a.alphaMax);
    const KTS = 0.514444;
    // speed trend (smoothed) for anticipation
    if (dt > 0) {
      const k = Math.min(1, dt / 1.5);
      this.iasDot += ((fd.ias - this.lastIas) / dt - this.iasDot) * k;
      this.machDot += ((fd.mach - this.lastMach) / dt - this.machDot) * k;
    }
    this.lastIas = fd.ias; this.lastMach = fd.mach;
    if (dt > 0) this.alphaDot += ((fd.alpha - this.lastAlpha) / dt - this.alphaDot) * Math.min(1, dt / 0.15);
    this.lastAlpha = fd.alpha;
    const ad = this.alphaDot;
    const iasP = fd.ias + 6 * Math.max(0, this.iasDot), machP = fd.mach + 6 * Math.max(0, this.machDot);
    const hs = Math.max((iasP - a.vmo) / (10 * KTS), (machP - a.mmo) / 0.025);
    this.protSpeed = hs > 0;
    if (fd.alpha > aProt || fd.alpha + 1.2 * ad > aProt) this.protAlpha = true;
    if (this.protAlpha && (s.pitch < -0.3 || (fd.alpha < aProt - 2 * D && s.pitch <= 0.05))) this.protAlpha = false;
    if (fd.alpha > aFloor && fd.agl > 30) { this.alphaFloor = true; this.floorTimer = 0; }
    if (this.alphaFloor) { this.floorTimer += dt; if (fd.alpha < aProt - 3 * D && this.floorTimer > 5) this.alphaFloor = false; }
    // ---- pitch: load-factor demand
    const base = Math.cos(th) / Math.cos(Math.min(Math.abs(phi), a.bankHold));
    let sp = s.pitch;
    if (hs > 0 && sp < 0) sp *= clamp(1 - hs, 0, 1);
    let nCmd = sp >= 0 ? base + sp * (nMax - base) : base - sp * (nMin - base);
    // flare: attitude memorised at 50 ft, then a gentle nose-down demand (pilot pulls to flare)
    if (fd.gearLever && fd.flaps > 0.5 && fd.agl < a.flareAgl && fd.vs < 0.5) {
      if (!this.flare) { this.flare = true; this.flareRef = th; }
    } else if (fd.agl > a.flareAgl + 10 || !fd.gearLever) this.flare = false;
    if (this.flare) {
      this.flareRef -= (2 * D / 8) * dt;
      const qCmd = s.pitch * 4 * D + 0.6 * (this.flareRef - th);
      nCmd = Math.cos(th) + (V * qCmd) / G0;
    }
    if (hs > 0) nCmd += 0.8 * Math.min(hs, 2);
    if (this.protAlpha) {
      // stick commands AoA: neutral = alpha prot, full aft = alpha max
      const aCmd = aProt + Math.max(0, s.pitch) * (aMax - 0.5 * D - aProt);
      const nA = fd.nz + 10 * (aCmd - fd.alpha - 1.2 * ad);
      nCmd = s.pitch < -0.05 ? Math.min(nCmd, nA) : nA;
    }
    // pitch attitude limits (fade the demanded pitch rate to zero at the limit)
    nCmd = Math.min(nCmd, base + (V / G0) * (0.4 * (a.pitchMax - th) - 0.8 * fd.q));
    nCmd = Math.max(nCmd, base + (V / G0) * (0.4 * (a.pitchMin - th) - 0.8 * fd.q));
    nCmd = clamp(nCmd, nMin, nMax);
    const e = nCmd - fd.nz;
    let elev = this.iPitch + w.kn * sc * e - (this.protAlpha ? 0.3 : 1) * w.kq * sc * fd.q;
    if (this.protAlpha) {
      // direct AoA feedback while the protection is active (fast, no integrator lag)
      const aCmd = aProt + Math.max(0, s.pitch) * (aMax - 0.5 * D - aProt);
      elev += 2.0 * Math.min(sc, 6) * Math.min(0, aCmd - fd.alpha - 0.6 * ad);
    }
    this.integratePitch(w.ki * sc * e * dt, elev);
    this.elev = clamp(elev, -f.elevDown, f.elevUp);
    // ---- roll: rate demand, bank hold, spiral stability beyond 33°, 67° limit
    const holdLim = hs > 0 ? 0 : a.bankHold;
    const bankLim = hs > 0 || this.protAlpha ? 45 * D : a.bankMax;
    const aphi = Math.abs(phi), sg = Math.sign(phi);
    let pCmd: number;
    if (Math.abs(s.roll) < 0.04) {
      if (!this.holding) { this.holding = true; this.phiHold = phi; }
      this.phiHold = clamp(this.phiHold, -holdLim, holdLim);
      pCmd = clamp(1.0 * (this.phiHold - phi), -w.pMax, w.pMax);
    } else {
      this.holding = false;
      pCmd = s.roll * w.pMax;
      if (aphi > holdLim) pCmd -= (sg * w.pMax * (aphi - holdLim)) / Math.max(bankLim - holdLim, 0.1);
      if (aphi > bankLim) pCmd = Math.min(pCmd * sg, -0.5 * (aphi - bankLim)) * sg;
    }
    const ep = pCmd - fd.p;
    this.iRoll = clamp(this.iRoll + w.rollKi * sc * ep * dt, -0.4 * f.aileron, 0.4 * f.aileron);
    this.ail = clamp(w.rollKp * sc * ep + this.iRoll, -f.aileron, f.aileron);
    // ---- yaw: turn coordination + yaw damper; rudder travel limited with speed
    const rLim = f.rudder * clamp((80 / Math.max(fd.tas, 1)) ** 2, 0.12, 1);
    const rExp = (G0 * Math.sin(phi) * Math.cos(th)) / Math.max(fd.tas, 30);
    const sy = Math.min(sc, 4);
    this.rud = clamp(s.yaw * rLim + w.yawKb * sy * fd.beta - w.yawKr * sy * (fd.r - rExp) * 0.3, -rLim, rLim);
  }

  private integratePitch(di: number, elev: number) {
    const f = this.def.fcs;
    if ((elev >= f.elevUp && di > 0) || (elev <= -f.elevDown && di < 0)) return;
    this.iPitch = clamp(this.iPitch + di, -f.elevDown, f.elevUp);
  }
}

export class Autopilot {
  engaged = false;
  hdg = 0;
  alt = 0;
  private iVs = 0;
  constructor(public def: AircraftDef) {}

  engage(fd: FlightData) { this.engaged = true; this.hdg = fd.heading; this.alt = fd.altitude; this.iVs = 0; }
  disengage() { this.engaged = false; }

  /** Writes virtual stick inputs into `out`. */
  update(dt: number, fd: FlightData, out: StickInput) {
    const a = this.def.ap;
    const bankCmd = clamp(a.hdgK * wrapPi(this.hdg - fd.heading), -a.bankMax, a.bankMax);
    out.roll = clamp(a.rollKp * (bankCmd - fd.phi) - a.rollKd * fd.p, -1, 1);
    const vsCmd = clamp(a.altK * (this.alt - fd.altitude), -a.vsMax, a.vsMax);
    const e = vsCmd - fd.vs;
    this.iVs = clamp(this.iVs + a.vsKi * e * dt, -0.6, 0.6);
    out.pitch = clamp(a.vsKp * e + this.iVs - a.qKd * fd.q, -1, 1);
    out.yaw = 0;
  }
}

function interpArr(xs: number[], ys: number[], x: number) {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
  return ys[ys.length - 1];
}
