// AI pilot for the real FlightModel: attitude / speed / altitude / track holds producing ControlInput, and a
// traffic-circuit state machine (take-off, crosswind, downwind, base, final, flare, roll-out, touch-and-go).
// Headless and deterministic: unit tested on flat ground with the PC-21.
import { clamp, wrapPi } from '../../../core/math';
import type { FlightModel } from '../../../sim/model';
import { defaultControls, type ControlInput } from '../../../sim/types';

const G = 9.81;
const DEG = Math.PI / 180;

/** Runway in world coordinates. The threshold is the touchdown end for landings in `heading` direction. */
export interface RunwaySpec {
  /** Threshold world x,z and elevation (m AMSL). */
  x: number;
  z: number;
  elev: number;
  /** Landing / take-off direction (rad, 0 = north, clockwise). */
  heading: number;
  length: number;
}

export type CircuitPhase = 'hold' | 'takeoff' | 'upwind' | 'crosswind' | 'downwind' | 'base' | 'final' | 'flare' | 'rollout';

export interface CircuitOptions {
  /** Circuit height above the runway (m). */
  patternHeight?: number;
  /** Circuit side: true = left-hand. */
  leftHand?: boolean;
  /** Max bank (rad). */
  maxBank?: number;
  /** Glide path angle (rad). */
  glide?: number;
  /** After roll-out: touch-and-go (true) or hold on the runway (false). */
  touchAndGo?: boolean;
}

/** Low level holds: bank/pitch attitude → stick, speed → throttle. */
export class AttitudeHold {
  private iPitch = 0;
  private iThr = 0;
  constructor(readonly model: FlightModel) {}

  reset() { this.iPitch = 0; this.iThr = 0; }

  /** Write roll/pitch stick + throttle into c to hold bank (right +), pitch attitude and indicated airspeed. */
  apply(c: ControlInput, dt: number, bankCmd: number, pitchCmd: number, iasCmd: number | null, thrBase = 0.5) {
    const s = this.model.state;
    const p = -s.angularVelocity[2]; // roll-right rate
    const q = s.angularVelocity[0]; // pitch-up rate
    c.roll = clamp(2.2 * (bankCmd - s.roll) - 0.45 * p, -1, 1);
    // more back pressure in a turn
    const turnComp = (1 / Math.max(0.5, Math.cos(s.roll)) - 1) * 0.12;
    const e = clamp(pitchCmd - s.pitch, -0.5, 0.5);
    this.iPitch = clamp(this.iPitch + e * 1.2 * dt, -0.6, 0.6);
    c.pitch = clamp(3.2 * e - 1.1 * q + this.iPitch + turnComp, -1, 1);
    // coordinated: rudder against sideslip
    c.yaw = clamp(-2.5 * s.sideslip, -0.6, 0.6);
    if (iasCmd !== null) {
      const ev = iasCmd - s.ias;
      this.iThr = clamp(this.iThr + ev * 0.02 * dt, -0.6, 0.6);
      c.throttle = clamp(thrBase + 0.06 * ev + this.iThr, 0, 1);
    }
  }
}

/** Flight-path holds built on AttitudeHold: heading / track, vertical speed, airspeed. */
export class PathHold {
  readonly att: AttitudeHold;
  maxBank = 30 * DEG;
  private vsI = 0;
  constructor(readonly model: FlightModel) { this.att = new AttitudeHold(model); }
  reset() { this.att.reset(); this.vsI = 0; }

  /** Track (ground course, rad), target vertical speed (m/s), airspeed (m/s). */
  fly(c: ControlInput, dt: number, track: number, vs: number, ias: number, thrBase = 0.5) {
    const s = this.model.state;
    const gs = Math.hypot(s.velocity[0], s.velocity[2]);
    const curTrack = gs > 5 ? Math.atan2(s.velocity[0], -s.velocity[2]) : s.heading;
    const err = wrapPi(track - curTrack);
    // bank for a turn rate proportional to the error (rate limited to ~3°/s standard rate x2)
    const rate = clamp(err * 0.35, -6 * DEG, 6 * DEG);
    const V = Math.max(s.tas, 20);
    const bank = clamp(Math.atan(rate * V / G), -this.maxBank, this.maxBank);
    // vertical: flight path angle from vs command + correction on vs error, plus current alpha
    const vsErr = vs - s.verticalSpeed;
    this.vsI = clamp(this.vsI + vsErr * 0.004 * dt * 60 / 60, -0.08, 0.08);
    const gamma = Math.asin(clamp(vs / V, -0.5, 0.5)) + 0.02 * vsErr + this.vsI;
    const pitch = clamp(gamma + clamp(s.aoa, -0.05, 0.25), -15 * DEG, 20 * DEG);
    this.att.apply(c, dt, bank, pitch, ias, thrBase);
  }
}

/** Traffic-circuit pilot for one aircraft on one runway. Call update(dt) every frame, then model.step(dt, controls, …). */
export class CircuitPilot {
  readonly controls: ControlInput = defaultControls();
  phase: CircuitPhase = 'hold';
  /** Seconds in the current phase. */
  phaseTime = 0;
  circuits = 0;
  readonly hold: PathHold;
  patternHeight: number;
  leftHand: boolean;
  glide: number;
  touchAndGo: boolean;
  /** Speeds (m/s IAS) derived from the aircraft info. */
  readonly vr: number;
  readonly vClimb: number;
  readonly vPattern: number;
  readonly vApp: number;
  /** Circuit geometry (m). */
  readonly turnR: number;
  readonly offset: number;
  readonly finalLen: number;
  readonly flapsTO: number;
  private holdTime = 0;

  constructor(readonly model: FlightModel, public rwy: RunwaySpec, o: CircuitOptions = {}) {
    this.hold = new PathHold(model);
    const info = model.info;
    this.patternHeight = o.patternHeight ?? (info.vs > 70 * 0.5144 ? 450 : 300);
    this.leftHand = o.leftHand ?? true;
    this.glide = o.glide ?? 3.5 * DEG;
    this.touchAndGo = o.touchAndGo ?? true;
    this.hold.maxBank = o.maxBank ?? 28 * DEG;
    this.vr = info.vr;
    this.vApp = info.vapp;
    this.vClimb = Math.min(info.vy, info.vs * 1.7);
    this.vPattern = Math.min(info.vs * 1.55, info.vfe * 0.95 + 30);
    this.turnR = (this.vPattern * this.vPattern) / (G * Math.tan(this.hold.maxBank * 0.8));
    this.offset = Math.max(900, 2.4 * this.turnR);
    this.finalLen = Math.max(1800, 2.2 * this.turnR + 900);
    const det = model.def.flapDetents;
    this.flapsTO = det && det.length > 1 ? det[1] / (det[det.length - 1] || 1) : 0.3;
    const c = this.controls;
    c.engineOn = true; c.gearDown = true; c.flaps = this.flapsTO; c.throttle = 0; c.brake = 0; c.parkingBrake = false;
    c.navLights = true; c.strobes = true; c.landingLights = true;
  }

  // ---- runway frame helpers: along (from threshold in landing dir), side (+ = circuit side)
  private ux() { return Math.sin(this.rwy.heading); }
  private uz() { return -Math.cos(this.rwy.heading); }
  /** Unit vector to the circuit side (left of the runway direction for left-hand circuits). */
  private sx() { const s = this.leftHand ? -1 : 1; return s * Math.cos(this.rwy.heading); }
  private sz() { const s = this.leftHand ? -1 : 1; return s * Math.sin(this.rwy.heading); }
  along(x: number, z: number) { return (x - this.rwy.x) * this.ux() + (z - this.rwy.z) * this.uz(); }
  side(x: number, z: number) { return (x - this.rwy.x) * this.sx() + (z - this.rwy.z) * this.sz(); }
  /** World x,z of runway-frame point. */
  point(a: number, s: number): [number, number] { return [this.rwy.x + this.ux() * a + this.sx() * s, this.rwy.z + this.uz() * a + this.sz() * s]; }

  setPhase(p: CircuitPhase) { this.phase = p; this.phaseTime = 0; }

  /** Begin from standstill on the runway threshold (aircraft must already be placed). */
  startTakeoff() { this.setPhase('takeoff'); this.hold.reset(); }

  /** Track along a leg from (a0,s0) to (a1,s1) in runway frame with cross-track correction; returns progress remaining (m). */
  private legTrack(a0: number, s0: number, a1: number, s1: number): { track: number; remaining: number; xte: number } {
    const st = this.model.state;
    const [x0, z0] = this.point(a0, s0), [x1, z1] = this.point(a1, s1);
    const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz) || 1;
    const ex = dx / L, ez = dz / L;
    const px = st.position[0] - x0, pz = st.position[2] - z0;
    const prog = px * ex + pz * ez;
    const xte = px * -ez + pz * ex; // + = right of the leg (x right of (ex,ez) is (-ez, ex) in x-east/z-south)
    const legHdg = Math.atan2(ex, -ez);
    const corr = clamp(-xte * 0.004, -35 * DEG, 35 * DEG);
    return { track: legHdg + corr, remaining: L - prog, xte };
  }

  update(dt: number): ControlInput {
    const m = this.model, s = m.state, c = this.controls;
    this.phaseTime += dt;
    const rw = this.rwy;
    const L = rw.length;
    const agl = s.position[1] - rw.elev;
    const patternAlt = rw.elev + this.patternHeight;
    const altHoldVs = (target: number, vmax = 6) => clamp((target - s.position[1]) * 0.12, -vmax, vmax);
    switch (this.phase) {
      case 'hold': {
        c.throttle = 0; c.brake = 1; c.pitch = 0; c.roll = 0; c.yaw = 0;
        this.holdTime += dt;
        break;
      }
      case 'takeoff': {
        c.brake = 0; c.parkingBrake = false; c.gearDown = true; c.flaps = this.flapsTO;
        c.throttle = Math.min(1, this.phaseTime * 0.5);
        const a = this.along(s.position[0], s.position[2]);
        const sd = this.side(s.position[0], s.position[2]) * (this.leftHand ? -1 : 1); // + = right of centreline
        void a;
        const hdgErr = wrapPi(rw.heading - s.heading);
        c.yaw = clamp(3 * hdgErr - 0.08 * sd + 0.8 * s.angularVelocity[1], -1, 1);
        c.roll = clamp(-2 * s.roll, -1, 1);
        if (s.ias >= this.vr) {
          const th = 8 * DEG;
          c.pitch = clamp(4 * (th - s.pitch) - 1.2 * s.angularVelocity[0] + 0.15, -1, 1);
        } else c.pitch = -0.05;
        if (!s.onGround && agl > 8) { this.setPhase('upwind'); this.hold.reset(); }
        break;
      }
      case 'upwind': {
        if (agl > 30) c.gearDown = false;
        if (agl > 120) c.flaps = 0;
        const leg = this.legTrack(-1000, 0, L + 400 + this.turnR, 0);
        // stay wings level until safely away from the ground
        const vs = agl < 60 ? 6 : altHoldVs(patternAlt, 7);
        this.hold.maxBank = agl < 60 ? 5 * DEG : 28 * DEG;
        this.hold.fly(c, dt, agl < 60 ? rw.heading : leg.track, Math.max(vs, agl < patternAlt - rw.elev - 50 ? 4 : vs), this.vClimb, 0.9);
        if (leg.remaining < this.turnR && agl > Math.min(150, this.patternHeight * 0.5)) this.setPhase('crosswind');
        break;
      }
      case 'crosswind': {
        this.hold.maxBank = 28 * DEG;
        const aX = L + 400 + this.turnR;
        const leg = this.legTrack(aX, 0, aX, this.offset);
        this.hold.fly(c, dt, leg.track, altHoldVs(patternAlt, 6), this.vPattern, 0.6);
        if (leg.remaining < this.turnR) this.setPhase('downwind');
        break;
      }
      case 'downwind': {
        const aX = L + 400 + this.turnR;
        const leg = this.legTrack(aX, this.offset, -this.finalLen, this.offset);
        const a = this.along(s.position[0], s.position[2]);
        if (a < L * 0.5) { c.gearDown = true; c.flaps = this.flapsTO; }
        this.hold.fly(c, dt, leg.track, altHoldVs(patternAlt, 5), a < 0 ? Math.max(this.vApp + 8, this.vPattern - 10) : this.vPattern, 0.45);
        if (leg.remaining < this.turnR) this.setPhase('base');
        break;
      }
      case 'base': {
        c.gearDown = true; c.flaps = this.flapsTO;
        const leg = this.legTrack(-this.finalLen, this.offset, -this.finalLen, 0);
        const dist = this.finalLen + 250;
        const gsAlt = rw.elev + Math.tan(this.glide) * dist;
        this.hold.fly(c, dt, leg.track, altHoldVs(Math.min(patternAlt, gsAlt + 40), 4), this.vApp + 8, 0.35);
        if (leg.remaining < this.turnR * 0.9) this.setPhase('final');
        break;
      }
      case 'final': {
        c.gearDown = true; c.flaps = 1;
        const leg = this.legTrack(-this.finalLen, 0, 250, 0);
        const a = this.along(s.position[0], s.position[2]);
        const distToAim = Math.max(0, 250 - a);
        const gsAlt = rw.elev + Math.tan(this.glide) * distToAim + 1.5;
        const V = Math.max(s.groundSpeed, 20);
        const vsNom = -Math.tan(this.glide) * V;
        const vs = clamp(vsNom + (gsAlt - s.position[1]) * 0.15, -8, 2);
        this.hold.maxBank = s.agl < 80 ? 10 * DEG : 25 * DEG;
        const track = rw.heading + clamp(-leg.xte * 0.006, -25 * DEG, 25 * DEG);
        this.hold.fly(c, dt, track, vs, this.vApp, 0.3);
        if (s.agl < Math.max(6, this.model.info.vapp * 0.12)) this.setPhase('flare');
        if (s.onGround) this.setPhase('rollout');
        break;
      }
      case 'flare': {
        c.throttle = Math.max(0, c.throttle - dt * 0.8);
        const vs = -clamp(s.agl * 0.25, 0.4, 2.5);
        const vsErr = vs - s.verticalSpeed;
        const pitchCmd = clamp(s.pitch + vsErr * 0.05, -2 * DEG, 9 * DEG);
        const sd = this.side(s.position[0], s.position[2]) * (this.leftHand ? -1 : 1);
        this.hold.att.apply(c, dt, clamp(-sd * 0.004, -4 * DEG, 4 * DEG), pitchCmd, null);
        c.yaw = clamp(2 * wrapPi(rw.heading - s.heading) - 2 * s.sideslip, -1, 1);
        if (s.onGround) this.setPhase('rollout');
        break;
      }
      case 'rollout': {
        c.throttle = 0;
        c.pitch = this.phaseTime < 1.5 ? 0.1 : -0.1;
        c.roll = clamp(-2 * s.roll, -1, 1);
        const sd = this.side(s.position[0], s.position[2]) * (this.leftHand ? -1 : 1);
        c.yaw = clamp(3 * wrapPi(rw.heading - s.heading) - 0.08 * sd + 0.8 * s.angularVelocity[1], -1, 1);
        c.brake = this.phaseTime > 2 ? (this.touchAndGo ? 0 : 0.6) : 0;
        if (this.touchAndGo && this.phaseTime > 3) { this.circuits++; this.setPhase('takeoff'); this.hold.reset(); }
        else if (!this.touchAndGo && s.groundSpeed < 1) { this.circuits++; this.setPhase('hold'); }
        break;
      }
    }
    return c;
  }
}

/**
 * Simple waypoint/heading/altitude/speed autopilot for AI aircraft flying cross-country (no circuit).
 */
export class WaypointPilot {
  readonly controls: ControlInput = defaultControls();
  readonly hold: PathHold;
  wpX = 0;
  wpZ = 0;
  alt = 1000;
  ias = 60;
  constructor(readonly model: FlightModel) {
    this.hold = new PathHold(model);
    const c = this.controls;
    c.gearDown = false; c.flaps = 0; c.engineOn = true; c.navLights = true; c.strobes = true;
  }
  setTarget(x: number, z: number, alt: number, ias: number) { this.wpX = x; this.wpZ = z; this.alt = alt; this.ias = ias; }
  distance() { const s = this.model.state; return Math.hypot(this.wpX - s.position[0], this.wpZ - s.position[2]); }
  update(dt: number): ControlInput {
    const s = this.model.state;
    const trk = Math.atan2(this.wpX - s.position[0], -(this.wpZ - s.position[2]));
    const vs = clamp((this.alt - s.position[1]) * 0.1, -8, 8);
    this.hold.fly(this.controls, dt, trk, vs, this.ias, 0.6);
    return this.controls;
  }
}
