// Engine models: free-turbine turboprop with constant-speed prop, normally aspirated
// piston with fixed-pitch prop, and an afterburning turbofan. Each produces thrust,
// shaft torque (reaction on the airframe), prop slipstream induced velocity, gyroscopic
// angular momentum, fuel flow and display values.
import { RHO0 } from './atmosphere';

export interface TurbopropDef {
  kind: 'turboprop';
  /** max (flat-rated) shaft power, W */
  pRated: number;
  /** density ratio down to which rated power is available (flat rating) */
  flatSigma: number;
  /** gas generator idle (fraction) and power at flight idle (fraction of rated) */
  ngIdle: number;
  idlePower: number;
  tauUp: number;
  tauDown: number;
  propDiameter: number;
  /** governed prop speed (rpm) */
  propRpm: number;
  /** cruise propulsive efficiency and static figure of merit */
  eta: number;
  fom: number;
  /** brake specific fuel consumption, kg/J */
  bsfc: number;
  propInertia: number;
  /** +1 = clockwise seen from the cockpit */
  rotation: number;
  /** power-management: fraction of rated power available at/below vLow (IAS), full at vHigh */
  pms?: { vLow: number; vHigh: number; fracLow: number };
  startTime: number;
}
export interface PistonDef {
  kind: 'piston';
  pRated: number;
  rpmRated: number;
  rpmMax: number;
  propDiameter: number;
  /** fixed-pitch prop: CT(J) = ct[0] + ct[1] J + ct[2] J², CP likewise */
  ct: [number, number, number];
  cp: [number, number, number];
  inertia: number;
  /** manifold-pressure fraction at idle throttle */
  idleMap: number;
  /** friction + pumping power at rated rpm as fraction of rated power */
  frictionFrac: number;
  bsfc: number;
  rotation: number;
}
export interface TurbofanDef {
  kind: 'turbofan';
  /** total installed sea-level static thrust, N (all engines) */
  milThrust: number;
  abThrust: number;
  nIdle: number;
  idleThrustFrac: number;
  tauUp: number;
  tauDown: number;
  /** thrust specific fuel consumption kg/(N s) */
  tsfcDry: number;
  tsfcAb: number;
  /** sea-level thrust multiplier vs Mach, [M, factor] */
  machDry: [number, number][];
  machAb: [number, number][];
  startTime: number;
  /** false = no afterburner (high-bypass): lever 0..1 maps to idle..max */
  afterburner?: boolean;
  /** density exponent of the thrust lapse in the troposphere (default 0.7) */
  lapseExp?: number;
  /** TSFC multiplier slope with Mach: tsfc·(1 + tsfcMach·M) */
  tsfcMach?: number;
  /** reverse thrust as a fraction of forward thrust at the reverse N1 */
  reverseFrac?: number;
}
export type EngineDef = TurbopropDef | PistonDef | TurbofanDef;

export interface EngineIn {
  lever: number;
  on: boolean;
  hasFuel: boolean;
  rho: number;
  altitude: number;
  /** airspeed component along the thrust axis (m/s) */
  vAxial: number;
  ias: number;
  mach: number;
  /** thrust reversers commanded (turbofan with reverseFrac) */
  reverse?: boolean;
}

const interp = (tab: [number, number][], x: number) => {
  if (x <= tab[0][0]) return tab[0][1];
  for (let i = 1; i < tab.length; i++) {
    if (x <= tab[i][0]) {
      const [x0, y0] = tab[i - 1], [x1, y1] = tab[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return tab[tab.length - 1][1];
};

export class EngineSim {
  thrust = 0;
  /** shaft torque (N m) delivered to the prop; reaction rolls the airframe the other way */
  torque = 0;
  propRpm = 0;
  /** display N1/Ng/rpm fraction */
  n = 0;
  fuelFlow = 0;
  running = false;
  afterburner = 0;
  lever = 0;
  /** reverser deployment 0..1 */
  reverser = 0;
  /** prop-disk induced velocity (m/s) */
  vi = 0;
  power = 0;
  /** prop angular velocity (rad/s, >= 0) */
  omega = 0;
  readonly diskArea: number;
  readonly propInertia: number;
  readonly rotation: number;
  readonly isProp: boolean;

  constructor(readonly def: EngineDef) {
    this.isProp = def.kind !== 'turbofan';
    this.diskArea = def.kind === 'turbofan' ? 0 : Math.PI * (def.propDiameter / 2) ** 2;
    this.propInertia = def.kind === 'turboprop' ? def.propInertia : def.kind === 'piston' ? def.inertia : 0;
    this.rotation = def.kind === 'turbofan' ? 0 : def.rotation;
  }

  /** Angular momentum of the rotating prop (kg m²/s), along the prop axis. */
  get angularMomentum() { return this.propInertia * this.omega * this.rotation; }

  stop() {
    this.thrust = this.torque = this.propRpm = this.n = this.fuelFlow = this.afterburner = this.vi = this.power = this.omega = this.reverser = 0;
    this.running = false;
  }

  update(dt: number, i: EngineIn) {
    this.lever += (Math.max(0, Math.min(1, i.lever)) - this.lever) * Math.min(1, dt / 0.08);
    const on = i.on && i.hasFuel;
    const d = this.def;
    if (d.kind === 'turboprop') this.updTurboprop(d, dt, i, on);
    else if (d.kind === 'piston') this.updPiston(d, dt, i, on);
    else this.updFan(d, dt, i, on);
  }

  /** Jump to the steady state for the given lever (trim / reset). */
  setSteady(lever: number, i: EngineIn) {
    this.lever = lever;
    const d = this.def;
    this.running = i.on && i.hasFuel;
    if (!this.running) { this.stop(); return; }
    if (d.kind === 'turboprop') { this.n = d.ngIdle + (1 - d.ngIdle) * lever; this.updTurboprop(d, 0, i, true); }
    else if (d.kind === 'piston') {
      let lo = 100, hi = d.rpmMax * 1.3;
      for (let k = 0; k < 50; k++) {
        const mid = 0.5 * (lo + hi);
        if (this.pistonNetTorque(d, mid, i) > 0) lo = mid; else hi = mid;
      }
      this.omega = (0.5 * (lo + hi) * Math.PI) / 30;
      this.updPiston(d, 0, i, true);
    } else {
      const ab = d.afterburner !== false;
      this.n = !ab ? d.nIdle + (1 - d.nIdle) * lever : lever <= 0.9 ? d.nIdle + ((1 - d.nIdle) * lever) / 0.9 : 1;
      this.afterburner = ab && lever > 0.9 ? (lever - 0.9) / 0.1 : 0;
      this.reverser = 0;
      this.updFan(d, 0, i, true);
    }
  }

  private propThrustFromPower(P: number, V: number, rho: number, eta: number, fom: number) {
    if (P <= 1) return 0;
    const A = this.diskArea;
    const tStatic = Math.cbrt(2 * rho * A * (fom * P) ** 2);
    const v0 = (eta * P) / tStatic;
    return (eta * P) / Math.sqrt(V * V + v0 * v0);
  }
  private setInduced(V: number, rho: number) {
    const T = Math.max(0, this.thrust);
    const Vp = Math.max(0, V);
    this.vi = 0.5 * (-Vp + Math.sqrt(Vp * Vp + (2 * T) / (rho * this.diskArea)));
  }

  private updTurboprop(d: TurbopropDef, dt: number, i: EngineIn, on: boolean) {
    if (on) {
      if (!this.running) {
        this.n += (dt * d.ngIdle) / d.startTime;
        if (this.n >= 0.5 * d.ngIdle) this.running = true;
      }
      if (this.running) {
        const cmd = d.ngIdle + (1 - d.ngIdle) * this.lever;
        const tau = cmd > this.n ? d.tauUp * (this.n < d.ngIdle + 0.1 ? 1.8 : 1) : d.tauDown;
        if (dt > 0) this.n += (cmd - this.n) * Math.min(1, dt / tau);
      }
    } else {
      this.running = false;
      if (dt > 0) this.n += (0 - this.n) * Math.min(1, dt / 4);
    }
    const sigma = i.rho / RHO0;
    let pAvail = d.pRated * (sigma >= d.flatSigma ? 1 : Math.pow(sigma / d.flatSigma, 0.9));
    if (d.pms) {
      const t = Math.max(0, Math.min(1, (i.ias - d.pms.vLow) / (d.pms.vHigh - d.pms.vLow)));
      pAvail *= d.pms.fracLow + (1 - d.pms.fracLow) * t;
    }
    const x = Math.max(0, Math.min(1, (this.n - d.ngIdle) / (1 - d.ngIdle)));
    const P = this.running ? pAvail * (d.idlePower + (1 - d.idlePower) * Math.pow(x, 1.25)) : 0;
    this.power = P;
    const npFrac = Math.min(1, this.n / d.ngIdle);
    this.propRpm = d.propRpm * (this.running ? npFrac : npFrac * 0.6);
    this.omega = (this.propRpm * Math.PI) / 30;
    const V = Math.max(0, i.vAxial);
    let T = this.propThrustFromPower(P, V, i.rho, d.eta, d.fom);
    // fine-pitch prop drag at low power (flight idle / windmilling)
    const idleLike = 1 - Math.min(1, P / (0.15 * d.pRated));
    T -= 0.5 * i.rho * V * V * this.diskArea * 0.045 * idleLike;
    this.thrust = T;
    this.torque = P / Math.max(30, this.omega);
    this.fuelFlow = this.running ? d.bsfc * Math.max(P, 0.25 * d.pRated) : 0;
    this.setInduced(V, i.rho);
  }

  private pistonCoeffs(d: PistonDef, n: number, V: number) {
    const J = Math.max(0, Math.min(2.2, V / (Math.max(n, 4) * d.propDiameter)));
    const ct = d.ct[0] + d.ct[1] * J + d.ct[2] * J * J;
    const cp = d.cp[0] + d.cp[1] * J + d.cp[2] * J * J;
    return [ct, cp];
  }
  private pistonPower(d: PistonDef, rpm: number, i: EngineIn, running: boolean) {
    const sigma = i.rho / RHO0;
    const alt = Math.max(0, 1.132 * sigma - 0.132);
    const map = d.idleMap + (1 - d.idleMap) * this.lever;
    const ind = running ? d.pRated * (rpm / d.rpmRated) * map * alt : 0;
    const fr = d.pRated * d.frictionFrac * (rpm / d.rpmRated) ** 2;
    return ind - fr;
  }
  private pistonNetTorque(d: PistonDef, rpm: number, i: EngineIn) {
    const w = (rpm * Math.PI) / 30, n = rpm / 60;
    const [, cp] = this.pistonCoeffs(d, n, Math.max(0, i.vAxial));
    const qProp = (cp * i.rho * n * n * d.propDiameter ** 5) / (2 * Math.PI);
    return this.pistonPower(d, rpm, i, true) / Math.max(w, 1) - qProp;
  }

  private updPiston(d: PistonDef, dt: number, i: EngineIn, on: boolean) {
    let rpm = (this.omega * 30) / Math.PI;
    if (!on) this.running = false;
    else if (!this.running) {
      // starter cranks the engine, fires above 350 rpm
      if (rpm > 350) this.running = true;
    }
    const n = rpm / 60, V = Math.max(0, i.vAxial);
    const D = d.propDiameter;
    const [ct, cp] = this.pistonCoeffs(d, n, V);
    const qProp = (cp * i.rho * n * n * D ** 5) / (2 * Math.PI);
    const pEng = this.pistonPower(d, rpm, i, this.running);
    let qNet = pEng / Math.max(this.omega, 5) - qProp;
    if (on && !this.running) qNet += 120; // starter torque
    if (dt > 0) {
      this.omega = Math.max(0, this.omega + (qNet / d.inertia) * dt);
      // stopped prop stays stopped with some static friction unless windmilling hard
      if (!this.running && this.omega < 3 && qNet < 30) this.omega = Math.max(0, this.omega - 30 * dt);
      rpm = (this.omega * 30) / Math.PI;
    }
    const nn = rpm / 60;
    let T = ct * i.rho * nn * nn * D ** 4;
    if (nn < 4) T -= 0.5 * i.rho * V * V * this.diskArea * 0.04 * (1 - nn / 4);
    this.thrust = T;
    this.propRpm = rpm;
    this.power = Math.max(0, pEng);
    this.torque = Math.max(0, pEng) / Math.max(this.omega, 5);
    this.n = rpm / d.rpmRated;
    this.fuelFlow = this.running ? d.bsfc * Math.max(this.power, 0.125 * d.pRated) : 0;
    this.setInduced(V, i.rho);
  }

  private updFan(d: TurbofanDef, dt: number, i: EngineIn, on: boolean) {
    let abCmd = 0;
    if (on) {
      if (!this.running) {
        this.n += (dt * d.nIdle) / d.startTime;
        if (this.n >= 0.55 * d.nIdle) this.running = true;
      }
      if (this.running) {
        const lv = this.lever;
        const ab = d.afterburner !== false;
        let cmd = !ab ? d.nIdle + (1 - d.nIdle) * lv : lv <= 0.9 ? d.nIdle + ((1 - d.nIdle) * lv) / 0.9 : 1;
        abCmd = ab && lv > 0.9 ? (lv - 0.9) / 0.1 : 0;
        // reversers: deploy (2 s), then spool to reverse N1
        if (dt > 0 && d.reverseFrac) this.reverser += Math.max(-dt / 1.5, Math.min(dt / 2, (i.reverse ? 1 : 0) - this.reverser));
        if (this.reverser > 0.5) cmd = d.nIdle + (1 - d.nIdle) * 0.7;
        const tau = cmd > this.n ? d.tauUp * (this.n < 0.85 ? 2.2 : 1) : d.tauDown;
        if (dt > 0) this.n += (cmd - this.n) * Math.min(1, dt / tau);
      }
    } else {
      this.running = false;
      if (dt > 0) this.n += (0 - this.n) * Math.min(1, dt / 5);
    }
    if (dt > 0) {
      const target = this.running && this.n > 0.96 ? abCmd : 0;
      const rate = target > this.afterburner ? 1.6 : 4;
      this.afterburner += Math.max(-rate * dt, Math.min(rate * dt, target - this.afterburner));
    } else if (!(this.running && this.n > 0.96)) this.afterburner = 0;
    const sigma = i.rho / RHO0;
    const s11 = 0.2971;
    const le = d.lapseExp ?? 0.7;
    const lapse = i.altitude <= 11000 ? Math.pow(sigma, le) : Math.pow(s11, le) * (sigma / s11);
    const x = Math.max(0, Math.min(1, (this.n - d.nIdle) / (1 - d.nIdle)));
    const fDry = this.running ? d.idleThrustFrac + (1 - d.idleThrustFrac) * Math.pow(x, 1.6) : 0;
    const tDry = d.milThrust * fDry * lapse * interp(d.machDry, i.mach);
    const tAbInc = this.afterburner * Math.max(0, d.abThrust * lapse * interp(d.machAb, i.mach) - d.milThrust * lapse * interp(d.machDry, i.mach));
    // ram drag of a windmilling engine
    const ram = this.running ? 0 : 0.5 * i.rho * i.vAxial * i.vAxial * 0.08;
    const rev = this.reverser;
    this.thrust = tDry * (1 - rev * (1 + (d.reverseFrac ?? 0))) + tAbInc - ram;
    const tsfc = d.tsfcDry * (1 + (d.tsfcMach ?? 0) * i.mach);
    this.fuelFlow = this.running ? tsfc * Math.max(tDry, 0.08 * d.milThrust * lapse) + d.tsfcAb * tAbInc : 0;
    this.propRpm = 0;
    this.torque = 0;
    this.vi = 0;
    this.power = 0;
  }
}
