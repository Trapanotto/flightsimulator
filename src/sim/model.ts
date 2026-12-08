// 6-DoF rigid-body flight model (fixed 240 Hz substeps). World: +X east, +Y up, +Z south.
// Body: +X right wing, +Y up, -Z nose. Forces are summed in the body frame (aero, thrust,
// contacts), gravity in the world frame; semi-implicit Euler for translation and rotation,
// exact quaternion exponential for attitude.
import { clamp, qcopy, qfromHPR, qnormalize, v3, v3copy, wrapPi, type Quat, type Vec3 } from '../core/math';
import { CH_AILERON, CH_ELEVATOR, CH_FLAP, CH_LEF, CH_RUDDER, CH_SPOILER, N_CHANNELS, stripCoeffs, type StripOut } from './aero';
import { casFromTas, G0, RHO_WATER } from './atmosphere';
import type { AircraftDef, FloatDef, V3t } from './defs';
import { createAirSample, createSurfaceSample, toSurfaceQuery, type AirSample, type AirSampler, type GroundSource, type SurfaceQuery } from './env';
import { Autopilot, Fcs, type FlightData, type StickInput } from './fcs';
import { EngineSim, type EngineIn } from './propulsion';
import { buildAircraft } from './aircraft';
import type { AircraftId, AircraftState, ControlInput, CrashCause, CrashInfo } from './types';
import { defaultControls } from './types';

export const SIM_HZ = 240;
export const SIM_DT = 1 / SIM_HZ;
const MAX_SUBSTEPS = 60;
/** after an air placement the surface data is unproven for this long (s): contacts are off while it is inconsistent */
const AIR_GRACE = 5;
/** physically impossible for any aircraft here: state is restored from the last healthy snapshot */
const MAX_SPEED = 900;

export interface DamageState {
  gearCollapsed: [boolean, boolean, boolean];
  propStrike: boolean;
  engineDamaged: boolean;
  wingtipStrikeL: boolean;
  wingtipStrikeR: boolean;
  /** ditched non-seaplane settling in the water */
  sinking: boolean;
  /** amphibian (floats) touched the water with the gear extended: flips over / crash with cause 'gearDownWaterLanding' */
  gearDownWaterLanding: boolean;
}

interface FloatSection {
  /** keel point (body) */
  p: Vec3;
  len: number;
  beam: number;
  deadrise: number;
  depth: number;
  /** keel slope dy/d(-z) going forward (body) – tangent (0, slope, -1) */
  slope: number;
  stern: boolean;
}

export function createState(id: AircraftId): AircraftState {
  return {
    id, position: v3(), orientation: new Float64Array([0, 0, 0, 1]), velocity: v3(), angularVelocity: v3(), gForce: v3(0, 1, 0),
    ias: 0, tas: 0, mach: 0, groundSpeed: 0, altitude: 0, agl: 0, verticalSpeed: 0, heading: 0, pitch: 0, roll: 0, aoa: 0, sideslip: 0,
    windAtAircraft: v3(), airDensity: 1.225,
    throttle: 0, afterburner: 0, engineN: 0, propRpm: 0, thrust: 0, fuel: 0, fuelFlow: 0, fuelCapacity: 0, engineRunning: false,
    aileronLeft: 0, aileronRight: 0, elevator: 0, rudder: 0, flaps: 0, gear: 1, speedBrake: 0,
    gearCompression: [0, 0, 0], wheelRotation: [0, 0, 0], steering: 0,
    onGround: false, onWater: false, floatImmersion: 0, stalled: false, buffet: 0, overspeed: false, crashed: false, crash: null, occupied: true,
    controls: defaultControls(),
  };
}

const vtmp = v3();
const out: StripOut = { cl: 0, cd: 0, cm: 0, attached: 1, alphaStallMargin: 1 };

export class FlightModel {
  def!: AircraftDef;
  readonly state: AircraftState;
  /** sim time (s) */
  time = 0;
  readonly damage: DamageState = { gearCollapsed: [false, false, false], propStrike: false, engineDamaged: false, wingtipStrikeL: false, wingtipStrikeR: false, sinking: false, gearDownWaterLanding: false };
  mass = 1000;
  /** inertia tensor (row-major 3×3) and inverse */
  readonly I = new Float64Array(9);
  readonly Iinv = new Float64Array(9);
  /** actual control deflections per aero channel (rad) */
  readonly defl = new Float64Array(N_CHANNELS);
  flapPos = 0;
  engine!: EngineSim;
  fcs!: Fcs;
  ap!: Autopilot;
  /** air sample of the current substep */
  readonly air: AirSample = createAirSample();
  /** body→world rotation matrix (row-major) */
  readonly R = new Float64Array(9);
  /** non-gravitational force (body, N) and moment about CG (body, N m) of the last evaluation */
  readonly Fb = v3();
  readonly Mb = v3();
  /** air-relative velocity in body axes, body angular velocity relative to the air */
  readonly vb = v3();
  readonly wr = v3();
  qbar = 0;
  /** lagged wing CL for downwash */
  clwLag = 0;
  clwNow = 0;
  wingAttached = 1;
  stallMargin = 1;
  /** CG height above the surface below (Infinity if unknown/far) */
  aglCG = Infinity;
  surfaceHeight = -1e9;
  readonly surfaceNormal = v3(0, 1, 0);
  surfaceWater = false;
  /** effective inputs used this step (after occupancy/autopilot) */
  readonly eff: ControlInput = defaultControls();
  private readonly stick: StickInput = { pitch: 0, roll: 0, yaw: 0, trim: 0 };
  private readonly fd: FlightData = { qbar: 0, tas: 0, alpha: 0, beta: 0, nz: 1, p: 0, q: 0, r: 0, theta: 0, phi: 0, heading: 0, altitude: 0, vs: 0, onGround: false, gearLever: true, ias: 0, mach: 0, agl: 1e9, flaps: 0 };
  private acc = 0;
  // wheels
  private readonly wheelK = new Float64Array(3);
  private readonly wheelCc = new Float64Array(3);
  private readonly wheelCe = new Float64Array(3);
  private readonly comp = new Float64Array(3);
  private readonly dLong = new Float64Array(3);
  private readonly dLat = new Float64Array(3);
  private readonly wheelSpin = new Float64Array(3);
  private readonly wheelRot = new Float64Array(3);
  private readonly wheelLoad = new Float64Array(3);
  private floatSections: FloatSection[] = [];
  private hullK = 0;
  private hullC = 0;
  private sinkTimer = 0;
  private apWasOn = false;
  private lastOccupied = true;
  private readonly frozen: ControlInput = defaultControls();
  private surface: SurfaceQuery | null = null;
  private readonly ss = createSurfaceSample();
  private holdForGround: { heading: number } | null = null;
  private windSmooth = 0;
  private readonly specific = v3();
  private readonly angAcc = v3();
  private rollTimer = 0;
  /** ground spoilers deployed (auto, on touchdown / rejected take-off) */
  private gndSpoilers = false;
  /** a float aircraft was seated on the water by the model: raise the gear lever once */
  private pendingGearUp = false;
  private placedTime = -1e9;
  private lastSurfX = NaN;
  private lastSurfZ = NaN;
  private lastSurfH = 0;
  private surfJumpTime = 0;
  /** true while a suspicious sudden rise of the surface is being ignored (contacts disabled) */
  private surfHold = false;
  /** the surface under an airborne aircraft was unknown a moment ago */
  private surfUnknown = false;
  /** remaining grace time (s) after an air placement */
  private graceT = 0;
  private graceH = NaN;
  private surfStable = 0;
  /** first step after a placement: clamp dt (a loading hitch must not become 60 sub-steps in one go) */
  private justPlaced = false;
  /** last healthy state (position, orientation, velocity) for the outlier guard */
  private readonly snap = { ok: false, t: 0, p: v3(), q: new Float64Array([0, 0, 0, 1]), v: v3() };
  /** how often the NaN / impossible-speed guard restored the state (tests, diagnostics) */
  guardTrips = 0;
  /** continuous time (s) the surface under the CG has been flagged water */
  private waterTime = 0;
  /**
   * Is the water flag believable for contacts? A landplane resting on its wheels ignores a water flag that
   * appeared less than 1 s ago (coarse tiles flicker on flat aprons); airborne aircraft and floats trust it at once.
   */
  private waterOk = true;
  /** continuous time (s) the water flag has been set while resting on wheels */
  private waterSeen = 0;
  private lastSurfWater = false;
  /**
   * Optional air-start handler (set by FlightSimSystem to a trimmed reset): used when an
   * on-ground start resolves to water for an aircraft that cannot float.
   */
  airStartHook: ((position: ArrayLike<number>, heading: number, tas: number) => void) | null = null;
  /** for tests/tools: count of substeps */
  substeps = 0;

  constructor(id: AircraftId = 'pc21') {
    this.state = createState(id);
    this.setAircraft(id);
  }

  get id(): AircraftId { return this.def.id; }
  get info() { return this.def.info; }

  /** Switch type (keeps position/orientation/velocity). */
  setAircraft(id: AircraftId, def?: AircraftDef) {
    this.def = def ?? buildAircraft(id);
    this.state.id = id;
    this.engine = new EngineSim(this.def.engine);
    this.fcs = new Fcs(this.def);
    this.ap = new Autopilot(this.def);
    this.state.fuel = this.def.fuelDefault;
    this.state.fuelCapacity = this.def.fuelMax;
    this.state.crashed = false;
    this.state.crash = null;
    this.defl.fill(0);
    this.flapPos = 0;
    this.state.gear = 1;
    this.state.speedBrake = 0;
    this.buildFloats();
    this.ailGains = null;
    this.updateMass();
    this.resetDamage();
  }

  private resetDamage() {
    const d = this.damage;
    d.gearCollapsed[0] = d.gearCollapsed[1] = d.gearCollapsed[2] = false;
    d.propStrike = d.engineDamaged = d.wingtipStrikeL = d.wingtipStrikeR = d.sinking = d.gearDownWaterLanding = false;
    this.sinkTimer = 0;
  }

  private buildFloats() {
    this.floatSections = [];
    const fl = this.def.floats;
    if (!fl) return;
    for (const f of fl) this.floatSections.push(...makeSections(f));
  }

  /** Mass from empty + payload + fuel; inertia scaled from the reference mass. */
  updateMass() {
    const d = this.def;
    this.mass = d.massEmpty + d.payload + this.state.fuel;
    const k = this.mass / d.inertiaMass;
    const [ix, iy, iz, iyz] = d.inertia;
    const I = this.I;
    I.fill(0);
    I[0] = ix * k; I[4] = iy * k; I[8] = iz * k; I[5] = I[7] = -iyz * k;
    invert3(this.Iinv, I);
    // contact stiffness from static loads
    const W = this.mass * G0;
    const [n, l, r] = d.wheels;
    const zn = n.pos[2], zm = 0.5 * (l.pos[2] + r.pos[2]);
    const fNose = clamp(zm / (zm - zn), 0.05, 0.6);
    const loads = [W * fNose, (W * (1 - fNose)) / 2, (W * (1 - fNose)) / 2];
    for (let i = 0; i < 3; i++) {
      const wd = d.wheels[i];
      const k = loads[i] / (wd.staticFrac * wd.travel);
      const crit = 2 * Math.sqrt(k * (loads[i] / G0));
      this.wheelK[i] = k; this.wheelCc[i] = wd.zetaComp * crit; this.wheelCe[i] = wd.zetaExt * crit;
      this.wheelLoad[i] = loads[i];
    }
    this.hullK = 25 * this.mass * G0; // 4 cm deflection under full weight
    this.hullC = 2 * 0.5 * Math.sqrt(this.hullK * this.mass) * 0.5;
  }

  // ------------------------------------------------------------------ public stepping
  /**
   * Advance by dt (s) in fixed 1/240 s substeps (accumulator, at most 60 substeps per call).
   * `controls` = pilot inputs (read only, except autopilot disengage), `air` = air sampler,
   * `ground` = terrain/water source (null = no ground at all).
   */
  step(dt: number, controls: ControlInput, air: AirSampler, ground: GroundSource | SurfaceQuery | null) {
    this.surface = toSurfaceQuery(ground);
    if (this.holdForGround) {
      if (!this.tryPlaceOnGround(this.holdForGround.heading)) { this.deriveState(); return; }
      this.holdForGround = null;
    }
    if (this.state.crashed) return;
    if (this.justPlaced) { dt = Math.min(dt, 1 / 30); this.justPlaced = false; }
    this.acc = Math.min(this.acc + Math.max(0, dt), MAX_SUBSTEPS * SIM_DT);
    this.takeSnapshot();
    while (this.acc >= SIM_DT - 1e-9) {
      this.acc -= SIM_DT;
      this.substep(SIM_DT, controls, air);
      if (this.state.crashed) { this.acc = 0; break; }
      if (!this.healthy()) { this.restoreSnapshot(); this.acc = 0; break; }
    }
  }

  private healthy(): boolean {
    const st = this.state, p = st.position, v = st.velocity, w = st.angularVelocity, q = st.orientation;
    const sum = p[0] + p[1] + p[2] + v[0] + v[1] + v[2] + w[0] + w[1] + w[2] + q[0] + q[1] + q[2] + q[3];
    return Number.isFinite(sum) && v[0] * v[0] + v[1] * v[1] + v[2] * v[2] < MAX_SPEED * MAX_SPEED;
  }
  private takeSnapshot() {
    const sn = this.snap, st = this.state;
    if (!this.healthy() || (sn.ok && this.time - sn.t < 0.5)) return;
    v3copy(sn.p, st.position); v3copy(sn.v, st.velocity); qcopy(sn.q, st.orientation);
    sn.ok = true; sn.t = this.time;
  }
  /** Outlier guard: a blown-up state (NaN, impossible speed) goes back to the last healthy one instead of crashing. */
  private restoreSnapshot() {
    const sn = this.snap, st = this.state;
    this.guardTrips++;
    if (sn.ok) { v3copy(st.position, sn.p); v3copy(st.velocity, sn.v); qcopy(st.orientation, sn.q); }
    else { st.velocity.fill(0); if (!Number.isFinite(st.position[0] + st.position[1] + st.position[2])) st.position.fill(0); qfromHPR(st.orientation, 0, 0, 0); }
    st.angularVelocity.fill(0);
    this.updateRotation();
    this.comp.fill(0); this.dLat.fill(0); this.dLong.fill(0);
    this.lastSurfX = NaN; this.surfHold = false;
    this.graceT = AIR_GRACE; this.graceH = NaN; this.surfStable = 0;
    this.deriveState();
  }

  setOccupied(b: boolean) {
    this.state.occupied = b;
  }

  // ------------------------------------------------------------------ substep
  private substep(h: number, controls: ControlInput, air: AirSampler) {
    const st = this.state;
    this.time += h;
    this.substeps++;
    this.updateRotation();
    air.sample(st.position, h, st.tas, this.def.info.span, this.air);
    this.sampleSurface();
    if (this.checkSurfaceChange()) return;
    this.flightData();
    this.processInputs(h, controls);
    this.updateActuators(h);
    const ias = st.ias;
    this.engine.update(h, this.engineInputs(ias));
    if (this.damage.engineDamaged) this.engine.stop();
    // forces
    this.Fb.fill(0); this.Mb.fill(0);
    this.aeroForces(false, h);
    this.thrustForces();
    if (this.surface) this.contactForces(h);
    if (st.crashed) return;
    this.integrate(h);
    // fuel
    const ff = this.engine.fuelFlow;
    if (ff > 0) {
      st.fuel = Math.max(0, st.fuel - ff * h);
      this.mass = this.def.massEmpty + this.def.payload + st.fuel;
      if (this.substeps % 240 === 0) this.updateMass();
    }
    this.deriveState();
  }

  private readonly ein: EngineIn = { lever: 0, on: true, hasFuel: true, rho: 1.225, altitude: 0, vAxial: 0, ias: 0, mach: 0 };
  /** Engine inputs for the current state (reused object – copy if you keep it). */
  engineInputs(ias: number): EngineIn {
    const st = this.state, i = this.ein;
    i.lever = this.fcs.alphaFloor ? 1 : this.eff.throttle;
    i.reverse = (this.comp[1] > 0 || this.comp[2] > 0) && this.eff.throttle < 0.05 && this.eff.brake > 0.5 && st.groundSpeed > 30;
    i.on = this.eff.engineOn && !this.damage.engineDamaged; i.hasFuel = st.fuel > 0;
    i.rho = this.air.density; i.altitude = st.position[1]; i.vAxial = Math.max(0, -this.vb[2]); i.ias = ias; i.mach = st.mach;
    return i;
  }

  updateRotation() {
    const q = this.state.orientation, R = this.R;
    const x = q[0], y = q[1], z = q[2], w = q[3];
    R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - w * z); R[2] = 2 * (x * z + w * y);
    R[3] = 2 * (x * y + w * z); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - w * x);
    R[6] = 2 * (x * z - w * y); R[7] = 2 * (y * z + w * x); R[8] = 1 - 2 * (x * x + y * y);
  }
  toWorld(o: Vec3, x: number, y: number, z: number) {
    const R = this.R;
    o[0] = R[0] * x + R[1] * y + R[2] * z; o[1] = R[3] * x + R[4] * y + R[5] * z; o[2] = R[6] * x + R[7] * y + R[8] * z;
    return o;
  }
  toBody(o: Vec3, x: number, y: number, z: number) {
    const R = this.R;
    o[0] = R[0] * x + R[3] * y + R[6] * z; o[1] = R[1] * x + R[4] * y + R[7] * z; o[2] = R[2] * x + R[5] * y + R[8] * z;
    return o;
  }

  private sampleSurface() {
    const st = this.state, s = this.ss;
    this.aglCG = Infinity; this.surfaceWater = false;
    if (!this.surface || !this.surface.sample(st.position[0], st.position[2], s, true)) { this.surfaceHeight = -1e9; return; }
    this.surfaceHeight = s.height;
    v3copy(this.surfaceNormal, s.normal);
    this.surfaceWater = s.water;
    this.aglCG = st.position[1] - s.height;
  }

  /** Air data at the CG and the FCS flight-data record. */
  flightData() {
    const st = this.state, a = this.air, vb = this.vb, wr = this.wr;
    this.toBody(vb, st.velocity[0] - a.wind[0], st.velocity[1] - a.wind[1], st.velocity[2] - a.wind[2]);
    this.toBody(vtmp, a.windRot[0], a.windRot[1], a.windRot[2]);
    const w = st.angularVelocity;
    wr[0] = w[0] - vtmp[0]; wr[1] = w[1] - vtmp[1]; wr[2] = w[2] - vtmp[2];
    const V = Math.hypot(vb[0], vb[1], vb[2]);
    st.tas = V;
    st.mach = V / a.speedOfSound;
    st.airDensity = a.density;
    this.qbar = 0.5 * a.density * V * V;
    st.ias = casFromTas(V, a);
    st.aoa = V > 0.5 ? Math.atan2(-vb[1], -vb[2]) : 0;
    st.sideslip = V > 0.5 ? Math.asin(clamp(vb[0] / V, -1, 1)) : 0;
    this.attitude();
    const fd = this.fd;
    fd.qbar = this.qbar; fd.tas = V; fd.alpha = st.aoa; fd.beta = st.sideslip;
    fd.nz = this.mass > 0 ? this.Fb[1] / (this.mass * G0) : 1;
    fd.p = -w[2]; fd.q = w[0]; fd.r = -w[1];
    fd.theta = st.pitch; fd.phi = st.roll; fd.heading = st.heading; fd.altitude = st.position[1]; fd.vs = st.velocity[1];
    fd.onGround = st.onGround || st.onWater; fd.gearLever = this.eff.gearDown;
    fd.ias = st.ias; fd.mach = st.mach; fd.agl = Number.isFinite(this.aglCG) ? st.agl : 1e9; fd.flaps = this.flapPos;
  }

  private attitude() {
    const st = this.state, R = this.R;
    // nose = -column 2, right = column 0, up = column 1
    const fx = -R[2], fy = -R[5], fz = -R[8];
    let hdg = Math.atan2(fx, -fz);
    if (hdg < 0) hdg += 2 * Math.PI;
    st.heading = hdg;
    st.pitch = Math.asin(clamp(fy, -1, 1));
    st.roll = Math.atan2(-R[3], R[4]);
  }

  private processInputs(h: number, controls: ControlInput) {
    const st = this.state, e = this.eff;
    if (this.pendingGearUp) { controls.gearDown = false; this.frozen.gearDown = false; this.pendingGearUp = false; }
    if (!st.occupied) {
      if (this.lastOccupied) {
        // snapshot the last effective inputs (the pilot's) – later input changes are ignored
        copyControls(this.frozen, e);
        this.frozen.pitch = this.frozen.roll = this.frozen.yaw = 0;
        this.frozen.brake = 0; this.frozen.autopilot = false;
      }
      copyControls(e, this.frozen);
      this.lastOccupied = false;
      this.ap.disengage();
      this.apWasOn = false;
    } else {
      copyControls(e, controls);
      this.lastOccupied = true;
    }
    copyControls(st.controls, e);
    const s = this.stick;
    s.pitch = clamp(e.pitch, -1, 1); s.roll = clamp(e.roll, -1, 1); s.yaw = clamp(e.yaw, -1, 1); s.trim = clamp(e.trim, -1, 1);
    // autopilot
    if (e.autopilot && st.occupied) {
      if (Math.abs(e.pitch) > 0.5 || Math.abs(e.roll) > 0.5 || st.onGround) {
        controls.autopilot = false; e.autopilot = false; this.ap.disengage(); this.apWasOn = false;
      } else {
        if (!this.apWasOn) this.ap.engage(this.fd);
        this.apWasOn = true;
        const yaw = s.yaw;
        this.ap.update(h, this.fd, s);
        s.yaw = yaw;
      }
    } else if (this.apWasOn) { this.ap.disengage(); this.apWasOn = false; }
    this.fcs.update(h, s, this.fd);
  }

  private updateActuators(h: number) {
    const d = this.def, f = d.fcs, st = this.state, x = this.defl;
    const slow = st.occupied ? 1 : 0.15; // unoccupied: surfaces float back to neutral slowly
    const act = (cur: number, cmd: number, rate: number) => {
      const target = cur + (cmd - cur) * Math.min(1, h / f.lag);
      const m = rate * slow * h;
      return cur + clamp(target - cur, -m, m);
    };
    x[CH_ELEVATOR] = act(x[CH_ELEVATOR], this.fcs.elev, f.rateElev);
    x[CH_AILERON] = act(x[CH_AILERON], this.fcs.ail, f.rateAil);
    x[CH_RUDDER] = act(x[CH_RUDDER], this.fcs.rud, f.rateRud);
    // flaps to the nearest detent
    const det = d.flapDetents;
    let best = det[0];
    for (const v of det) if (Math.abs(v - this.eff.flaps) < Math.abs(best - this.eff.flaps)) best = v;
    const fr = (d.flapRate / d.flapMax) * h;
    this.flapPos += clamp(best - this.flapPos, -fr, fr);
    this.setFlapSurfaces();
    if (d.lefSchedule) {
      const ls = d.lefSchedule;
      const cmd = st.onGround ? 0 : clamp(ls.k * st.aoa + ls.bias, 0, ls.max);
      x[CH_LEF] += clamp(cmd - x[CH_LEF], -0.26 * h, 0.26 * h);
    }
    if (d.spoilerMax) {
      // wing spoilers: speed brake in flight (limited), full lift dumping on the ground
      const mains = this.comp[1] > 0 || this.comp[2] > 0;
      if (d.groundSpoilers) {
        if (mains && this.eff.throttle < 0.05 && st.groundSpeed > 20) this.gndSpoilers = true;
        if (this.eff.throttle > 0.1 || st.groundSpeed < 3) this.gndSpoilers = false;
      }
      const lever = clamp(this.eff.speedBrake, 0, 1) * (mains ? 1 : d.spoilerFlightMax ?? 1);
      const cmd = this.gndSpoilers ? d.spoilerMax : lever * d.spoilerMax;
      x[CH_SPOILER] += clamp(cmd - x[CH_SPOILER], -d.spoilerMax * h / 1.5, d.spoilerMax * h);
      st.speedBrake = x[CH_SPOILER] / d.spoilerMax;
    } else {
      // speed brake
      const sbr = 0.7 * h;
      st.speedBrake += clamp((d.speedBrakeCdA > 0 ? this.eff.speedBrake : 0) - st.speedBrake, -sbr, sbr);
    }
    // gear
    if (d.gearTime > 0) {
      const target = this.eff.gearDown ? 1 : 0;
      const wow = this.comp[0] > 0 || this.comp[1] > 0 || this.comp[2] > 0;
      if (!(target < st.gear && wow)) st.gear += clamp(target - st.gear, -h / d.gearTime, h / d.gearTime);
    } else st.gear = 1;
  }

  /** TE flap / slat deflections for the current flap lever position (per-detent schedules). */
  setFlapSurfaces() {
    const d = this.def, x = this.defl;
    if (d.flapAngles) {
      x[CH_FLAP] = interpDet(d.flapDetents, d.flapAngles, this.flapPos);
      if (d.slatAngles) x[CH_LEF] = interpDet(d.flapDetents, d.slatAngles, this.flapPos);
    } else x[CH_FLAP] = this.flapPos * d.flapMax;
  }

  /**
   * Terrain refinement can move the surface (lake level, tile heights) by metres between two
   * substeps and can flip the water flag. Re-seat an aircraft that rests on the surface instead
   * of dropping it / launching it, and move a float aircraft found resting on wheels on what is
   * now water onto its floats. Returns true when the substep was consumed by a re-seat.
   */
  private checkSurfaceChange(): boolean {
    const st = this.state;
    this.surfHold = false;
    this.waterTime = this.surfaceWater ? this.waterTime + SIM_DT : 0;
    this.waterOk = this.floatSections.length > 0 || !this.surfaceWater || this.waterTime > 1.0 || !(st.onGround && !st.onWater);
    if (this.surfaceHeight < -1e8) { this.lastSurfX = NaN; this.surfUnknown = true; this.waterSeen = 0; return false; }
    const x = st.position[0], z = st.position[2];
    let reseated = false;
    const airborne = !st.onGround && !st.onWater && !st.crashed;
    // Surface appears under an aircraft that flew (or was reset) without any ground data: the first sample
    // may be higher than the aircraft (coarse tile of a mountain). Lift it clear instead of burying it.
    if (!Number.isFinite(this.lastSurfX) && this.surfUnknown && airborne && st.position[1] < this.surfaceHeight + 25) {
      st.position[1] = this.surfaceHeight + 60;
      this.aglCG = 60;
      st.velocity[1] = Math.max(st.velocity[1], 0);
    }
    this.surfUnknown = false;
    // Grace after an air placement: data at the new place is unproven (coarse tile, stale or fallback height).
    // While the surface under the aircraft is still changing - or lies above its CG - contacts are off, so no
    // crash and no spring catapult can result from it. A CG that stays buried until the grace ends is lifted clear.
    if (this.graceT > 0 && airborne) {
      this.graceT -= SIM_DT;
      const changed = Number.isFinite(this.graceH) && Math.abs(this.surfaceHeight - this.graceH) > 0.5;
      this.graceH = this.surfaceHeight;
      this.surfStable = changed ? 0.5 : Math.max(0, this.surfStable - SIM_DT); // = time the data must stay quiet
      const buried = st.position[1] < this.surfaceHeight + 0.5;
      if (buried && this.graceT <= 0) {
        st.position[1] = this.surfaceHeight + 60; st.velocity[1] = Math.max(st.velocity[1], 0);
        this.aglCG = 60;
      } else if (buried || this.surfStable > 0) {
        this.surfHold = true; this.aglCG = Infinity; this.lastSurfX = NaN;
        return false;
      }
    }
    // Terrain streaming can swap in a tile whose height is tens of metres above the previous sample
    // (coarse → fine, or a transient bad sample). If that buries an airborne aircraft that was well clear
    // a substep ago, the contact springs would catapult it. Keep the previous surface for up to 3 s (contacts
    // are switched off meanwhile) and only then accept the new one, lifting the aircraft clear of it.
    if (Number.isFinite(this.lastSurfX) && airborne) {
      const moved = Math.hypot(x - this.lastSurfX, z - this.lastSurfZ);
      const rise = this.surfaceHeight - this.lastSurfH;
      const wasClear = st.position[1] - this.lastSurfH > 8;
      if (rise > 15 + 4 * moved && wasClear && st.position[1] < this.surfaceHeight + 6) {
        this.surfJumpTime += SIM_DT;
        if (this.surfJumpTime < 3) {
          this.surfHold = true;
          this.surfaceHeight = this.lastSurfH;
          this.aglCG = st.position[1] - this.surfaceHeight;
          this.lastSurfX = x; this.lastSurfZ = z;
          return false;
        }
        st.position[1] = this.surfaceHeight + 60;
        this.aglCG = 60;
      }
      this.surfJumpTime = 0;
    }
    if (Number.isFinite(this.lastSurfX) && (st.onGround || st.onWater) && !st.crashed) {
      const n = this.surfaceNormal;
      const pred = this.surfaceWater && this.lastSurfWater ? this.lastSurfH
        : this.lastSurfH - (n[0] * (x - this.lastSurfX) + n[2] * (z - this.lastSurfZ)) / Math.max(n[1], 0.3);
      const jump = this.surfaceHeight - pred;
      if (Math.abs(jump) > 0.15 && Math.abs(jump) < 40) {
        st.position[1] += jump;
        this.aglCG = st.position[1] - this.surfaceHeight;
      }
      // land → water under an aircraft resting on its wheels (better water data arrived). The flag must
      // persist for a while: a coarse tile with a big flat triangle (runway apron) can flicker.
      const wetNow = this.surfaceWater && st.onGround && !st.onWater && st.groundSpeed < 3 && this.waterAround(x, z);
      this.waterSeen = wetNow ? this.waterSeen + SIM_DT : 0;
      if (wetNow && !this.lastSurfWater) this.waterSeen = Math.max(this.waterSeen, SIM_DT);
      if (wetNow && this.waterSeen > 1.0) {
        this.waterSeen = 0;
        if (this.floatSections.length) { this.tryPlaceOnGround(st.heading); reseated = true; }
        else if (this.time - this.placedTime < 30) { this.airStart(this.surfaceHeight, st.heading); reseated = true; }
      }
    } else this.waterSeen = 0;
    this.lastSurfX = st.position[0]; this.lastSurfZ = st.position[2];
    this.lastSurfH = this.surfaceHeight; this.lastSurfWater = this.surfaceWater;
    return reseated;
  }

  /** Robust water test for placement: water under the point, or under ≥3 of 4 points 12 m around. */
  private waterAround(x: number, z: number): boolean {
    const s = this.ss2;
    if (!this.surface) return false;
    if (this.surface.sample(x, z, s, false) && s.water) return true;
    let n = 0;
    for (const [dx, dz] of [[12, 0], [-12, 0], [0, 12], [0, -12]]) if (this.surface.sample(x + dx, z + dz, s, false) && s.water) n++;
    return n >= 3;
  }
  private readonly ss2 = createSurfaceSample();

  /** On-ground start over water for an aircraft that cannot float: start in the air instead. */
  private airStart(surfaceH: number, heading: number) {
    const st = this.state;
    const pos = [st.position[0], surfaceH + 300, st.position[2]];
    const tas = Math.max(1.6 * this.def.info.vs, Math.min(this.def.info.vy, 2.2 * this.def.info.vs));
    this.holdForGround = null;
    if (this.airStartHook) { this.airStartHook(pos, heading, tas); return; }
    this.placeAir(pos, heading, 0.03, tas);
    this.fcs.reset();
    this.engine.setSteady(0.8, { ...this.engineInputs(tas), lever: 0.8, on: true });
    this.eff.gearDown = false; st.gear = this.def.gearTime > 0 ? 0 : 1;
    this.deriveState();
  }

  // ------------------------------------------------------------------ aerodynamics
  /** Aerodynamic forces/moments into Fb/Mb. steady = trim evaluation (no lag states). */
  aeroForces(steady: boolean, h: number) {
    const d = this.def, st = this.state, vb = this.vb, wr = this.wr, Fb = this.Fb, Mb = this.Mb;
    const rho = this.air.density;
    const V = st.tas, M = st.mach;
    const isProp = this.engine.isProp;
    const slip = isProp ? 2 * this.engine.vi : 0;
    const swirlV = isProp ? d.swirl * slip * this.engine.rotation : 0;
    const geOn = this.aglCG < d.bRef * 1.5;
    const R = this.R;
    let clwA = 0, areaW = 0, attW = 0, margin = 10;
    const eps = d.downwashK * (steady ? this.clwNow : this.clwLag);
    let phiTail = 1;
    for (let i = 0; i < d.surfaces.length; i++) {
      const s = d.surfaces[i];
      const r = s.pos;
      // air velocity seen by the strip
      let ax = -(vb[0] + wr[1] * r[2] - wr[2] * r[1]);
      let ay = -(vb[1] + wr[2] * r[0] - wr[0] * r[2]);
      let az = -(vb[2] + wr[0] * r[1] - wr[1] * r[0]);
      if (s.propwash > 0) { az += s.propwash * slip; ax += s.swirl * s.propwash * swirlV; }
      let arScale = 1;
      if (geOn && (s.groundEffect || s.inDownwash)) {
        const hh = Math.max(0.1, this.aglCG + R[3] * r[0] + R[4] * r[1] + R[5] * r[2]) / d.bRef;
        const k = (16 * hh) ** 2, phi = k / (1 + k);
        if (s.groundEffect) arScale = 1 / Math.max(phi, 0.3);
        else phiTail = phi;
      }
      if (s.inDownwash) {
        const e2 = steady ? d.downwashK * (areaW > 0 ? clwA / areaW : 0) : eps;
        ay -= Math.min(V, 300) * e2 * phiTail;
      }
      const ac = ax * s.c[0] + ay * s.c[1] + az * s.c[2];
      const an = ax * s.n[0] + ay * s.n[1] + az * s.n[2];
      const vp2 = ac * ac + an * an;
      if (vp2 < 1e-4) continue;
      const alpha = Math.atan2(an, -ac);
      stripCoeffs(s, alpha, this.defl, M, arScale, out);
      const vp = Math.sqrt(vp2);
      const qS = 0.5 * rho * vp2 * s.area;
      // drag direction (along the in-plane airflow) and lift direction s × d
      const dx = (ac * s.c[0] + an * s.n[0]) / vp, dy = (ac * s.c[1] + an * s.n[1]) / vp, dz = (ac * s.c[2] + an * s.n[2]) / vp;
      const lx = s.s[1] * dz - s.s[2] * dy, ly = s.s[2] * dx - s.s[0] * dz, lz = s.s[0] * dy - s.s[1] * dx;
      const fx = qS * (out.cl * lx + out.cd * dx), fy = qS * (out.cl * ly + out.cd * dy), fz = qS * (out.cl * lz + out.cd * dz);
      Fb[0] += fx; Fb[1] += fy; Fb[2] += fz;
      const mc = -qS * s.chord * out.cm;
      Mb[0] += r[1] * fz - r[2] * fy + mc * s.s[0];
      Mb[1] += r[2] * fx - r[0] * fz + mc * s.s[1];
      Mb[2] += r[0] * fy - r[1] * fx + mc * s.s[2];
      if (s.isWing) {
        clwA += out.cl * s.area; areaW += s.area; attW += out.attached * s.area;
        if (out.alphaStallMargin < margin) margin = out.alphaStallMargin;
      }
    }
    this.clwNow = areaW > 0 ? clwA / areaW : 0;
    if (!steady && h > 0) this.clwLag += (this.clwNow - this.clwLag) * Math.min(1, (h * Math.max(V, 1)) / d.tailArm);
    else this.clwLag = this.clwNow;
    this.wingAttached = areaW > 0 ? attW / areaW : 1;
    this.stallMargin = margin;
    if (V < 0.05) return;
    // fuselage / misc axial drag (+ wave drag) at the CG
    const wave = interp(d.waveDrag, M) * d.sRef;
    const gearA = d.gearTime === 0 ? 0 : d.gearCdA * st.gear;
    const fixedGear = d.gearTime === 0 ? d.gearCdA : 0;
    const k0 = -0.5 * rho * V * (d.bodyCdA + wave + fixedGear);
    Fb[0] += k0 * vb[0]; Fb[1] += k0 * vb[1]; Fb[2] += k0 * vb[2];
    if (gearA > 0) this.dragAt(d.gearDragPos, gearA, rho, V);
    if (st.speedBrake > 0) this.dragAt(d.speedBrakePos, d.speedBrakeCdA * st.speedBrake, rho, V);
    // fuselage crossflow and slender-body lift
    for (const b of d.bodies) {
      const vx = vb[0], vy = vb[1], vz = vb[2];
      const fx = -0.5 * rho * (Math.abs(vx) * vx * b.sideArea * 0.6) + rho * b.frontalArea * b.cnK * vx * vz;
      const fy = -0.5 * rho * (Math.abs(vy) * vy * b.planArea * 0.6) + rho * b.frontalArea * b.cnK * vy * vz;
      Fb[0] += fx; Fb[1] += fy;
      const r = b.pos;
      Mb[0] += -r[2] * fy;
      Mb[1] += r[2] * fx;
      Mb[2] += r[0] * fy - r[1] * fx;
    }
  }

  private dragAt(p: V3t, cdA: number, rho: number, V: number) {
    const vb = this.vb, wr = this.wr;
    const ux = vb[0] + wr[1] * p[2] - wr[2] * p[1], uy = vb[1] + wr[2] * p[0] - wr[0] * p[2], uz = vb[2] + wr[0] * p[1] - wr[1] * p[0];
    const u = Math.hypot(ux, uy, uz);
    const k = -0.5 * rho * u * cdA;
    this.addForceBody(p, k * ux, k * uy, k * uz);
  }

  addForceBody(r: ArrayLike<number>, fx: number, fy: number, fz: number) {
    const Fb = this.Fb, Mb = this.Mb;
    Fb[0] += fx; Fb[1] += fy; Fb[2] += fz;
    Mb[0] += r[1] * fz - r[2] * fy;
    Mb[1] += r[2] * fx - r[0] * fz;
    Mb[2] += r[0] * fy - r[1] * fx;
  }

  thrustForces() {
    const d = this.def, e = this.engine;
    const T = e.thrust;
    this.addForceBody(d.thrustPos, 0, 0, -T);
    if (e.isProp) {
      const rot = e.rotation;
      // torque reaction: clockwise prop (seen from the cockpit) rolls the airframe left (+z)
      this.Mb[2] += rot * e.torque;
      // P-factor: descending blade (right side for clockwise) has more thrust at +AoA → yaw left
      const R = (d.engine as { propDiameter: number }).propDiameter / 2;
      const a = clamp(this.state.aoa, -0.4, 0.4), b = clamp(this.state.sideslip, -0.4, 0.4);
      this.Mb[1] += rot * d.pFactor * Math.max(0, T) * R * a;
      this.Mb[0] += -rot * d.pFactor * Math.max(0, T) * R * b * 0.5;
    }
  }

  // ------------------------------------------------------------------ contacts
  private contactForces(h: number) {
    const st = this.state, d = this.def;
    st.onGround = false; st.onWater = false; st.floatImmersion = 0;
    for (let i = 0; i < 3; i++) if (this.aglCG === Infinity) this.comp[i] = 0;
    if (this.aglCG === Infinity || this.surfHold) { if (this.surfHold) { this.comp.fill(0); this.dLat.fill(0); this.dLong.fill(0); } return; }
    const reach = d.info.length * 0.7 + d.info.span * 0.5 + 3;
    if (this.aglCG > reach) { for (let i = 0; i < 3; i++) { this.comp[i] = 0; this.dLat[i] = this.dLong[i] = 0; } return; }
    const n = this.surfaceNormal;
    const pw = this.cpW, vpw = this.cpV, s = this.ss;
    const Fw = this.cF;
    // ---- wheels
    for (let i = 0; i < 3; i++) {
      const wd = d.wheels[i];
      this.comp[i] = 0;
      if (st.gear < 0.98 || this.damage.gearCollapsed[i]) { this.dLat[i] = this.dLong[i] = 0; continue; }
      this.pointWorld(wd.pos, pw, vpw);
      if (!this.surface!.sample(pw[0], pw[2], s, false)) continue;
      let hs = s.height;
      if (s.water && this.waterOk) {
        hs += this.waveHeight(pw[0], pw[2]);
        const depth = hs - pw[1];
        if (depth > 0 && d.ditch && Math.hypot(vpw[0], vpw[2]) > 20) { this.doCrash(pw, UP, Math.max(0, -vpw[1]), true, 'ditching'); return; }
        if (depth > 0 && d.info.floats && st.gear > 0.5) this.damage.gearDownWaterLanding = true;
        if (depth > 0) this.waterDragPoint(wd.pos, vpw, 0.1 * Math.min(1, depth / 0.3), Fw, pw);
        this.dLat[i] = this.dLong[i] = 0;
        continue;
      }
      const pen = (hs - pw[1]) * n[1];
      if (pen <= 0) { this.dLat[i] = this.dLong[i] = 0; continue; }
      const xdot = -(vpw[0] * n[0] + vpw[1] * n[1] + vpw[2] * n[2]);
      if (xdot > wd.collapseSink && pen < 0.1) {
        this.damage.gearCollapsed[i] = true;
        continue;
      }
      const x = Math.min(pen, wd.travel);
      let Fn = this.wheelK[i] * x + (xdot > 0 ? this.wheelCc[i] : this.wheelCe[i]) * xdot;
      if (pen > wd.travel) Fn += this.hullK * (pen - wd.travel) + this.hullC * Math.max(0, xdot);
      Fn = Math.max(0, Fn);
      this.comp[i] = x / wd.travel;
      st.onGround = true;
      // tyre frame: rolling direction from body forward (steered), projected on the surface
      const steer = wd.steerMax > 0 ? st.steering : 0;
      this.toWorld(this.cT, Math.sin(steer), 0, -Math.cos(steer));
      const fwd = this.cT;
      const dn = fwd[0] * n[0] + fwd[1] * n[1] + fwd[2] * n[2];
      fwd[0] -= n[0] * dn; fwd[1] -= n[1] * dn; fwd[2] -= n[2] * dn;
      const fl = Math.hypot(fwd[0], fwd[1], fwd[2]) || 1;
      fwd[0] /= fl; fwd[1] /= fl; fwd[2] /= fl;
      const side = this.cS; // fwd × n = right
      side[0] = fwd[1] * n[2] - fwd[2] * n[1]; side[1] = fwd[2] * n[0] - fwd[0] * n[2]; side[2] = fwd[0] * n[1] - fwd[1] * n[0];
      const vLong = vpw[0] * fwd[0] + vpw[1] * fwd[1] + vpw[2] * fwd[2];
      const vLat = vpw[0] * side[0] + vpw[1] * side[1] + vpw[2] * side[2];
      // bristle (brush/relaxation-length) tyre model: spring at standstill, slip-angle law when rolling
      const kT = 25 * Fn, sigma = 0.35;
      const cT = 1.2 * Fn * Math.sqrt(25 / G0);
      const mu = wd.mu;
      const oLat = this.dLat[i];
      let dl = (oLat + vLat * h) / (1 + (Math.abs(vLong) * h) / sigma);
      const latMax = kT > 0 ? (mu * Fn) / kT : 0;
      dl = clamp(dl, -latMax, latMax);
      this.dLat[i] = dl;
      let fLat = -(kT * dl + cT * (dl - oLat) / h);
      // longitudinal: brakes (anchored spring up to brake capacity) + rolling resistance
      const brake = wd.brake ? Math.max(this.eff.brake, this.eff.parkingBrake ? 1 : 0) : 0;
      let fLong: number;
      if (brake > 0.001) {
        const oL = this.dLong[i];
        let dd = oL + vLong * h;
        // anti-skid limited friction while rolling; full static friction at a standstill
        const bmu = wd.brakeMu === undefined ? mu : mu + (wd.brakeMu - mu) * clamp((Math.abs(vLong) - 3) / 10, 0, 1);
        const lim = kT > 0 ? (brake * bmu * Fn) / kT : 0;
        dd = clamp(dd, -lim, lim);
        this.dLong[i] = dd;
        fLong = -(kT * dd + cT * (dd - oL) / h) - 0.02 * Fn * Math.tanh(vLong / 0.3);
      } else {
        this.dLong[i] = 0;
        fLong = -0.02 * Fn * Math.tanh(vLong / 0.3);
      }
      const fT = Math.hypot(fLat, fLong), fMax = mu * Fn;
      if (fT > fMax) { fLat *= fMax / fT; fLong *= fMax / fT; }
      Fw[0] = n[0] * Fn + fwd[0] * fLong + side[0] * fLat;
      Fw[1] = n[1] * Fn + fwd[1] * fLong + side[1] * fLat;
      Fw[2] = n[2] * Fn + fwd[2] * fLong + side[2] * fLat;
      this.addWorldForceAt(wd.pos, Fw);
      this.wheelSpin[i] = vLong / wd.radius;
    }
    // ---- floats (water and land)
    if (this.floatSections.length) this.floatForces(h);
    // ---- hull points
    for (const hp of d.hull) {
      this.pointWorld(hp.pos, pw, vpw);
      if (!this.surface!.sample(pw[0], pw[2], s, false)) continue;
      const water = s.water && this.waterOk;
      const hs = s.height + (water ? this.waveHeight(pw[0], pw[2]) : 0);
      const nn = water ? UP : n;
      const pen = (hs - pw[1]) * nn[1];
      if (pen <= 0) continue;
      const vn = -(vpw[0] * nn[0] + vpw[1] * nn[1] + vpw[2] * nn[2]);
      const speed = Math.hypot(vpw[0], vpw[1], vpw[2]);
      if (hp.kind === 'prop') {
        if (this.engine.propRpm > 100 || this.engine.running) { this.damage.propStrike = true; this.damage.engineDamaged = true; }
        if (vn > hp.crashSpeed || (water && speed > 8)) { this.doCrash(pw, nn, vn, water); return; }
      } else if (water) {
        const dch = d.ditch;
        if (dch) {
          // airliner ditching: survivable when slow, wings level, gentle sink and gear up
          const first = !this.damage.sinking;
          const hsp = Math.hypot(vpw[0], vpw[2]);
          if (vn > dch.maxSink * (first ? 1 : 1.5) || (first && (hsp > dch.maxSpeed || Math.abs(st.roll) > dch.maxRoll || st.gear > 0.5))) { this.doCrash(pw, nn, vn, water, 'ditching'); return; }
        } else if (d.info.floats ? speed > 8 || vn > 2.5 : speed > 28 || vn > 5) { this.doCrash(pw, nn, vn, water); return; }
      } else if (vn > hp.crashSpeed) { this.doCrash(pw, nn, vn, water); return; }
      if (hp.kind === 'tipL') this.damage.wingtipStrikeL = true;
      if (hp.kind === 'tipR') this.damage.wingtipStrikeR = true;
      if (water && d.ditch) { this.ditchForces(hp.pos, pen, vn, vpw, Fw); continue; }
      if (water) {
        // ditched / floating wreck: buoyancy + heavy drag
        st.onWater = true;
        const depth = Math.min(pen, 1.2);
        Fw[0] = 0; Fw[1] = RHO_WATER * G0 * 0.5 * depth * (this.mass / 1200) ** 0.67 + 2000 * Math.max(0, vn) * (this.mass / 1200); Fw[2] = 0;
        this.addWorldForceAt(hp.pos, Fw);
        this.waterDragPoint(hp.pos, vpw, 0.5 * (this.mass / 1200) ** 0.67 * Math.min(1, depth / 0.4), Fw, pw);
        continue;
      }
      st.onGround = true;
      const Fn = Math.max(0, this.hullK * pen + this.hullC * vn);
      this.scrape(hp.pos, nn, vpw, Fn, 0.45, Fw);
    }
    if (st.onWater && d.ditch) {
      // ditched airliner: floats for a while (slowly settling), then sinks
      this.damage.sinking = true;
      this.damage.engineDamaged = true; // nacelles in the water: engines flame out / ingest water
      this.sinkTimer += h;
      if (this.sinkTimer > d.ditch.floatTime) { this.doCrash(st.position, UP, 0, true, 'sinking'); return; }
    } else if (st.onWater && !d.info.floats) {
      // ditching: a landplane that came to rest in water is lost
      this.damage.sinking = true;
      if (Math.hypot(st.velocity[0], st.velocity[2]) < 2) this.sinkTimer += h;
      if (this.sinkTimer > 3) { this.doCrash(st.position, UP, 0, true, 'sinking'); return; }
    }
  }

  /** buoyancy, heave damping and water drag of one hull point of a ditched airliner */
  private ditchForces(p: ArrayLike<number>, pen: number, vn: number, vpw: Vec3, Fw: Vec3) {
    const dch = this.def.ditch!, st = this.state;
    st.onWater = true;
    const A = dch.buoyArea / this.def.hull.length;
    const settle = Math.max(0.4, 1 - (0.6 * this.sinkTimer) / dch.floatTime);
    const depth = Math.min(pen, 3);
    Fw[0] = 0; Fw[2] = 0;
    Fw[1] = RHO_WATER * G0 * A * depth * settle + 1.0 * RHO_WATER * A * clamp(vn, -0.5, 3);
    this.addWorldForceAt(p, Fw);
    // drag acts at CG height (no artificial nose-down moment from low-slung nacelles)
    const v = Math.hypot(vpw[0], vpw[2]);
    const k = -0.5 * RHO_WATER * v * (dch.dragArea / this.def.hull.length) * Math.min(1, depth / 0.5);
    Fw[0] = k * vpw[0]; Fw[1] = 0; Fw[2] = k * vpw[2];
    this.dragPt[0] = p[0]; this.dragPt[1] = 0; this.dragPt[2] = p[2];
    this.addWorldForceAt(this.dragPt, Fw);
  }
  private readonly dragPt = v3();

  private readonly cpW = v3();
  private readonly cpV = v3();
  private readonly cF = v3();
  private readonly cT = v3();
  private readonly cS = v3();
  private readonly cR = v3();
  private readonly cLat = v3();

  /** world position and velocity of a body point */
  pointWorld(p: ArrayLike<number>, pw: Vec3, vw: Vec3) {
    const st = this.state, w = st.angularVelocity;
    this.toWorld(pw, p[0], p[1], p[2]);
    // ω × r in body, then to world
    const cx = w[1] * p[2] - w[2] * p[1], cy = w[2] * p[0] - w[0] * p[2], cz = w[0] * p[1] - w[1] * p[0];
    this.toWorld(vw, cx, cy, cz);
    vw[0] += st.velocity[0]; vw[1] += st.velocity[1]; vw[2] += st.velocity[2];
    pw[0] += st.position[0]; pw[1] += st.position[1]; pw[2] += st.position[2];
  }

  /** add a world-frame force acting at body point p */
  addWorldForceAt(p: ArrayLike<number>, Fw: Vec3) {
    const f = this.toBody(this.cR, Fw[0], Fw[1], Fw[2]);
    this.addForceBody(p, f[0], f[1], f[2]);
  }

  /** normal force + Coulomb scrape friction (regularised) */
  private scrape(p: ArrayLike<number>, n: Vec3, vpw: Vec3, Fn: number, mu: number, Fw: Vec3) {
    const vnn = vpw[0] * n[0] + vpw[1] * n[1] + vpw[2] * n[2];
    const tx = vpw[0] - n[0] * vnn, ty = vpw[1] - n[1] * vnn, tz = vpw[2] - n[2] * vnn;
    const vt = Math.hypot(tx, ty, tz);
    const ff = vt > 1e-6 ? (mu * Fn * Math.tanh(vt / 0.3)) / vt : 0;
    Fw[0] = n[0] * Fn - tx * ff; Fw[1] = n[1] * Fn - ty * ff; Fw[2] = n[2] * Fn - tz * ff;
    this.addWorldForceAt(p, Fw);
  }

  private waterDragPoint(p: ArrayLike<number>, vpw: Vec3, area: number, Fw: Vec3, _pw: Vec3) {
    const v = Math.hypot(vpw[0], vpw[1], vpw[2]);
    const k = -0.5 * RHO_WATER * v * area;
    Fw[0] = k * vpw[0]; Fw[1] = k * vpw[1]; Fw[2] = k * vpw[2];
    this.addWorldForceAt(p, Fw);
    this.state.onWater = true;
  }

  /** small wind-driven waves on lakes (glassy when calm) */
  waveHeight(x: number, z: number) {
    const U = this.windSmooth;
    if (U < 1) return 0;
    const A = Math.min(0.16, 0.0016 * U * U);
    const lam = 1.5 + 0.6 * U;
    const k = (2 * Math.PI) / lam, om = Math.sqrt(G0 * k);
    const w = this.air.wind;
    const wl = Math.hypot(w[0], w[2]) || 1;
    const s = (x * w[0] + z * w[2]) / wl;
    const c = (z * w[0] - x * w[2]) / wl;
    return A * (Math.sin(k * s - om * this.time) + 0.45 * Math.sin(1.7 * k * (0.8 * s + 0.6 * c) - 1.3 * om * this.time + 1.3));
  }

  // ------------------------------------------------------------------ floats
  private floatForces(h: number) {
    const st = this.state, d = this.def, s = this.ss;
    const pw = this.cpW, vpw = this.cpV, Fw = this.cF;
    const t = this.cT, nk = this.cS;
    const lat = this.toWorld(this.cLat, 1, 0, 0);
    const gearUp = st.gear < 0.5;
    let wetLen = 0, totLen = 0;
    this.hydroDbg.fill(0);
    const steer = st.steering;
    for (const sec of this.floatSections) {
      totLen += sec.len;
      this.pointWorld(sec.p, pw, vpw);
      if (!this.surface!.sample(pw[0], pw[2], s, false)) continue;
      if (!s.water) {
        // floats on land: keel skids (gear-up landing on a runway)
        const n = this.surfaceNormal;
        const pen = (s.height - pw[1]) * n[1];
        if (pen <= 0) continue;
        const vn = -(vpw[0] * n[0] + vpw[1] * n[1] + vpw[2] * n[2]);
        if (vn > 4.5) { this.doCrash(pw, n, vn, false); return; }
        st.onGround = true;
        const Fn = Math.max(0, (this.hullK * pen + this.hullC * vn) * (sec.len / 7));
        this.scrape(sec.p, n, vpw, Fn, 0.35, Fw);
        continue;
      }
      const depth = s.height + this.waveHeight(pw[0], pw[2]) - pw[1];
      if (depth <= 0) continue;
      st.onWater = true;
      wetLen += sec.len;
      const dd = Math.min(depth, sec.depth);
      const tanD = Math.tan(sec.deadrise);
      const chine = 0.5 * sec.beam * tanD;
      const area = dd <= chine ? (dd * dd) / tanD : 0.5 * sec.beam * chine + sec.beam * (dd - chine);
      const bw = dd <= chine ? (2 * dd) / tanD : sec.beam;
      // keel tangent (forward) and keel normal in world
      const ln = Math.hypot(sec.slope, 1);
      this.toWorld(t, 0, sec.slope / ln, -1 / ln);
      this.toWorld(nk, 0, 1 / ln, sec.slope / ln);
      const u = vpw[0] * t[0] + vpw[1] * t[1] + vpw[2] * t[2];
      const vnK = -(vpw[0] * nk[0] + vpw[1] * nk[1] + vpw[2] * nk[2]); // into the water along keel normal
      const vl = vpw[0] * lat[0] + vpw[1] * lat[1] + vpw[2] * lat[2];
      // hydrostatic buoyancy (world up)
      const fb = RHO_WATER * G0 * area * sec.len;
      // planing (dynamic) pressure on the wetted bottom ∝ u·Vn (allowing limited suction), plus heave damping
      const vnEff = Math.max(vnK, -0.25 * Math.abs(vnK) - 0.02 * Math.abs(u));
      const fpl = 0.5 * RHO_WATER * bw * sec.len * 1.0 * Math.abs(u) * vnEff * Math.min(1, (u / 7) ** 2); // dynamic lift develops with Froude number
      // heave damping (radiation + viscous) on the vertical velocity of the section
      const wv = -vpw[1];
      const fhv = RHO_WATER * bw * sec.len * (0.6 * Math.abs(wv) + 0.9) * wv;
      // skin friction + spray on the wetted surface
      const sw = (bw + 2 * Math.max(0, dd - chine)) * sec.len;
      const ffr = -0.5 * RHO_WATER * u * Math.abs(u) * sw * 0.0022 - RHO_WATER * sw * 0.002 * u;
      // lateral keel resistance
      const side = Math.max(0.05, dd) * sec.len;
      let flat = -(0.5 * RHO_WATER * Math.abs(vl) * vl * side * 1.1 + RHO_WATER * side * 0.4 * vl);
      if (sec.stern && gearUp && Math.abs(u) < 14) {
        // water rudder
        flat += -0.5 * RHO_WATER * u * Math.abs(u) * 0.045 * 3.0 * Math.sin(steer) * (1 - Math.abs(u) / 14);
      }
      Fw[0] = fpl * nk[0] + ffr * t[0] + flat * lat[0];
      Fw[1] = fb + fhv + fpl * nk[1] + ffr * t[1] + flat * lat[1];
      Fw[2] = fpl * nk[2] + ffr * t[2] + flat * lat[2];
      this.addWorldForceAt(sec.p, Fw);
      this.floatVol += area * sec.len;
      this.hydroDbg[0] += ffr; this.hydroDbg[1] += fpl * (nk[0] * t[0] + nk[2] * t[2]) / Math.max(1e-6, Math.hypot(t[0], t[2])); this.hydroDbg[3] += fpl * nk[1] + fb;
    }
    // wave-making (hump) resistance of the displacement hulls, at the step
    if (this.floatVol > 0) {
      const fwdx = -this.R[2], fwdz = -this.R[8];
      const fl = Math.hypot(fwdx, fwdz) || 1;
      const u = (st.velocity[0] * fwdx + st.velocity[2] * fwdz) / fl;
      const Fn = Math.abs(u) / Math.sqrt(G0 * 6.5);
      const cw = 0.065 * Math.exp(-(((Fn - 1.0) / 0.45) ** 2)) + 0.006;
      const Dw = -Math.sign(u) * cw * RHO_WATER * G0 * this.floatVol;
      this.hydroDbg[2] = Dw;
      Fw[0] = (Dw * fwdx) / fl; Fw[1] = 0; Fw[2] = (Dw * fwdz) / fl;
      this.addWorldForceAt(d.floats![0].keel ? [0, -1.7, d.floats![0].stepZ] : [0, 0, 0], Fw);
    }
    st.floatImmersion = totLen > 0 ? Math.min(1, (wetLen / totLen) * 1.2) : 0;
    this.floatVol = 0;
    void h;
  }
  private floatVol = 0;
  /** debug: friction, planing (along keel), wave drag, vertical support (N) of the last substep */
  readonly hydroDbg = new Float64Array(4);

  private doCrash(p: ArrayLike<number>, n: ArrayLike<number>, vn: number, water: boolean, cause?: CrashCause) {
    const st = this.state;
    if (st.crashed) return;
    st.crashed = true;
    // amphibian that touched the water with the wheels down: flipped over (own, recognisable reason)
    if (water && this.def.info.floats && st.gear > 0.5) this.damage.gearDownWaterLanding = true;
    cause ??= this.damage.gearDownWaterLanding && water ? 'gearDownWaterLanding' : water ? 'water' : 'terrain';
    const info: CrashInfo = {
      time: this.time,
      point: [p[0], p[1], p[2]],
      normal: [n[0], n[1], n[2]],
      velocity: [st.velocity[0], st.velocity[1], st.velocity[2]],
      angularVelocity: [st.angularVelocity[0], st.angularVelocity[1], st.angularVelocity[2]],
      normalSpeed: vn,
      water,
      fuel: st.fuel,
      cause,
    };
    st.crash = info;
    this.engine.stop();
    st.velocity.fill(0);
    st.angularVelocity.fill(0);
    this.deriveState();
  }

  // ------------------------------------------------------------------ integration
  private integrate(h: number) {
    const st = this.state, m = this.mass, Fb = this.Fb, Mb = this.Mb;
    // translational (world)
    this.toWorld(vtmp, Fb[0], Fb[1], Fb[2]);
    const v = st.velocity, p = st.position;
    v[0] += (vtmp[0] / m) * h;
    v[1] += (vtmp[1] / m - G0) * h;
    v[2] += (vtmp[2] / m) * h;
    p[0] += v[0] * h; p[1] += v[1] * h; p[2] += v[2] * h;
    // rotational (body): I ω̇ = M − ω × (I ω + h_prop)
    const w = st.angularVelocity, I = this.I;
    const hz = -this.engine.angularMomentum; // prop spins about -z for rotation=+1
    const Lx = I[0] * w[0] + I[1] * w[1] + I[2] * w[2];
    const Ly = I[3] * w[0] + I[4] * w[1] + I[5] * w[2];
    const Lz = I[6] * w[0] + I[7] * w[1] + I[8] * w[2] + hz;
    const tx = Mb[0] - (w[1] * Lz - w[2] * Ly);
    const ty = Mb[1] - (w[2] * Lx - w[0] * Lz);
    const tz = Mb[2] - (w[0] * Ly - w[1] * Lx);
    const Ii = this.Iinv, aa = this.angAcc;
    aa[0] = Ii[0] * tx + Ii[1] * ty + Ii[2] * tz;
    aa[1] = Ii[3] * tx + Ii[4] * ty + Ii[5] * tz;
    aa[2] = Ii[6] * tx + Ii[7] * ty + Ii[8] * tz;
    w[0] += aa[0] * h; w[1] += aa[1] * h; w[2] += aa[2] * h;
    // safety clamp (numerical): 20 rad/s
    const wl = Math.hypot(w[0], w[1], w[2]);
    if (wl > 20) { w[0] *= 20 / wl; w[1] *= 20 / wl; w[2] *= 20 / wl; }
    // attitude: q ← q ⊗ exp(ω h / 2)
    const ang = wl * h;
    if (ang > 1e-12) {
      const s = Math.sin(ang / 2) / wl, c = Math.cos(ang / 2);
      const dx = w[0] * s, dy = w[1] * s, dz = w[2] * s;
      const q = st.orientation;
      const ax = q[0], ay = q[1], az = q[2], aw = q[3];
      q[0] = aw * dx + ax * c + ay * dz - az * dy;
      q[1] = aw * dy - ax * dz + ay * c + az * dx;
      q[2] = aw * dz + ax * dy - ay * dx + az * c;
      q[3] = aw * c - ax * dx - ay * dy - az * dz;
      qnormalize(q, q);
    }
    // specific force (body) for g-meter / FCS
    const sf = this.specific;
    sf[0] = Fb[0] / m; sf[1] = Fb[1] / m; sf[2] = Fb[2] / m;
  }

  // ------------------------------------------------------------------ derived state
  deriveState() {
    const st = this.state, d = this.def, e = this.engine;
    this.updateRotation();
    this.attitude();
    const v = st.velocity;
    st.altitude = st.position[1];
    st.verticalSpeed = v[1];
    st.groundSpeed = Math.hypot(v[0], v[2]);
    v3copy(st.windAtAircraft, this.air.wind);
    this.windSmooth += (Math.hypot(this.air.wind[0], this.air.wind[2]) - this.windSmooth) * 0.002;
    // g at the pilot: specific force + ω̇×r + ω×(ω×r)
    const r = d.info.eyePoint, w = st.angularVelocity, a = this.angAcc, sf = this.specific;
    const wxr0 = w[1] * r[2] - w[2] * r[1], wxr1 = w[2] * r[0] - w[0] * r[2], wxr2 = w[0] * r[1] - w[1] * r[0];
    const gx = sf[0] + (a[1] * r[2] - a[2] * r[1]) + (w[1] * wxr2 - w[2] * wxr1);
    const gy = sf[1] + (a[2] * r[0] - a[0] * r[2]) + (w[2] * wxr0 - w[0] * wxr2);
    const gz = sf[2] + (a[0] * r[1] - a[1] * r[0]) + (w[0] * wxr1 - w[1] * wxr0);
    const k = 0.35;
    st.gForce[0] += (gx / G0 - st.gForce[0]) * k;
    st.gForce[1] += (gy / G0 - st.gForce[1]) * k;
    st.gForce[2] += (gz / G0 - st.gForce[2]) * k;
    // agl of the lowest wheel
    if (this.surfaceHeight > -1e8) {
      let lo = Infinity;
      for (const wd of d.wheels) {
        const y = st.position[1] + this.R[3] * wd.pos[0] + this.R[4] * wd.pos[1] + this.R[5] * wd.pos[2];
        if (y < lo) lo = y;
      }
      st.agl = lo - this.surfaceHeight;
    } else st.agl = st.position[1];
    // engine
    st.throttle = e.lever;
    st.afterburner = e.afterburner;
    st.engineN = e.n;
    st.propRpm = e.propRpm;
    st.thrust = e.thrust;
    st.fuelFlow = e.fuelFlow;
    st.engineRunning = e.running;
    // surfaces
    const x = this.defl;
    st.elevator = x[CH_ELEVATOR];
    st.rudder = x[CH_RUDDER];
    // aileron surface deflections (TE down +) from the first strip that carries each side's aileron
    st.aileronLeft = this.aileronSurface(x[CH_AILERON], 'L');
    st.aileronRight = this.aileronSurface(x[CH_AILERON], 'R');
    st.flaps = this.flapPos;
    for (let i = 0; i < 3; i++) {
      st.gearCompression[i] = this.comp[i];
      if (this.comp[i] <= 0) this.wheelSpin[i] *= 0.999;
      this.wheelRot[i] = (this.wheelRot[i] + this.wheelSpin[i] * SIM_DT) % (2 * Math.PI);
      st.wheelRotation[i] = this.wheelRot[i];
    }
    const gs = st.groundSpeed;
    const fade = Math.max(0.15, 1 - gs / (d.steerFadeSpeed * 1.2));
    const sm = d.wheels[0].steerMax || (d.info.floats ? 0.5 : 0);
    st.steering = this.eff.yaw * sm * fade;
    // flags
    st.stalled = this.wingAttached < 0.6 && st.tas > 5 && !st.onGround;
    const warn = clamp(1 - this.stallMargin / (4 * Math.PI / 180), 0, 1) * 0.35;
    st.buffet = st.onGround || st.tas < 10 ? 0 : clamp(Math.max(warn, (1 - this.wingAttached) * 1.4), 0, 1);
    st.overspeed = st.ias > d.info.vne || st.mach > d.mmo;
  }

  private ailGains: [number, number, number, number] | null = null;
  private aileronSurface(ch: number, side: 'L' | 'R') {
    if (!this.ailGains) {
      const g: [number, number, number, number] = [0, 0, 0, 0];
      for (const sd of ['L', 'R'] as const) {
        outer: for (const s of this.def.surfaces) {
          if (!s.isWing || !s.name.includes(sd)) continue;
          for (const c of s.controls) if (c.ch === CH_AILERON) { const k = sd === 'L' ? 0 : 2; g[k] = c.gain; g[k + 1] = c.gainNeg; break outer; }
        }
      }
      this.ailGains = g;
    }
    const k = side === 'L' ? 0 : 2;
    return ch * (ch >= 0 ? this.ailGains[k] : this.ailGains[k + 1]);
  }

  // ------------------------------------------------------------------ resets
  /** Place in the air with the given attitude and speed (no trimming; see trim.ts for trimmed resets). */
  placeAir(position: ArrayLike<number>, heading: number, pitch: number, tas: number) {
    const st = this.state;
    v3copy(st.position, position);
    qfromHPR(st.orientation, heading, pitch, 0);
    this.updateRotation();
    this.toWorld(st.velocity, 0, 0, -tas);
    st.angularVelocity.fill(0);
    this.resetTransient();
    this.graceT = AIR_GRACE;
    this.comp.fill(0); this.dLat.fill(0); this.dLong.fill(0);
    st.onGround = false; st.onWater = false;
  }

  /** Drop everything that belongs to the previous scene (crash, damage, timers, surface history, autopilot). */
  resetTransient() {
    const st = this.state;
    st.crashed = false; st.crash = null;
    st.stalled = false; st.buffet = 0; st.overspeed = false;
    st.gForce[0] = 0; st.gForce[1] = 1; st.gForce[2] = 0;
    this.holdForGround = null;
    this.resetDamage();
    this.acc = 0;
    this.gndSpoilers = false; this.pendingGearUp = false;
    this.ap.disengage(); this.apWasOn = false;
    this.lastOccupied = true; this.state.occupied = true;
    this.lastSurfX = NaN; this.surfJumpTime = 0; this.surfHold = false; this.surfUnknown = false; this.waterSeen = 0; this.waterTime = 0; this.waterOk = true;
    this.placedTime = -1e9;
    this.graceT = 0; this.graceH = NaN; this.surfStable = 0; this.justPlaced = true;
    this.surfaceHeight = -1e9; this.aglCG = Infinity; this.surfaceWater = false;
    this.snap.ok = false;
    this.clwLag = this.clwNow = 0; this.floatVol = 0; this.rollTimer = 0;
  }

  /** Put the aircraft at rest on the surface below `position` (or hold until terrain is known). */
  placeOnGround(position: ArrayLike<number>, heading: number, ground: GroundSource | SurfaceQuery | null, provisional = false): boolean {
    const st = this.state;
    v3copy(st.position, position);
    this.resetTransient();
    st.velocity.fill(0); st.angularVelocity.fill(0);
    this.surface = toSurfaceQuery(ground);
    qfromHPR(st.orientation, heading, 0, 0);
    this.fcs.reset();
    // engine ready at idle (an engine-off command shuts it down on the first step)
    this.engine.setSteady(0, { lever: 0, on: true, hasFuel: st.fuel > 0, rho: this.air.density, altitude: st.position[1], vAxial: 0, ias: 0, mach: 0 });
    if (!this.tryPlaceOnGround(heading, provisional)) { this.holdForGround = { heading }; return false; }
    this.holdForGround = null;
    return true;
  }

  get waitingForGround() { return this.holdForGround !== null; }

  /** provisional: only seat the aircraft on the best known surface (never switches to an air start) */
  private tryPlaceOnGround(heading: number, provisional = false): boolean {
    const st = this.state, d = this.def, s = this.ss;
    if (!this.surface || !this.surface.sample(st.position[0], st.position[2], s, true)) return false;
    let water = s.water || this.waterAround(st.position[0], st.position[2]);
    if (water && !this.floatSections.length) {
      if (!provisional) { this.airStart(s.height, heading); return true; }
      water = false;
    }
    const n = v3copy(v3(), water ? UP : s.normal);
    let pitch0 = 0;
    let anchor: ArrayLike<number>;
    if (water && this.floatSections.length) {
      // seaplane on the water: level, keel at the step ~0.26 m deep
      st.gear = 0; this.eff.gearDown = false; this.pendingGearUp = true;
      const step = d.floats![0];
      anchor = [0, keelAt(step, step.stepZ - 0.05) + 0.26, step.stepZ];
      pitch0 = 0.0;
    } else {
      st.gear = 1;
      const [wn, wl] = d.wheels;
      const xs = this.wheelLoad;
      const yn = wn.pos[1] + xs[0] / this.wheelK[0], ym = wl.pos[1] + xs[1] / this.wheelK[1];
      pitch0 = Math.atan2(yn - ym, wl.pos[2] - wn.pos[2]);
      anchor = [0, ym, wl.pos[2]];
    }
    const q = st.orientation;
    qfromHPR(q, heading, pitch0, 0);
    // tilt to the terrain normal
    const ax = n[2], az = -n[0];
    const sn = Math.hypot(ax, az);
    if (sn > 1e-9) {
      const ang = Math.asin(Math.min(1, sn));
      const tq = new Float64Array([(ax / sn) * Math.sin(ang / 2), 0, (az / sn) * Math.sin(ang / 2), Math.cos(ang / 2)]);
      const r = new Float64Array(4);
      // r = tq * q
      r[0] = tq[3] * q[0] + tq[0] * q[3] + tq[1] * q[2] - tq[2] * q[1];
      r[1] = tq[3] * q[1] - tq[0] * q[2] + tq[1] * q[3] + tq[2] * q[0];
      r[2] = tq[3] * q[2] + tq[0] * q[1] - tq[1] * q[0] + tq[2] * q[3];
      r[3] = tq[3] * q[3] - tq[0] * q[0] - tq[1] * q[1] - tq[2] * q[2];
      qcopy(q, qnormalize(r, r));
    }
    this.updateRotation();
    // move so the anchor point sits on the surface (iterate: surface height under the anchor)
    for (let it = 0; it < 3; it++) {
      const pw = this.toWorld(v3(), anchor[0], anchor[1], anchor[2]);
      const x = st.position[0] + pw[0], z = st.position[2] + pw[2];
      const hh = this.surface.sample(x, z, s, false) ? s.height : this.surfaceHeight;
      st.position[1] = hh - pw[1];
    }
    st.velocity.fill(0); st.angularVelocity.fill(0);
    this.comp.fill(0); this.dLat.fill(0); this.dLong.fill(0);
    this.sampleSurface();
    this.clwLag = 0;
    st.onGround = !water; st.onWater = water;
    this.placedTime = this.time;
    this.lastSurfX = NaN;
    this.gndSpoilers = false;
    this.deriveState();
    return true;
  }
}

export const UP = v3(0, 1, 0);

function keelAt(f: FloatDef, z: number) {
  const k = f.keel;
  if (z <= k[0][0]) return k[0][1];
  // after the step use the aft branch
  for (let i = 1; i < k.length; i++) {
    if (z <= k[i][0] && k[i][0] > k[i - 1][0]) {
      const [z0, y0] = k[i - 1], [z1, y1] = k[i];
      return y0 + ((y1 - y0) * (z - z0)) / (z1 - z0);
    }
  }
  return k[k.length - 1][1];
}

function makeSections(f: FloatDef): FloatSection[] {
  const z0 = f.keel[0][0], z1 = f.keel[f.keel.length - 1][0];
  const L = (z1 - z0) / f.sections;
  const res: FloatSection[] = [];
  for (let i = 0; i < f.sections; i++) {
    const zc = z0 + (i + 0.5) * L;
    const y = keelAt(f, zc);
    const ya = keelAt(f, zc - 0.05), yb = keelAt(f, zc + 0.05);
    const crossesStep = zc - 0.05 < f.stepZ && zc + 0.05 > f.stepZ;
    const slope = crossesStep ? 0 : (ya - yb) / 0.1; // dy per metre going forward
    const fromBow = zc - z0;
    const beam = f.beam * clamp(0.35 + (0.65 * fromBow) / 1.3, 0.35, 1) * (i === f.sections - 1 ? 0.75 : 1);
    res.push({ p: v3(f.x, y, zc), len: L, beam, deadrise: f.deadrise, depth: f.depth, slope, stern: i === f.sections - 1 });
  }
  return res;
}

function copyControls(o: ControlInput, c: ControlInput) {
  o.pitch = c.pitch; o.roll = c.roll; o.yaw = c.yaw; o.throttle = c.throttle; o.trim = c.trim; o.flaps = c.flaps; o.gearDown = c.gearDown;
  o.brake = c.brake; o.parkingBrake = c.parkingBrake; o.speedBrake = c.speedBrake; o.engineOn = c.engineOn; o.navLights = c.navLights;
  o.landingLights = c.landingLights; o.strobes = c.strobes; o.autopilot = c.autopilot;
}
export { copyControls };

function interp(tab: [number, number][], x: number) {
  if (x <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) {
    if (x <= tab[i][0]) {
      const [x0, y0] = tab[i - 1], [x1, y1] = tab[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return tab[tab.length - 1][1];
}

function interpDet(xs: number[], ys: number[], x: number) {
  if (x <= xs[0]) return ys[0];
  for (let i = 1; i < xs.length; i++) {
    if (x <= xs[i]) return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
  }
  return ys[ys.length - 1];
}

function invert3(o: Float64Array, m: Float64Array) {
  const a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const id = 1 / det;
  o[0] = A * id; o[1] = -(b * i - c * h) * id; o[2] = (b * f - c * e) * id;
  o[3] = B * id; o[4] = (a * i - c * g) * id; o[5] = -(a * f - c * d) * id;
  o[6] = C * id; o[7] = -(a * h - b * g) * id; o[8] = (a * e - b * d) * id;
}

export { wrapPi };
export type { Quat };
