// Shared headless test utilities (still air, flat ground at 0 m unless noted).
import { v3 } from '../../core/math';
import { StillAir, PlaneSurface, type SurfaceQuery } from '../env';
import { FlightModel } from '../model';
import { evalTrim, resetTrimmed, solveTrim, type TrimCondition } from '../trim';
import { defaultControls, type AircraftId, type ControlInput } from '../types';
import { G0 } from '../atmosphere';

export const still = new StillAir();
export const flat: SurfaceQuery = new PlaneSurface(0);
export const KT = 0.514444;

export function trimmedModel(id: AircraftId, tas: number, alt: number, opts: { flaps?: number; gearDown?: boolean; gamma?: number; throttle?: number } = {}) {
  const m = new FlightModel(id);
  const c = defaultControls();
  const t = resetTrimmed(m, { position: [0, alt, 0], heading: 0, tas, ...opts }, c);
  return { m, c, t };
}

export function run(m: FlightModel, c: ControlInput, seconds: number, ground: SurfaceQuery | null = flat, cb?: (t: number) => void | boolean) {
  const n = Math.round(seconds * 240);
  for (let i = 0; i < n; i++) {
    m.step(1 / 240, c, still, ground);
    if (cb && cb(i / 240) === true) return i / 240;
    if (m.state.crashed) return i / 240;
  }
  return seconds;
}

/** 1-g stall speed (TAS at SL ≈ CAS): max trimmable lift over an AoA sweep at idle power. */
export function stallSpeed(id: AircraftId, flaps: number, gearDown: boolean, mass?: number) {
  const m = new FlightModel(id);
  if (mass) { m.state.fuel = Math.max(0, mass - m.def.massEmpty - m.def.payload); m.updateMass(); }
  const W = m.mass * G0;
  let V = 40;
  const res = [0, 0, 0, 0, 0, 0];
  const f = m.def.fcs;
  for (let pass = 0; pass < 3; pass++) {
    const c: TrimCondition = { position: [0, 0, 0], tas: V, throttle: 0, flaps, gearDown };
    let Lmax = 0;
    for (let a = 0; a <= 50; a += 0.25) {
      const al = (a * Math.PI) / 180;
      const fm = (de: number) => evalTrim(m, c, [al, 0, de, 0, 0, 0], res)[3];
      let lo = -f.elevDown, hi = f.elevUp;
      const flo = fm(lo), fhi = fm(hi);
      if (Math.sign(flo) === Math.sign(fhi)) continue; // cannot balance pitch at this AoA
      for (let k = 0; k < 40; k++) {
        const mid = 0.5 * (lo + hi);
        if (Math.sign(fm(mid)) === Math.sign(flo)) lo = mid; else hi = mid;
      }
      fm(0.5 * (lo + hi));
      const fw = m.toWorld(v3(), m.Fb[0], m.Fb[1], m.Fb[2]);
      if (fw[1] > Lmax) Lmax = fw[1];
    }
    V = V * Math.sqrt(W / Lmax);
  }
  return V;
}

/** Highest TAS where level trim needs throttle ≤ 1. */
export function maxLevelSpeed(id: AircraftId, alt: number, lo: number, hi: number) {
  const m = new FlightModel(id);
  const need = (V: number) => {
    const t = solveTrim(m, { position: [0, alt, 0], tas: V, gamma: 0, gearDown: false, flaps: 0 });
    return t.residual < 1e-4 ? t.throttle : 2;
  };
  // throttle may clamp at 1.3 in the solver; use the trim with throttle fixed at 1 → gamma = 0
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    const t = solveTrim(m, { position: [0, alt, 0], tas: mid, throttle: 1, gearDown: false, flaps: 0 });
    if (t.residual < 1e-4 && t.gamma > 0) lo = mid; else hi = mid;
  }
  void need;
  return 0.5 * (lo + hi);
}

/** Steady climb at full throttle (fixed) at tas → vertical speed. */
export function climbRate(id: AircraftId, tas: number, throttle = 1, alt = 0) {
  const m = new FlightModel(id);
  const t = solveTrim(m, { position: [0, alt, 0], tas, throttle, gearDown: false, flaps: 0 });
  return { vs: tas * Math.sin(t.gamma), t, m };
}

/** Lowest point (wheels if down, float keels) relative to the CG in world y, for the current attitude. */
export function lowestOffset(m: FlightModel, includeWheels = true) {
  let lo = 0;
  const p = v3();
  if (includeWheels) for (const w of m.def.wheels) { m.toWorld(p, w.pos[0], w.pos[1], w.pos[2]); lo = Math.min(lo, p[1]); }
  for (const f of m.def.floats ?? []) for (const k of f.keel) { m.toWorld(p, f.x, k[1], k[0]); lo = Math.min(lo, p[1]); }
  return lo;
}
