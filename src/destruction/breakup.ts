// One aircraft's break-up: captures the part hierarchy, splits it into rigid bodies according to the
// fracture plan, keeps splitting on hard secondary impacts and drives the instance's part overrides.
import type { AircraftState, CrashInfo } from '../sim/types';
import { isEnginePart, isFuelPart, partStrength, planCrash, planMidAir, type CrashClass, type FracturePlan, type PartLike } from './fracture';
import { clamp, m4FromQuatPos, m4InvRigid, m4Mul, m4Point, m4ToQuat, qRot, Rng, seedFrom } from './math';
import { Body, DebrisSolver } from './rigid';

/** The part API of an aircraft instance (AircraftInstance satisfies it). */
export interface BreakableInstance {
  getParts(): PartLike[];
  setPartOverride(name: string | number, worldPos: ArrayLike<number> | null, quat: ArrayLike<number> | null): void;
  clearOverrides(): void;
  setPartDamage(name: string | number, d: number): void;
  setPartVisible(name: string | number, v: boolean): void;
  repair(): void;
  /** Model-space animated part matrices (AircraftInstance.anim); identity assumed when absent. */
  readonly anim?: ArrayLike<ArrayLike<number>>;
  readonly model?: {
    livery?: { paint?: { color: ArrayLike<number> }[] };
    anchors?: {
      wheels?: { part: number }[];
      wingtips?: { part: number }[];
      props?: { hubPart: number; bladeParts: number[] }[];
    };
  };
}

/** Per-body bookkeeping of a wreck. */
export class WreckBody {
  body: Body | null = null;
  head = -1;
  /** COM in the capture frame of its parts. */
  readonly cl = new Float64Array(3);
  mass = 0;
  nParts = 0;
  /** Fire: seconds left and initial duration; hot 0..1 (glow / steam). */
  fire = 0;
  fireMax = 1;
  hot = 0;
  /** Contains fuel tanks / the engine. */
  fuel = false;
  engine = false;
  /** Largest dimension (m). */
  size = 1;
  /** No visible geometry (e.g. an empty root): parked, not simulated, ignored by queries. */
  ghost = false;
  /** Effects bookkeeping (owned by the effects layer). */
  fxA = 0;
  fxB = 0;
  readonly fxPos = new Float64Array(3);
  fxHasPos = false;
  get active() { return this.body !== null; }
  get burning() { return this.fire > 0 ? Math.min(1, (this.fire / this.fireMax) * 1.6) : 0; }
}

export interface WreckListener {
  onCrash?(w: Wreck): void;
  /** Hard impact of a debris body (m/s), after the initial crash. */
  onImpact?(w: Wreck, wb: WreckBody, speed: number): void;
  /** Request shards: count, position, velocity, spread speed, hot fraction. */
  spawnShards?(w: Wreck, count: number, pos: ArrayLike<number>, vel: ArrayLike<number>, spread: number, hot: number, normal: ArrayLike<number>): void;
}

export interface DamageFlags {
  gearCollapsed: ArrayLike<boolean>;
  propStrike: boolean;
  wingtipStrikeL: boolean;
  wingtipStrikeR: boolean;
}

const _T = new Float64Array(16), _T2 = new Float64Array(16), _Ainv = new Float64Array(16), _P = new Float64Array(16), _Pinv = new Float64Array(16);
const _q = new Float64Array(4), _p = new Float64Array(3), _v3 = new Float64Array(3), _r3 = new Float64Array(3);
const IDENT = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

export class Wreck {
  readonly n: number;
  readonly parts: PartLike[];
  /** Part matrices relative to their body's capture frame. */
  private readonly M: Float64Array;
  private readonly pmass: Float64Array;
  private readonly comL: Float64Array;
  /** Body slot of which part i is the head (−1 = not a head). */
  private readonly headOf: Int16Array;
  /** Body slot each part belongs to (−1 = still on the live aircraft). */
  readonly partBody: Int16Array;
  readonly bodies: WreckBody[];
  readonly strength: Float64Array;
  readonly rng = new Rng(1);
  /** Aircraft mass (kg) and largest dimension (m). */
  mass: number;
  size = 10;
  crashed = false;
  midAir = false;
  crash: CrashInfo | null = null;
  plan: FracturePlan | null = null;
  crashClass: CrashClass = 'minor';
  severity = 0;
  /** Seconds since the crash (solver time). */
  t = 0;
  /** Shard palette (linear RGB × 4). */
  readonly palette = new Float32Array([0.8, 0.8, 0.8, 0.3, 0.3, 0.32, 0.08, 0.08, 0.08, 0.5, 0.5, 0.52]);
  private readonly damageApplied: Float32Array;
  /** True once any piece is detached (graded damage or crash). */
  get broken() { for (const b of this.bodies) if (b.body) return true; return false; }

  constructor(readonly inst: BreakableInstance, readonly solver: DebrisSolver, mass: number, readonly listener: WreckListener = {}) {
    this.parts = inst.getParts();
    const n = (this.n = this.parts.length);
    this.M = new Float64Array(n * 16);
    this.pmass = new Float64Array(n);
    this.comL = new Float64Array(n * 3);
    this.headOf = new Int16Array(n).fill(-1);
    this.partBody = new Int16Array(n).fill(-1);
    this.bodies = [];
    for (let i = 0; i < n + 1; i++) this.bodies.push(new WreckBody());
    this.strength = new Float64Array(n);
    this.damageApplied = new Float32Array(n);
    this.mass = mass;
    for (let i = 0; i < n; i++) this.strength[i] = partStrength(this.parts[i]);
    let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity, mnz = Infinity, mxz = -Infinity;
    for (const p of this.parts) {
      if (p.massFraction <= 0) continue;
      mnx = Math.min(mnx, p.aabb.min[0]); mxx = Math.max(mxx, p.aabb.max[0]);
      mny = Math.min(mny, p.aabb.min[1]); mxy = Math.max(mxy, p.aabb.max[1]);
      mnz = Math.min(mnz, p.aabb.min[2]); mxz = Math.max(mxz, p.aabb.max[2]);
    }
    if (isFinite(mnx)) this.size = Math.max(mxx - mnx, mxy - mny, mxz - mnz);
    // palette from the livery (first distinct paint colours)
    const paint = inst.model?.livery?.paint ?? [];
    let k = 0;
    for (const r of paint) {
      if (k >= 2) break;
      const c = r.color;
      let dup = false;
      for (let j = 0; j < k; j++) if (Math.abs(this.palette[j * 3] - c[0]) + Math.abs(this.palette[j * 3 + 1] - c[1]) + Math.abs(this.palette[j * 3 + 2] - c[2]) < 0.05) dup = true;
      if (dup) continue;
      this.palette[k * 3] = c[0]; this.palette[k * 3 + 1] = c[1]; this.palette[k * 3 + 2] = c[2];
      k++;
    }
    if (k === 1) { this.palette[3] = this.palette[0] * 0.6; this.palette[4] = this.palette[1] * 0.6; this.palette[5] = this.palette[2] * 0.6; }
  }

  // ---------------------------------------------------------------- capture / assignment
  /** Capture parts still on the live aircraft (or `only` subtree) relative to pose P. */
  private capture(parts: PartLike[], P: Float64Array, onlyHead = -1) {
    m4InvRigid(_Pinv, P);
    for (let i = 0; i < this.n; i++) {
      if (this.partBody[i] !== -1) continue;
      if (onlyHead >= 0 && !this.inSubtree(i, onlyHead)) continue;
      const p = parts[i];
      const Mi = this.M.subarray(i * 16, i * 16 + 16);
      m4Mul(Mi, _Pinv, p.world);
      this.pmass[i] = p.massFraction * this.mass;
      m4Point(this.comL, Mi, p.com[0], p.com[1], p.com[2], i * 3);
    }
  }
  private inSubtree(i: number, h: number) {
    while (i >= 0) { if (i === h) return true; i = this.parts[i].parent; }
    return false;
  }
  private reassign() {
    for (let i = 0; i < this.n; i++) {
      const h = this.headOf[i];
      const par = this.parts[i].parent;
      this.partBody[i] = h >= 0 ? h : par >= 0 ? this.partBody[par] : -1;
    }
  }
  private freeSlot(): number {
    for (let s = 0; s < this.bodies.length; s++) if (!this.bodies[s].body && this.bodies[s].head < 0) return s;
    return -1;
  }

  /** (Re)compute mass properties, box and contact points of slot s from its parts. Keeps pose continuity if `keepFrame`. */
  private buildBody(s: number) {
    const wb = this.bodies[s], b = wb.body!;
    let m = 0, cx = 0, cy = 0, cz = 0, np = 0, geo = 0;
    wb.fuel = false; wb.engine = false;
    for (let i = 0; i < this.n; i++) {
      if (this.partBody[i] !== s) continue;
      const mi = Math.max(this.pmass[i], 1e-3);
      m += mi; cx += mi * this.comL[i * 3]; cy += mi * this.comL[i * 3 + 1]; cz += mi * this.comL[i * 3 + 2];
      np++;
      if (this.hasGeometry(i)) geo++;
      if (this.pmass[i] > 0.02 * this.mass && isFuelPart(this.parts[i].name)) wb.fuel = true;
      if (isEnginePart(this.parts[i].name) && this.pmass[i] > 0.01 * this.mass) wb.engine = true;
    }
    wb.nParts = np;
    wb.mass = m;
    wb.ghost = geo === 0;
    if (wb.ghost) { b.asleep = true; b.v.fill(0); b.w.fill(0); }
    cx /= m; cy /= m; cz /= m;
    wb.cl[0] = cx; wb.cl[1] = cy; wb.cl[2] = cz;
    // union box of the parts' oriented AABB corners (capture frame)
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < this.n; i++) {
      if (this.partBody[i] !== s || !this.hasGeometry(i)) continue;
      const a = this.parts[i].aabb, Mi = this.M.subarray(i * 16, i * 16 + 16);
      for (let c = 0; c < 8; c++) {
        m4Point(_p, Mi, c & 1 ? a.max[0] : a.min[0], c & 2 ? a.max[1] : a.min[1], c & 4 ? a.max[2] : a.min[2]);
        x0 = Math.min(x0, _p[0]); x1 = Math.max(x1, _p[0]); y0 = Math.min(y0, _p[1]); y1 = Math.max(y1, _p[1]); z0 = Math.min(z0, _p[2]); z1 = Math.max(z1, _p[2]);
      }
    }
    if (!isFinite(x0)) { x0 = cx - 0.1; x1 = cx + 0.1; y0 = cy - 0.1; y1 = cy + 0.1; z0 = cz - 0.1; z1 = cz + 0.1; }
    b.setMassBox(m, (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2);
    wb.size = Math.max(x1 - x0, y1 - y0, z1 - z0);
    // contact points: corners of the heaviest parts (max 5 parts × 8)
    b.nPts = 0;
    const used: number[] = _used; used.length = 0;
    for (let k = 0; k < 5; k++) {
      let best = -1;
      for (let i = 0; i < this.n; i++) {
        if (this.partBody[i] !== s || !this.hasGeometry(i) || used.includes(i)) continue;
        if (best < 0 || this.pmass[i] > this.pmass[best]) best = i;
      }
      if (best < 0) break;
      used.push(best);
      const a = this.parts[best].aabb, Mi = this.M.subarray(best * 16, best * 16 + 16);
      for (let c = 0; c < 8; c++) {
        m4Point(_p, Mi, c & 1 ? a.max[0] : a.min[0], c & 2 ? a.max[1] : a.min[1], c & 4 ? a.max[2] : a.min[2]);
        b.addPoint(_p[0] - cx, _p[1] - cy, _p[2] - cz);
      }
    }
    if (b.nPts === 0) b.setBoxPoints((x0 + x1) / 2 - cx, (y0 + y1) / 2 - cy, (z0 + z1) / 2 - cz);
    // material: light panels flutter more, heavier bits slide
    b.friction = 0.5 + 0.1 * this.rng.next();
    b.restitution = 0.12 + 0.12 * this.rng.next();
    b.floodRate = (wb.fuel ? 0.012 : 0.03) * (0.6 + 0.8 * this.rng.next());
  }
  private hasGeometry(i: number) {
    const a = this.parts[i].aabb;
    return this.parts[i].massFraction > 0 && (a.max[0] - a.min[0]) + (a.max[1] - a.min[1]) + (a.max[2] - a.min[2]) > 1e-4;
  }

  /** Body pose matrix T (capture frame → world) of slot s. */
  private poseOf(s: number, out: Float64Array) {
    const wb = this.bodies[s], b = wb.body!;
    qRot(_r3, b.q, wb.cl[0], wb.cl[1], wb.cl[2]);
    return m4FromQuatPos(out, b.q, b.x[0] - _r3[0], b.x[1] - _r3[1], b.x[2] - _r3[2]);
  }

  /** Start body slot s at capture pose P with the rigid velocity field (v, w about point c). */
  private spawn(s: number, P: Float64Array, q: ArrayLike<number>, v: ArrayLike<number>, w: ArrayLike<number>, c: ArrayLike<number>): boolean {
    const b = this.solver.alloc();
    if (!b) return false;
    const wb = this.bodies[s];
    wb.body = b;
    b.tag = s;
    this.buildBody(s);
    m4Point(_p, P, wb.cl[0], wb.cl[1], wb.cl[2]);
    b.x[0] = _p[0]; b.x[1] = _p[1]; b.x[2] = _p[2];
    b.q[0] = q[0]; b.q[1] = q[1]; b.q[2] = q[2]; b.q[3] = q[3];
    const rx = _p[0] - c[0], ry = _p[1] - c[1], rz = _p[2] - c[2];
    b.v[0] = v[0] + w[1] * rz - w[2] * ry;
    b.v[1] = v[1] + w[2] * rx - w[0] * rz;
    b.v[2] = v[2] + w[0] * ry - w[1] * rx;
    b.w[0] = w[0]; b.w[1] = w[1]; b.w[2] = w[2];
    if (wb.ghost) { b.v.fill(0); b.w.fill(0); }
    return true;
  }

  // ---------------------------------------------------------------- graded damage (before a crash)
  /** Detach part `h` (and its subtree) from the flying aircraft with an extra push (world m/s). */
  detachLive(state: AircraftState, h: number, push: ArrayLike<number>): boolean {
    if (this.crashed || h <= 0 || h >= this.n || this.partBody[h] !== -1) return false;
    const s = this.freeSlot();
    if (s < 0) return false;
    const parts = this.inst.getParts();
    m4FromQuatPos(_P, state.orientation, state.position[0], state.position[1], state.position[2]);
    this.capture(parts, _P, h);
    this.headOf[h] = s;
    this.bodies[s].head = h;
    this.reassign();
    qRot(_v3, state.orientation, state.angularVelocity[0], state.angularVelocity[1], state.angularVelocity[2]);
    _r3[0] = state.velocity[0] + push[0]; _r3[1] = state.velocity[1] + push[1]; _r3[2] = state.velocity[2] + push[2];
    if (!this.spawn(s, _P, state.orientation, _r3, _v3, state.position)) { this.headOf[h] = -1; this.bodies[s].head = -1; this.reassign(); return false; }
    const b = this.bodies[s].body!;
    b.w[0] += this.rng.sgn() * 3; b.w[1] += this.rng.sgn() * 3; b.w[2] += this.rng.sgn() * 3;
    this.inst.setPartDamage(h, 0.35);
    this.writeOverride(s);
    return true;
  }

  /** First breakable ancestor-or-self of part i (≥ 1), or −1. */
  breakableAncestor(i: number): number {
    while (i > 0) { if (this.parts[i].breakable) return i; i = this.parts[i].parent; }
    return -1;
  }

  /** React to graded damage flags (rising edges handled by the caller). */
  gradedEvent(kind: 'gear' | 'prop' | 'tipL' | 'tipR', state: AircraftState, index = 0) {
    const A = this.inst.model?.anchors;
    this.rng.seed(seedFrom(state.position[0], state.position[2], index, kind.length));
    qRot(_v3, state.orientation, 0, 0, 0);
    if (kind === 'gear') {
      const w = A?.wheels?.[index];
      const h = w ? this.breakableAncestor(w.part) : -1;
      if (h > 0) {
        const side = index === 1 ? -1 : index === 2 ? 1 : 0;
        qRot(_v3, state.orientation, side * 2.5, -1.5, 1.5);
        this.detachLive(state, h, _v3);
        this.listener.spawnShards?.(this, 6, state.position, state.velocity, 3, 0, UP);
      }
    } else if (kind === 'prop') {
      const pr = A?.props?.[0];
      if (!pr) return;
      for (const bl of pr.bladeParts) this.inst.setPartDamage(bl, 0.6 + 0.3 * this.rng.next());
      // a fast-turning prop throws a blade tip
      if (state.propRpm > 600 && pr.bladeParts.length && this.rng.next() < 0.5) {
        const bl = pr.bladeParts[Math.floor(this.rng.next() * pr.bladeParts.length)];
        qRot(_v3, state.orientation, this.rng.sgn() * 25, 10 + this.rng.next() * 10, -5);
        this.detachLive(state, bl, _v3);
      }
      this.listener.spawnShards?.(this, 12, state.position, state.velocity, 8, 0.2, UP);
    } else {
      const tip = A?.wingtips?.[kind === 'tipL' ? 0 : 1];
      const h = tip ? this.breakableAncestor(tip.part) : -1;
      if (h <= 0) return;
      if (state.groundSpeed > 20) {
        qRot(_v3, state.orientation, kind === 'tipL' ? -3 : 3, 2, 4);
        this.detachLive(state, h, _v3);
        this.listener.spawnShards?.(this, 10, state.position, state.velocity, 5, 0, UP);
      } else this.inst.setPartDamage(h, 0.5);
    }
  }

  // ---------------------------------------------------------------- crash
  /** Start the break-up. `state` must hold the pose at impact. */
  start(crash: CrashInfo, state: AircraftState, midAir = false) {
    if (this.crashed) return;
    this.crashed = true;
    this.midAir = midAir;
    this.crash = crash;
    this.t = 0;
    this.rng.seed(seedFrom(crash.time, crash.point[0], crash.point[1], crash.point[2], crash.velocity[0], crash.velocity[2]));
    const parts = this.inst.getParts();
    m4FromQuatPos(_P, state.orientation, state.position[0], state.position[1], state.position[2]);
    this.capture(parts, _P);
    const plan = midAir
      ? planMidAir(parts, this.rng, state.gForce[1] >= 0)
      : planCrash(parts, crash, state.position, state.orientation, this.mass, this.rng, { gear: state.gear, propRpm: state.propRpm });
    if (midAir) {
      plan.vAfter[0] = state.velocity[0]; plan.vAfter[1] = state.velocity[1]; plan.vAfter[2] = state.velocity[2];
      qRot(plan.wAfter, state.orientation, state.angularVelocity[0], state.angularVelocity[1], state.angularVelocity[2]);
    }
    this.plan = plan;
    this.crashClass = plan.crashClass;
    this.severity = plan.severity;

    // heads: root (main airframe) + every failed joint still on the aircraft
    const first = this.freeSlot();
    if (first < 0) return;
    this.headOf[0] = first; this.bodies[first].head = 0;
    for (let i = 1; i < this.n; i++) {
      if (!plan.breaks[i] || this.partBody[i] !== -1) continue;
      const s = this.freeSlot();
      if (s < 0) break;
      this.headOf[i] = s; this.bodies[s].head = i;
    }
    this.reassign();
    const c = state.position;
    const newSlots = _slots; newSlots.length = 0;
    for (let s = 0; s < this.bodies.length; s++) {
      const wb = this.bodies[s];
      if (wb.head < 0 || wb.body) continue;
      if (this.spawn(s, _P, state.orientation, plan.vAfter, plan.wAfter, c)) { if (!wb.ghost) newSlots.push(s); }
      else { this.headOf[wb.head] = -1; wb.head = -1; }
    }
    this.reassign();
    // separation impulses (internal: zero net momentum) + tumbling
    const nx = crash.normal[0], ny = crash.normal[1], nz = crash.normal[2];
    const mRef = Math.max(this.mass * 0.05, 1);
    let px = 0, py = 0, pz = 0, mt = 0;
    const dv = _dv; dv.fill(0);
    if (newSlots.length > 1) {
      for (const s of newSlots) {
        const b = this.bodies[s].body!;
        let ax = b.x[0] - crash.point[0], ay = b.x[1] - crash.point[1], az = b.x[2] - crash.point[2];
        const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
        let dx = nx * 0.5 + ax * 0.6 + this.rng.sgn() * 0.7, dy = ny * 0.5 + ay * 0.6 + this.rng.sgn() * 0.7, dz = nz * 0.5 + az * 0.6 + this.rng.sgn() * 0.7;
        const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
        const mag = plan.separation * (0.4 + 0.8 * this.rng.next()) * clamp(Math.pow(mRef / b.mass, 0.2), 0.6, 2.5);
        dv[s * 3] = dx * mag; dv[s * 3 + 1] = dy * mag; dv[s * 3 + 2] = dz * mag;
        px += b.mass * dv[s * 3]; py += b.mass * dv[s * 3 + 1]; pz += b.mass * dv[s * 3 + 2]; mt += b.mass;
      }
      px /= mt; py /= mt; pz /= mt;
      for (const s of newSlots) {
        const wb = this.bodies[s], b = wb.body!;
        b.v[0] += dv[s * 3] - px; b.v[1] += dv[s * 3 + 1] - py; b.v[2] += dv[s * 3 + 2] - pz;
        if (wb.head !== 0) {
          const tum = (plan.separation * 0.8 + 2) / Math.max(wb.size, 0.4);
          b.w[0] += this.rng.sgn() * tum; b.w[1] += this.rng.sgn() * tum; b.w[2] += this.rng.sgn() * tum;
        }
      }
    }
    if (midAir) {
      // asymmetric loss of lift: violent roll towards the missing wing
      const main = this.bodies[first].body;
      if (main) {
        qRot(_v3, state.orientation, 0, 0, this.rng.sgn() * 4);
        main.w[0] += _v3[0]; main.w[1] += _v3[1]; main.w[2] += _v3[2];
      }
    }

    // damage, curled blades, pilots
    for (let i = 0; i < this.n; i++) {
      const d = Math.max(plan.damage[i], this.damageApplied[i]);
      this.damageApplied[i] = d;
      this.inst.setPartDamage(i, d);
      if (plan.crashClass === 'catastrophic' && this.parts[i].tags.includes('pilot')) this.inst.setPartVisible(i, false);
    }
    // fires
    const fireOk = !crash.water && crash.fuel > 5 && (plan.severity > 20 || midAir);
    for (let s = 0; s < this.bodies.length; s++) {
      const wb = this.bodies[s];
      if (!wb.body) continue;
      wb.hot = wb.engine ? 1 : 0;
      if (fireOk && (wb.fuel || wb.engine)) {
        const dur = Math.min(600, (wb.engine ? 120 : 40) + crash.fuel * (wb.fuel ? 0.5 : 0.25) * (0.6 + 0.8 * this.rng.next()));
        wb.fire = wb.fireMax = midAir ? dur * 0.3 : dur;
      }
    }
    if (plan.shards > 0) this.listener.spawnShards?.(this, plan.shards, crash.point, plan.vAfter, Math.max(4, plan.separation * 1.4), plan.fireball > 0 ? 0.3 : 0, crash.normal);
    this.listener.onCrash?.(this);
    this.writeOverrides();
  }

  // ---------------------------------------------------------------- per frame
  /** After the solver advanced by dt: secondary fragmentation, fire timers, overrides. */
  update(dt: number) {
    if (this.crashed) this.t += dt;
    for (let s = 0; s < this.bodies.length; s++) {
      const wb = this.bodies[s], b = wb.body;
      if (!b) continue;
      if (wb.fire > 0) {
        wb.fire = Math.max(0, wb.fire - dt * (b.submerged > 0.3 ? 30 : 1));
        // soot builds up on burning pieces
        if (wb.fire > 0) this.sootBody(s, dt);
      }
      if (b.submerged > 0.2) wb.hot = Math.max(0, wb.hot - dt * 0.05);
      else if (wb.fire <= 0) wb.hot = Math.max(0, wb.hot - dt * 0.004);
      const imp = b.impact;
      if (imp > 9 && (this.t > 0.35 || !this.crashed)) {
        this.secondary(s, imp);
        this.listener.onImpact?.(this, wb, imp);
      }
    }
    this.writeOverrides();
  }

  private sootBody(s: number, dt: number) {
    for (let i = 0; i < this.n; i++) {
      if (this.partBody[i] !== s) continue;
      const d = this.damageApplied[i];
      if (d < 0.9) { this.damageApplied[i] = Math.min(0.9, d + dt * 0.01); this.inst.setPartDamage(i, this.damageApplied[i]); }
    }
  }

  /** Hard secondary impact: break weak joints inside the body and spray shards. */
  private secondary(s: number, speed: number) {
    const wb = this.bodies[s], b = wb.body!;
    let splits = 0;
    for (let i = 1; i < this.n && splits < 3; i++) {
      if (this.partBody[i] !== s || this.headOf[i] >= 0 || !this.parts[i].breakable) continue;
      const load = speed * 0.62 * (0.85 + 0.3 * this.rng.next());
      if (load > this.strength[i]) { if (this.split(s, i)) splits++; }
    }
    if (speed > 12 && this.listener.spawnShards) {
      const n = Math.min(80, Math.round(Math.pow(speed - 10, 1.4) * 0.6 * Math.pow(wb.mass / 400, 0.3)));
      if (n > 0) this.listener.spawnShards(this, n, b.contactPos, b.v, speed * 0.25, wb.fire > 0 ? 0.3 : 0, b.contactNormal);
    }
  }

  /** Split part h (and its subtree within slot s) into a new body, preserving the velocity field. */
  split(s: number, h: number): boolean {
    const ns = this.freeSlot();
    if (ns < 0) return false;
    const src = this.bodies[s], sb = src.body!;
    this.poseOf(s, _T);
    // velocity field of the source body
    const vx = sb.v[0], vy = sb.v[1], vz = sb.v[2], wx = sb.w[0], wy = sb.w[1], wz = sb.w[2];
    const cx = sb.x[0], cy = sb.x[1], cz = sb.x[2];
    this.headOf[h] = ns; this.bodies[ns].head = h;
    this.reassign();
    _v3[0] = vx; _v3[1] = vy; _v3[2] = vz; _r3[0] = wx; _r3[1] = wy; _r3[2] = wz; _p[0] = cx; _p[1] = cy; _p[2] = cz;
    _q[0] = sb.q[0]; _q[1] = sb.q[1]; _q[2] = sb.q[2]; _q[3] = sb.q[3];
    const pc = _pc; pc[0] = cx; pc[1] = cy; pc[2] = cz;
    if (!this.spawn(ns, _T, _q, _v3, _r3, pc)) { this.headOf[h] = -1; this.bodies[ns].head = -1; this.reassign(); return false; }
    // rebuild the source with its remaining parts at a continuous pose
    this.buildBody(s);
    m4Point(_p, _T, src.cl[0], src.cl[1], src.cl[2]);
    const rx = _p[0] - cx, ry = _p[1] - cy, rz = _p[2] - cz;
    sb.x[0] = _p[0]; sb.x[1] = _p[1]; sb.x[2] = _p[2];
    sb.v[0] = vx + wy * rz - wz * ry; sb.v[1] = vy + wz * rx - wx * rz; sb.v[2] = vz + wx * ry - wy * rx;
    sb.wake();
    const nb = this.bodies[ns];
    nb.fire = src.fire > 0 && (nb.fuel || nb.engine) ? src.fire : 0; nb.fireMax = src.fireMax; nb.hot = nb.engine ? src.hot : 0;
    const kick = 1.5 + this.rng.next() * 2;
    nb.body!.v[1] += kick; nb.body!.w[0] += this.rng.sgn() * 4; nb.body!.w[2] += this.rng.sgn() * 4;
    this.inst.setPartDamage(h, Math.max(this.damageApplied[h], 0.5));
    this.damageApplied[h] = Math.max(this.damageApplied[h], 0.5);
    return true;
  }

  private writeOverride(s: number) {
    const wb = this.bodies[s];
    if (!wb.body || wb.head < 0) return;
    const h = wb.head;
    this.poseOf(s, _T);
    m4Mul(_T2, _T, this.M.subarray(h * 16, h * 16 + 16));
    const A = this.inst.anim?.[h];
    let O = _T2;
    if (A) { m4InvRigid(_Ainv, A); m4Mul(_T, _T2, _Ainv); O = _T; }
    m4ToQuat(_q, O);
    _p[0] = O[12]; _p[1] = O[13]; _p[2] = O[14];
    this.inst.setPartOverride(h, _p, _q);
  }
  writeOverrides() { for (let s = 0; s < this.bodies.length; s++) this.writeOverride(s); }

  // ---------------------------------------------------------------- queries
  /** Heaviest active body (the main wreck). */
  get main(): WreckBody | null {
    let best: WreckBody | null = null;
    for (const wb of this.bodies) if (wb.body && !wb.ghost && (!best || wb.mass > best.mass)) best = wb;
    return best;
  }
  get settled(): boolean {
    for (const wb of this.bodies) if (wb.body && !wb.ghost && !wb.body.asleep) return false;
    return true;
  }
  /** World position of part i's COM (for tests / effects). */
  partWorld(i: number, out: Float64Array) {
    const s = this.partBody[i];
    if (s < 0 || !this.bodies[s].body) return null;
    this.poseOf(s, _T);
    const Mi = this.M.subarray(i * 16, i * 16 + 16);
    m4Mul(_T2, _T, Mi);
    const c = this.parts[i].com;
    return m4Point(out, _T2, c[0], c[1], c[2]);
  }

  /** Remove everything: free bodies, restore the instance. */
  dispose() {
    for (const wb of this.bodies) {
      if (wb.body) this.solver.free(wb.body);
      wb.body = null; wb.head = -1; wb.ghost = false; wb.fire = 0; wb.hot = 0; wb.fxA = wb.fxB = 0; wb.fxHasPos = false;
    }
    this.headOf.fill(-1); this.partBody.fill(-1); this.damageApplied.fill(0);
    this.crashed = false; this.midAir = false; this.crash = null; this.plan = null; this.t = 0;
    this.inst.clearOverrides();
    this.inst.repair();
  }
}

const UP = new Float64Array([0, 1, 0]);
const _used: number[] = [];
const _slots: number[] = [];
const _dv = new Float64Array(3 * 128);
const _pc = new Float64Array(3);
void IDENT;
