// Debris rigid-body solver: fixed 120 Hz substeps, oriented-box contact points against a height field,
// Coulomb friction, per-axis "plate" aerodynamics (flutter / leaf fall), buoyancy + flooding in water,
// sleeping. Body-body collisions are not handled (debris pieces pass through each other).
import { clamp, qIntegrate, qRot, qRotInv } from './math';

export const SUB_DT = 1 / 120;
export const GRAVITY = 9.81;
const RHO_AIR = 1.2;
const RHO_WATER = 1000;
export const MAX_POINTS = 40;

/** Ground queries used by the solver (world metres). */
export interface Ground {
  /** Terrain height (m) at x/z, or null when nothing is known there (bodies then just fall/float). */
  height(x: number, z: number): number | null;
  /** Terrain unit normal at x/z into `out`; false = unknown (solver uses finite differences). */
  normal(x: number, z: number, out: Float64Array): boolean;
  /** Water surface level at x/z, or null for dry land. */
  water(x: number, z: number): number | null;
}

export interface SolverEnv {
  /** World wind (m/s). */
  wind: ArrayLike<number>;
}

export class Body {
  readonly id: number;
  active = false;
  asleep = false;
  /** Sunk below the water surface and out of sight. */
  sunk = false;
  sleepTimer = 0;
  mass = 1;
  invMass = 1;
  /** Body-frame principal inertia (diagonal) and its inverse. */
  readonly I = new Float64Array(3);
  readonly invI = new Float64Array(3);
  /** Centre of mass (world), velocity, angular velocity (world), orientation body→world. */
  readonly x = new Float64Array(3);
  readonly v = new Float64Array(3);
  readonly w = new Float64Array(3);
  readonly q = new Float64Array([0, 0, 0, 1]);
  /** Bounding-box half extents (body frame) and full dimensions. */
  readonly half = new Float64Array(3);
  /** Contact points (body frame, relative to the COM). */
  readonly pts = new Float64Array(MAX_POINTS * 3);
  nPts = 0;
  /** Projected areas normal to body x / y / z (m²). */
  readonly area = new Float64Array(3);
  cd = 1.1;
  restitution = 0.18;
  friction = 0.55;
  /** Displaced volume when intact (m³) and flooding state 0..1 / rate (1/s). */
  volume = 0;
  flood = 0;
  floodRate = 0.03;
  /** Submerged fraction 0..1 (last step). */
  submerged = 0;
  /** Water level under the body last step (NaN = dry). */
  waterLevel = NaN;
  // ---- contact report (reset by the owner after reading; max over substeps)
  /** Max approach speed of an impact this frame (m/s). */
  impact = 0;
  /** Max sliding speed at a ground contact this frame (m/s). */
  slide = 0;
  /** True when touching the ground this substep. */
  touching = false;
  /** Seconds since last ground contact. */
  airTime = 0;
  /** World position and normal of the last ground contact. */
  readonly contactPos = new Float64Array(3);
  readonly contactNormal = new Float64Array([0, 1, 0]);
  /** Total distance slid on the ground (m). */
  slid = 0;
  /** Owner data. */
  tag = -1;

  constructor(id: number) { this.id = id; }

  /** Set mass properties from mass and box half extents (body frame). Inertia of a box shell / solid mix. */
  setMassBox(mass: number, hx: number, hy: number, hz: number) {
    this.mass = Math.max(0.05, mass);
    this.invMass = 1 / this.mass;
    hx = Math.max(hx, 0.02); hy = Math.max(hy, 0.02); hz = Math.max(hz, 0.02);
    this.half[0] = hx; this.half[1] = hy; this.half[2] = hz;
    const dx = 2 * hx, dy = 2 * hy, dz = 2 * hz;
    // thin-walled structures have more inertia than a solid box of the same mass: × 1.3
    const k = (this.mass / 12) * 1.3;
    this.I[0] = k * (dy * dy + dz * dz);
    this.I[1] = k * (dx * dx + dz * dz);
    this.I[2] = k * (dx * dx + dy * dy);
    for (let i = 0; i < 3; i++) this.invI[i] = 1 / Math.max(this.I[i], 1e-4);
    this.area[0] = dy * dz; this.area[1] = dx * dz; this.area[2] = dx * dy;
    // airframe structure: ~35 % of the box volume is buoyant air (it floods over time)
    this.volume = Math.min(dx * dy * dz * 0.35, (this.mass / RHO_WATER) * 2.2);
  }

  /** Box corners as contact points. */
  setBoxPoints(cx = 0, cy = 0, cz = 0) {
    this.nPts = 0;
    for (let i = 0; i < 8; i++) {
      this.addPoint(cx + (i & 1 ? this.half[0] : -this.half[0]), cy + (i & 2 ? this.half[1] : -this.half[1]), cz + (i & 4 ? this.half[2] : -this.half[2]));
    }
  }
  addPoint(x: number, y: number, z: number) {
    if (this.nPts >= MAX_POINTS) return;
    const o = this.nPts * 3;
    this.pts[o] = x; this.pts[o + 1] = y; this.pts[o + 2] = z;
    this.nPts++;
  }

  reset() {
    this.active = false; this.asleep = false; this.sunk = false; this.sleepTimer = 0;
    this.v.fill(0); this.w.fill(0); this.flood = 0; this.submerged = 0; this.waterLevel = NaN;
    this.impact = 0; this.slide = 0; this.touching = false; this.airTime = 0; this.slid = 0; this.nPts = 0; this.tag = -1;
  }

  wake() { this.asleep = false; this.sleepTimer = 0; }

  /** Velocity of a world point attached to the body. */
  pointVelocity(px: number, py: number, pz: number, out: Float64Array) {
    const rx = px - this.x[0], ry = py - this.x[1], rz = pz - this.x[2];
    out[0] = this.v[0] + this.w[1] * rz - this.w[2] * ry;
    out[1] = this.v[1] + this.w[2] * rx - this.w[0] * rz;
    out[2] = this.v[2] + this.w[0] * ry - this.w[1] * rx;
    return out;
  }

  get momentumX() { return this.mass * this.v[0]; }
}

// scratch
const _a = new Float64Array(3), _b = new Float64Array(3), _c = new Float64Array(3), _n = new Float64Array(3);
const _pen = new Float64Array(MAX_POINTS * 4);

/** Pool of bodies + fixed-step integrator. */
export class DebrisSolver {
  readonly bodies: Body[];
  /** Simulated time (s). */
  time = 0;
  private acc = 0;
  /** Count of substeps run in the last advance() call. */
  lastSubsteps = 0;

  constructor(capacity = 96, public ground: Ground) {
    this.bodies = [];
    for (let i = 0; i < capacity; i++) this.bodies.push(new Body(i));
  }

  alloc(): Body | null {
    for (const b of this.bodies) if (!b.active) { b.reset(); b.active = true; return b; }
    return null;
  }
  free(b: Body) { b.reset(); }
  clear() { for (const b of this.bodies) b.reset(); this.acc = 0; this.time = 0; }

  get activeCount() { let n = 0; for (const b of this.bodies) if (b.active) n++; return n; }
  get awakeCount() { let n = 0; for (const b of this.bodies) if (b.active && !b.asleep) n++; return n; }

  /**
   * Advance by dt (already time-scaled) in fixed substeps. `onSubstep` runs after each substep
   * (the owner uses it for contact-driven events). Returns the number of substeps.
   */
  advance(dt: number, env: SolverEnv, onSubstep?: (h: number) => void, maxSub = 12): number {
    this.acc = Math.min(this.acc + dt, SUB_DT * maxSub);
    let n = 0;
    while (this.acc >= SUB_DT) {
      this.acc -= SUB_DT;
      for (const b of this.bodies) if (b.active && !b.asleep) this.stepBody(b, SUB_DT, env);
      this.time += SUB_DT;
      onSubstep?.(SUB_DT);
      n++;
    }
    this.lastSubsteps = n;
    return n;
  }

  /** Inverse world inertia applied to a world vector. */
  private invIw(b: Body, x: number, y: number, z: number, out: Float64Array) {
    qRotInv(out, b.q, x, y, z);
    const bx = out[0] * b.invI[0], by = out[1] * b.invI[1], bz = out[2] * b.invI[2];
    return qRot(out, b.q, bx, by, bz);
  }

  private applyImpulse(b: Body, px: number, py: number, pz: number, rx: number, ry: number, rz: number) {
    b.v[0] += px * b.invMass; b.v[1] += py * b.invMass; b.v[2] += pz * b.invMass;
    // r × P
    const tx = ry * pz - rz * py, ty = rz * px - rx * pz, tz = rx * py - ry * px;
    this.invIw(b, tx, ty, tz, _c);
    b.w[0] += _c[0]; b.w[1] += _c[1]; b.w[2] += _c[2];
  }

  /** Effective inverse mass along unit direction d at offset r. */
  private kEff(b: Body, rx: number, ry: number, rz: number, dx: number, dy: number, dz: number) {
    const cx = ry * dz - rz * dy, cy = rz * dx - rx * dz, cz = rx * dy - ry * dx;
    this.invIw(b, cx, cy, cz, _c);
    // (Iinv (r×d)) × r · d
    const ux = _c[1] * rz - _c[2] * ry, uy = _c[2] * rx - _c[0] * rz, uz = _c[0] * ry - _c[1] * rx;
    return b.invMass + ux * dx + uy * dy + uz * dz;
  }

  stepBody(b: Body, h: number, env: SolverEnv) {
    const G = this.ground;
    // ---------------------------------------------------------------- environment
    const wl = G.water(b.x[0], b.x[2]);
    let sub = 0;
    if (wl !== null) {
      // vertical half extent of the oriented box
      qRotInv(_a, b.q, 0, 1, 0);
      const rv = Math.abs(_a[0]) * b.half[0] + Math.abs(_a[1]) * b.half[1] + Math.abs(_a[2]) * b.half[2];
      sub = clamp((wl - (b.x[1] - rv)) / (2 * rv), 0, 1);
      b.waterLevel = wl;
    } else b.waterLevel = NaN;
    b.submerged = sub;
    const rho = RHO_AIR * (1 - sub) + RHO_WATER * sub;

    // ---------------------------------------------------------------- aerodynamics / hydrodynamics (implicit drag per body axis)
    const vrx = b.v[0] - env.wind[0] * (1 - sub), vry = b.v[1] - env.wind[1] * (1 - sub), vrz = b.v[2] - env.wind[2] * (1 - sub);
    const speed = Math.hypot(vrx, vry, vrz);
    let fx = 0, fy = -GRAVITY * b.mass, fz = 0, tx = 0, ty = 0, tz = 0;
    if (speed > 1e-3) {
      qRotInv(_a, b.q, vrx, vry, vrz); // body-frame relative velocity
      const cd = b.cd * (sub > 0 ? 1.4 : 1);
      // Δv per axis from implicit quadratic drag
      for (let k = 0; k < 3; k++) {
        const kk = 0.5 * rho * cd * b.area[k] * speed * b.invMass;
        _b[k] = (_a[k] / (1 + kk * h) - _a[k]) * (b.mass / h); // body-frame force
      }
      qRot(_c, b.q, _b[0], _b[1], _b[2]);
      fx += _c[0]; fy += _c[1]; fz += _c[2];
      // centre of pressure ahead of the centroid (towards the leading edge) → plates turn broadside, flutter and tumble
      const inv = 1 / speed;
      qRot(_n, b.q, 0.22 * b.half[0] * _a[0] * inv, 0.22 * b.half[1] * _a[1] * inv, 0.22 * b.half[2] * _a[2] * inv);
      tx += _n[1] * _c[2] - _n[2] * _c[1];
      ty += _n[2] * _c[0] - _n[0] * _c[2];
      tz += _n[0] * _c[1] - _n[1] * _c[0];
    }
    // buoyancy (flooding reduces it until the piece sinks)
    if (sub > 0) {
      fy += RHO_WATER * GRAVITY * b.volume * sub * (1 - b.flood);
      b.flood = Math.min(1, b.flood + b.floodRate * h * (0.3 + sub));
    }

    // ---------------------------------------------------------------- integrate
    b.v[0] += fx * b.invMass * h; b.v[1] += fy * b.invMass * h; b.v[2] += fz * b.invMass * h;
    // angular: body frame. The gyroscopic term is omitted: explicit integration of ω×Iω is unstable for the
    // very anisotropic inertia of blades / gear legs and it adds nothing visible to tumbling debris.
    qRotInv(_a, b.q, b.w[0], b.w[1], b.w[2]);
    qRotInv(_b, b.q, tx, ty, tz);
    _a[0] += _b[0] * b.invI[0] * h;
    _a[1] += _b[1] * b.invI[1] * h;
    _a[2] += _b[2] * b.invI[2] * h;
    const dims0 = 2 * b.half[0], dims1 = 2 * b.half[1], dims2 = 2 * b.half[2];
    for (let k = 0; k < 3; k++) {
      const dk = k === 0 ? dims0 : k === 1 ? dims1 : dims2;
      const dp = k === 0 ? (dims1 + dims2) * 0.5 : k === 1 ? (dims0 + dims2) * 0.5 : (dims0 + dims1) * 0.5;
      const c = 0.02 * rho * dk * dp * dp * dp * dp * Math.abs(_a[k]) * b.invI[k] + 0.05 + 2.5 * sub;
      _a[k] /= 1 + c * h;
    }
    qRot(b.w, b.q, _a[0], _a[1], _a[2]);
    const wl2 = b.w[0] * b.w[0] + b.w[1] * b.w[1] + b.w[2] * b.w[2];
    if (wl2 > 45 * 45) { const s = 45 / Math.sqrt(wl2); b.w[0] *= s; b.w[1] *= s; b.w[2] *= s; }
    b.x[0] += b.v[0] * h; b.x[1] += b.v[1] * h; b.x[2] += b.v[2] * h;
    qIntegrate(b.q, b.w[0], b.w[1], b.w[2], h);

    // ---------------------------------------------------------------- ground contacts
    b.touching = false;
    let nPen = 0, maxPen = 0;
    if (wl === null) {
      for (let i = 0; i < b.nPts; i++) {
        qRot(_a, b.q, b.pts[i * 3], b.pts[i * 3 + 1], b.pts[i * 3 + 2]);
        const px = b.x[0] + _a[0], py = b.x[1] + _a[1], pz = b.x[2] + _a[2];
        const gh = G.height(px, pz);
        if (gh === null || py >= gh) continue;
        const o = nPen * 4;
        _pen[o] = _a[0]; _pen[o + 1] = _a[1]; _pen[o + 2] = _a[2]; _pen[o + 3] = gh - py;
        nPen++;
      }
    }
    if (nPen > 0) {
      // one normal per body per substep, at the deepest point
      let deepest = 0;
      for (let i = 1; i < nPen; i++) if (_pen[i * 4 + 3] > _pen[deepest * 4 + 3]) deepest = i;
      const dpx = b.x[0] + _pen[deepest * 4], dpz = b.x[2] + _pen[deepest * 4 + 2];
      if (!G.normal(dpx, dpz, _n)) {
        const e = 1.0;
        const h0 = G.height(dpx, dpz) ?? 0;
        const hx = (G.height(dpx + e, dpz) ?? h0) - h0, hz = (G.height(dpx, dpz + e) ?? h0) - h0;
        const l = Math.hypot(hx, e, hz);
        _n[0] = -hx / l; _n[1] = e / l; _n[2] = -hz / l;
      }
      const nx = _n[0], ny = Math.max(_n[1], 0.05), nz = _n[2];
      for (let it = 0; it < 3; it++) {
        for (let i = 0; i < nPen; i++) {
          const o = i * 4, rx = _pen[o], ry = _pen[o + 1], rz = _pen[o + 2];
          // relative velocity of the contact point
          let rvx = b.v[0] + b.w[1] * rz - b.w[2] * ry;
          let rvy = b.v[1] + b.w[2] * rx - b.w[0] * rz;
          let rvz = b.v[2] + b.w[0] * ry - b.w[1] * rx;
          const vn = rvx * nx + rvy * ny + rvz * nz;
          if (vn >= 0) continue;
          if (it === 0 && -vn > b.impact) b.impact = -vn;
          const e = it === 0 && -vn > 2.5 ? b.restitution : 0;
          const jn = (-(1 + e) * vn) / this.kEff(b, rx, ry, rz, nx, ny, nz);
          this.applyImpulse(b, jn * nx, jn * ny, jn * nz, rx, ry, rz);
          // Coulomb friction
          rvx = b.v[0] + b.w[1] * rz - b.w[2] * ry;
          rvy = b.v[1] + b.w[2] * rx - b.w[0] * rz;
          rvz = b.v[2] + b.w[0] * ry - b.w[1] * rx;
          const vn2 = rvx * nx + rvy * ny + rvz * nz;
          const ttx = rvx - vn2 * nx, tty = rvy - vn2 * ny, ttz = rvz - vn2 * nz;
          const vt = Math.hypot(ttx, tty, ttz);
          if (vt > 1e-5) {
            if (it === 0 && vt > b.slide) b.slide = vt;
            const ux = ttx / vt, uy = tty / vt, uz = ttz / vt;
            const jt = Math.min(b.friction * jn, vt / this.kEff(b, rx, ry, rz, ux, uy, uz));
            this.applyImpulse(b, -jt * ux, -jt * uy, -jt * uz, rx, ry, rz);
          }
        }
      }
      for (let i = 0; i < nPen; i++) maxPen = Math.max(maxPen, _pen[i * 4 + 3] * ny);
      // positional correction along the normal (fast but bounded so deep spawns resolve over a few steps)
      const corr = Math.min(maxPen * 0.8, 0.6);
      b.x[0] += nx * corr; b.x[1] += ny * corr; b.x[2] += nz * corr;
      b.touching = true;
      b.airTime = 0;
      b.contactPos[0] = b.x[0] + _pen[deepest * 4]; b.contactPos[1] = b.x[1] + _pen[deepest * 4 + 1]; b.contactPos[2] = b.x[2] + _pen[deepest * 4 + 2];
      b.contactNormal[0] = nx; b.contactNormal[1] = ny; b.contactNormal[2] = nz;
      // rolling resistance / scraping losses
      const ld = 1 / (1 + 1.2 * h);
      b.w[0] *= ld; b.w[1] *= ld; b.w[2] *= ld;
      const tv = Math.hypot(b.v[0], b.v[1], b.v[2]);
      b.slid += tv * h;
    } else b.airTime += h;

    // ---------------------------------------------------------------- water: sinking out of sight
    if (wl !== null && b.x[1] < wl - 10 - b.half[1]) {
      b.sunk = true; b.asleep = true; b.v.fill(0); b.w.fill(0);
      return;
    }

    // ---------------------------------------------------------------- sleeping
    const lin = Math.hypot(b.v[0], b.v[1], b.v[2]);
    let still = false;
    if ((b.touching || b.airTime < 0.15) && lin < 0.3) {
      // fastest contact point (thin bodies may rock quickly about their long axis without moving)
      let pm = lin;
      for (let i = 0; i < b.nPts; i++) {
        qRot(_a, b.q, b.pts[i * 3], b.pts[i * 3 + 1], b.pts[i * 3 + 2]);
        const vx = b.v[0] + b.w[1] * _a[2] - b.w[2] * _a[1], vy = b.v[1] + b.w[2] * _a[0] - b.w[0] * _a[2], vz = b.v[2] + b.w[0] * _a[1] - b.w[1] * _a[0];
        pm = Math.max(pm, Math.hypot(vx, vy, vz));
      }
      still = pm < 0.35;
      // settle resting contact jitter
      const ad = 1 / (1 + 4 * h);
      b.w[0] *= ad; b.w[1] *= ad; b.w[2] *= ad;
    }
    if (still) {
      b.sleepTimer += h;
      if (b.sleepTimer > 0.6) { b.asleep = true; b.v.fill(0); b.w.fill(0); }
    } else b.sleepTimer = 0;
  }
}
