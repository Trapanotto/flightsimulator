// Fracture planning: which structural joints fail for a given impact, how damaged every part is,
// and how violent the break-up is (separation speed, shard count, fireball size). Pure + deterministic.
import type { CrashInfo } from '../sim/types';
import { clamp, qRot, Rng, saturate, smooth } from './math';

/** Minimal per-part description (matches aircraft/render PartInfo). */
export interface PartLike {
  index: number;
  name: string;
  parent: number;
  breakable: boolean;
  tags: string[];
  massFraction: number;
  com: ArrayLike<number>;
  aabb: { min: ArrayLike<number>; max: ArrayLike<number> };
  /** Rest-model → world (column-major doubles). */
  world: ArrayLike<number>;
}

export type CrashClass = 'minor' | 'moderate' | 'severe' | 'catastrophic';

export interface FracturePlan {
  /** 1 = the joint between part i and its parent fails. */
  breaks: Uint8Array;
  /** 1 = propeller blade curled/bent in place (not detached). */
  curl: Uint8Array;
  /** Visual damage 0..1 per part (soot / dents; ≥ 0.65 burns). */
  damage: Float32Array;
  /** Effective impact speed (m/s) combining normal and tangential components. */
  severity: number;
  crashClass: CrashClass;
  /** Base separation speed (m/s) of broken pieces. */
  separation: number;
  /** Number of generic shards to scatter. */
  shards: number;
  /** Fireball scale (0 = none, 1 ≈ 300 kg of fuel at high speed). */
  fireball: number;
  /** Aircraft velocity / angular velocity (world) after the impact impulse at the contact point. */
  vAfter: Float64Array;
  wAfter: Float64Array;
}

/** Equivalent local crush speed (m/s) a joint survives, from naming / tags (generic across models). */
export function partStrength(p: { name: string; tags: string[] }): number {
  const n = p.name.toLowerCase();
  if (p.tags.includes('blade') || /blade/.test(n)) return 7;
  if (/door/.test(n)) return 9;
  if (p.tags.includes('gear') || /gear|leg|strut|wheel/.test(n)) return 10;
  if (/canopy|hatch|antenna|probe|pitot/.test(n)) return 14;
  if (/aileron|elevator|rudder|flap|slat|spoiler|brake|tab|flaperon|lef|tef/.test(n)) return 15;
  if (/float/.test(n)) return 18;
  // airliner engines hang on fuse pins designed to shear off before they tear the wing box
  if (/engine|nacelle|pylon/.test(n)) return 16;
  if (/fus|body|cockpit|nose|tailcone/.test(n)) return 36;
  if (/outer|tip/.test(n)) return 23;
  if (/wing/.test(n)) return 31;
  if (/stab|fin|tail|vtail|htail/.test(n)) return 21;
  if (/hub|spinner|prop/.test(n)) return 26;
  if (/pod|tank|missile|store/.test(n)) return 22;
  return 18;
}

/** Parts that carry fuel or hot engine parts (fire candidates). */
export function isFuelPart(name: string) { return /wing|tank|fus.*(centre|center|mid)|centre|center/i.test(name) && !/outer|tip|flap|aileron/i.test(name); }
export function isEnginePart(name: string) { return /engine|nacelle|hub|fuselagefront|nose|cowl|jet|exhaust|nozzle/i.test(name); }

export function classify(sev: number): CrashClass {
  return sev < 12 ? 'minor' : sev < 30 ? 'moderate' : sev < 55 ? 'severe' : 'catastrophic';
}

/** Model-space union bounds of all parts. */
export function modelExtent(parts: PartLike[], out = new Float64Array(6)) {
  out[0] = out[1] = out[2] = Infinity; out[3] = out[4] = out[5] = -Infinity;
  for (const p of parts) {
    if (p.massFraction <= 0) continue;
    for (let k = 0; k < 3; k++) { out[k] = Math.min(out[k], p.aabb.min[k]); out[3 + k] = Math.max(out[3 + k], p.aabb.max[k]); }
  }
  if (!isFinite(out[0])) { out.fill(-1, 0, 3); out.fill(1, 3, 6); }
  return out;
}

const _t = new Float64Array(3), _w = new Float64Array(3);

export interface PlanOptions {
  /** Gear extended (0..1): retracted legs are protected in the wells. */
  gear?: number;
  /** Propeller turning (rpm) – a turning prop curls / sheds on ground contact. */
  propRpm?: number;
}

/**
 * Plan the break-up for a crash. `position`/`orientation` = aircraft CG pose at impact, `mass` in kg.
 */
export function planCrash(parts: PartLike[], crash: CrashInfo, position: ArrayLike<number>, orientation: ArrayLike<number>, mass: number, rng: Rng, opt: PlanOptions = {}): FracturePlan {
  const n = parts.length;
  const plan: FracturePlan = {
    breaks: new Uint8Array(n), curl: new Uint8Array(n), damage: new Float32Array(n),
    severity: 0, crashClass: 'minor', separation: 0, shards: 0, fireball: 0, vAfter: new Float64Array(3), wAfter: new Float64Array(3),
  };
  const ext = modelExtent(parts);
  const dx = ext[3] - ext[0], dy = ext[4] - ext[1], dz = ext[5] - ext[2];
  const L = Math.max(dx, dz, 2);
  const H = Math.max(dy, 1);
  const nrm = crash.normal, v = crash.velocity;
  const nl = Math.hypot(nrm[0], nrm[1], nrm[2]) || 1;
  const nx = nrm[0] / nl, ny = nrm[1] / nl, nz = nrm[2] / nl;
  const vDotN = v[0] * nx + v[1] * ny + v[2] * nz;
  const vn = Math.max(crash.normalSpeed, -vDotN, 0);
  const vtx = v[0] - vDotN * nx, vty = v[1] - vDotN * ny, vtz = v[2] - vDotN * nz;
  const vt = Math.hypot(vtx, vty, vtz);
  // water absorbs less tangentially (skipping) but a steep entry is like concrete
  const tangK = crash.water ? 0.12 : 0.35;
  const sev = Math.sqrt(vn * vn + (tangK * vt) ** 2);
  plan.severity = sev;
  plan.crashClass = classify(sev);
  // bigger aircraft: slightly weaker in impact-speed terms (square–cube), clamped
  const sizeK = clamp(Math.pow(mass / 3000, -0.05), 0.85, 1.15);

  // world angular velocity
  qRot(_w, orientation, crash.angularVelocity[0], crash.angularVelocity[1], crash.angularVelocity[2]);
  const wx = _w[0], wy = _w[1], wz = _w[2];
  const gearK = opt.gear ?? 1;

  // ---------------------------------------------------------------- per-part loads
  const load = new Float64Array(n), strength = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = parts[i];
    const W = p.world, c = p.com;
    const cx = W[0] * c[0] + W[4] * c[1] + W[8] * c[2] + W[12];
    const cy = W[1] * c[0] + W[5] * c[1] + W[9] * c[2] + W[13];
    const cz = W[2] * c[0] + W[6] * c[1] + W[10] * c[2] + W[14];
    const rx = cx - position[0], ry = cy - position[1], rz = cz - position[2];
    // local velocity of the part
    const pvx = v[0] + wy * rz - wz * ry, pvy = v[1] + wz * rx - wx * rz, pvz = v[2] + wx * ry - wy * rx;
    const pvn = Math.max(0, -(pvx * nx + pvy * ny + pvz * nz));
    const pvd = pvx * nx + pvy * ny + pvz * nz;
    const pvt = Math.hypot(pvx - pvd * nx, pvy - pvd * ny, pvz - pvd * nz);
    const vloc = Math.sqrt(pvn * pvn + (tangK * pvt) ** 2);
    const d = Math.hypot(cx - crash.point[0], cy - crash.point[1], cz - crash.point[2]);
    const prox = Math.exp(-d / (0.32 * L));
    const hN = (rx * nx + ry * ny + rz * nz) / H; // height above the CG along the normal (in heights)
    const exposure = saturate(0.5 - hN);
    const contact = vloc * (0.3 + 0.7 * prox) * (0.55 + 0.45 * exposure);
    const inertial = sev * 0.55;
    load[i] = Math.max(contact, inertial) * (0.88 + 0.24 * rng.next());
    let s = partStrength(p) * sizeK;
    if (p.tags.includes('gear') && gearK < 0.5) s *= 3; // retracted legs are protected
    strength[i] = s;
  }

  // ---------------------------------------------------------------- joints
  const rpm = opt.propRpm ?? 0;
  for (let i = 1; i < n; i++) {
    const p = parts[i];
    if (!p.breakable || p.parent < 0) continue;
    const r = load[i] / strength[i];
    const blade = p.tags.includes('blade') || /blade/i.test(p.name);
    if (blade) {
      // a prop touching the ground curls; it only sheds blades in violent impacts
      if (r > 2.6) plan.breaks[i] = 1;
      else if (r > 0.55 && (rpm > 50 || sev > 6)) plan.curl[i] = 1;
      continue;
    }
    if (r > 1) plan.breaks[i] = 1;
  }
  // catastrophic: progressive total fragmentation beyond ~60 m/s
  if (sev > 60) {
    const pAll = smooth(60, 85, sev);
    for (let i = 1; i < n; i++) if (parts[i].breakable && rng.next() < pAll) plan.breaks[i] = 1;
  }

  // ---------------------------------------------------------------- damage
  const fuelFire = !crash.water && crash.fuel > 15 && sev > 22;
  for (let i = 0; i < n; i++) {
    const r = load[i] / strength[i];
    let d = r > 0.3 ? 0.12 + 0.5 * r : 0.35 * r;
    if (plan.breaks[i]) d += 0.15;
    if (plan.curl[i]) d = Math.max(d, 0.55);
    if (fuelFire && (isFuelPart(parts[i].name) || isEnginePart(parts[i].name))) d += 0.3 * smooth(22, 45, sev);
    if (crash.water) d *= 0.55;
    plan.damage[i] = clamp(d, 0, 0.97);
  }

  // ---------------------------------------------------------------- violence
  plan.separation = sev < 12 ? 0.25 * sev * 0.2 : 0.11 * sev;
  plan.shards = sev <= 14 ? 0 : Math.min(600, Math.round(Math.pow(sev - 14, 1.6) * 1.25 * Math.pow(mass / 3000, 0.35) * (crash.water ? 0.35 : 1)));
  plan.fireball = !crash.water && crash.fuel > 5 ? Math.min(3, smooth(16, 48, sev) * Math.cbrt(crash.fuel / 300)) : 0;

  // ---------------------------------------------------------------- impact impulse at the contact point (airframe as one rigid body)
  const M = Math.max(mass, 1);
  const k = M / 12;
  const Ix = k * (dy * dy + dz * dz), Iy = k * (dx * dx + dz * dz), Iz = k * (dx * dx + dy * dy);
  const rx = crash.point[0] - position[0], ry = crash.point[1] - position[1], rz = crash.point[2] - position[2];
  const ivx = v[0] + wy * rz - wz * ry, ivy = v[1] + wz * rx - wx * rz, ivz = v[2] + wx * ry - wy * rx;
  const ivn = ivx * nx + ivy * ny + ivz * nz;
  plan.vAfter[0] = v[0]; plan.vAfter[1] = v[1]; plan.vAfter[2] = v[2];
  plan.wAfter[0] = wx; plan.wAfter[1] = wy; plan.wAfter[2] = wz;
  if (ivn < 0) {
    const q = orientation;
    // inverse inertia in world: R diag(1/I) Rᵀ
    const invIw = (x: number, y: number, z: number, o: Float64Array) => {
      const qi = [-q[0], -q[1], -q[2], q[3]];
      qRot(o, qi, x, y, z);
      return qRot(o, q, o[0] / Ix, o[1] / Iy, o[2] / Iz);
    };
    const keff = (ux: number, uy: number, uz: number) => {
      const cx = ry * uz - rz * uy, cy = rz * ux - rx * uz, cz = rx * uy - ry * ux;
      invIw(cx, cy, cz, _t);
      return 1 / M + (_t[1] * rz - _t[2] * ry) * ux + (_t[2] * rx - _t[0] * rz) * uy + (_t[0] * ry - _t[1] * rx) * uz;
    };
    // only part of the impulse is taken here (the solver resolves the rest through contacts)
    const share = 0.6;
    const jn = (-ivn * share) / keff(nx, ny, nz);
    const tx = ivx - ivn * nx, ty = ivy - ivn * ny, tz = ivz - ivn * nz;
    const tl = Math.hypot(tx, ty, tz);
    let jt = 0, ux = 0, uy = 0, uz = 0;
    if (tl > 1e-6) { ux = tx / tl; uy = ty / tl; uz = tz / tl; jt = Math.min(0.5 * jn, (tl * share) / keff(ux, uy, uz)); }
    const Px = jn * nx - jt * ux, Py = jn * ny - jt * uy, Pz = jn * nz - jt * uz;
    plan.vAfter[0] += Px / M; plan.vAfter[1] += Py / M; plan.vAfter[2] += Pz / M;
    invIw(ry * Pz - rz * Py, rz * Px - rx * Pz, rx * Py - ry * Px, _t);
    plan.wAfter[0] += _t[0]; plan.wAfter[1] += _t[1]; plan.wAfter[2] += _t[2];
  }
  return plan;
}

/** Overstress break-up in flight: one or both wings fail at the root, the canopy may go. */
export function planMidAir(parts: PartLike[], rng: Rng, positiveG: boolean): FracturePlan {
  const n = parts.length;
  const plan: FracturePlan = {
    breaks: new Uint8Array(n), curl: new Uint8Array(n), damage: new Float32Array(n),
    severity: 0, crashClass: 'severe', separation: 3, shards: 40, fireball: 0, vAfter: new Float64Array(3), wAfter: new Float64Array(3),
  };
  // top-level wing panels: breakable parts named *wing* whose parent is not a wing
  const isWing = (i: number) => i > 0 && /wing/i.test(parts[i].name);
  const roots: number[] = [];
  for (let i = 1; i < n; i++) if (parts[i].breakable && isWing(i) && !isWing(parts[i].parent)) roots.push(i);
  const left = roots.filter((i) => /l$|left|_l\b/i.test(parts[i].name) || (parts[i].aabb.min[0] + parts[i].aabb.max[0]) < 0);
  const right = roots.filter((i) => !left.includes(i));
  const first = rng.next() < 0.5 ? left : right, second = first === left ? right : left;
  for (const i of first) plan.breaks[i] = 1;
  if (rng.next() < 0.45) for (const i of second) plan.breaks[i] = 1;
  if (!roots.length) {
    // no named wings – break the largest breakable child of the root
    let best = -1;
    for (let i = 1; i < n; i++) if (parts[i].breakable && (best < 0 || parts[i].massFraction > parts[best].massFraction)) best = i;
    if (best > 0) plan.breaks[best] = 1;
  }
  for (let i = 1; i < n; i++) if (parts[i].breakable && /canopy/i.test(parts[i].name) && rng.next() < 0.6) plan.breaks[i] = 1;
  for (let i = 0; i < n; i++) plan.damage[i] = plan.breaks[i] ? 0.45 : 0.15;
  void positiveG;
  return plan;
}
