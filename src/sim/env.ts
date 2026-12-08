// Air-mass and surface sampling interfaces used by the flight model.
// The flight model never talks to the engine directly: it gets an AirSampler (wind,
// turbulence, ISA) and a SurfaceQuery (terrain/water height + normal) so tests can
// inject still air and flat ground.
import { makeRng, v3, type Vec3 } from '../core/math';
import { isa, type Atmosphere } from './atmosphere';

export interface AirSample extends Atmosphere {
  /** World wind velocity at the aircraft (mean + boundary layer + orographic + turbulence), m/s. */
  wind: Vec3;
  /** Rotational turbulence (world-frame angular velocity of the air, rad/s). */
  windRot: Vec3;
}
export function createAirSample(): AirSample {
  return { temperature: 288.15, pressure: 101325, density: 1.225, speedOfSound: 340.3, wind: v3(), windRot: v3() };
}

export interface AirSampler {
  /**
   * Fill `out` with the air at world position `pos`. Called once per physics substep with the
   * substep length `dt` (advance turbulence filters by dt), current true airspeed and wing span.
   */
  sample(pos: Vec3, dt: number, tas: number, span: number, out: AirSample): AirSample;
}

/** ISA, optional constant wind, no turbulence. */
export class StillAir implements AirSampler {
  readonly wind = v3();
  constructor(public dT = 0, wind?: ArrayLike<number>) { if (wind) { this.wind[0] = wind[0]; this.wind[1] = wind[1]; this.wind[2] = wind[2]; } }
  sample(pos: Vec3, _dt: number, _tas: number, _span: number, out: AirSample): AirSample {
    isa(pos[1], out, this.dT);
    out.wind[0] = this.wind[0]; out.wind[1] = this.wind[1]; out.wind[2] = this.wind[2];
    out.windRot[0] = out.windRot[1] = out.windRot[2] = 0;
    return out;
  }
}

// ---------------------------------------------------------------- surfaces
export interface SurfaceSample {
  /** Surface height (m AMSL). For water: the still lake surface. */
  height: number;
  /** Unit world normal (only filled when requested). */
  normal: Vec3;
  water: boolean;
}
export function createSurfaceSample(): SurfaceSample { return { height: 0, normal: v3(0, 1, 0), water: false }; }

export interface SurfaceQuery {
  /** Returns false when nothing is known there (terrain not loaded). */
  sample(x: number, z: number, out: SurfaceSample, wantNormal: boolean): boolean;
}

/** Anything terrain-like (engine TerrainQuery or a test stub). */
export interface HeightSource {
  heightAt(x: number, z: number): number | null;
  normalAt?(x: number, z: number, out: Vec3): Vec3 | null;
  isWater?(x: number, z: number): boolean;
}
export type GroundSource = SurfaceQuery | HeightSource | ((x: number, z: number) => number | null);

const FD = 2.0;
/** Adapts a height function / TerrainQuery (with optional normalAt / isWater) to SurfaceQuery. */
export class HeightSurface implements SurfaceQuery {
  constructor(public src: HeightSource) {}
  sample(x: number, z: number, out: SurfaceSample, wantNormal: boolean): boolean {
    const h = this.src.heightAt(x, z);
    if (h == null || !Number.isFinite(h)) return false;
    out.height = h;
    out.water = this.src.isWater ? !!this.src.isWater(x, z) : false;
    if (wantNormal) {
      const n = out.normal;
      if (out.water) { n[0] = 0; n[1] = 1; n[2] = 0; return true; }
      if (this.src.normalAt && this.src.normalAt(x, z, n)) return true;
      const hx = this.src.heightAt(x + FD, z), hz = this.src.heightAt(x, z + FD);
      const dx = hx == null ? 0 : (hx - h) / FD, dz = hz == null ? 0 : (hz - h) / FD;
      const l = Math.hypot(dx, 1, dz);
      n[0] = -dx / l; n[1] = 1 / l; n[2] = -dz / l;
    }
    return true;
  }
}

export function toSurfaceQuery(src: GroundSource | null | undefined): SurfaceQuery | null {
  if (!src) return null;
  if (typeof src === 'function') return new HeightSurface({ heightAt: src });
  if (typeof (src as SurfaceQuery).sample === 'function') return src as SurfaceQuery;
  return new HeightSurface(src as HeightSource);
}

/** Flat plane y = h0 + slopeX*x + slopeZ*z; optional water flag (tests). */
export class PlaneSurface implements SurfaceQuery {
  constructor(public h0 = 0, public water = false, public slopeX = 0, public slopeZ = 0) {}
  sample(x: number, z: number, out: SurfaceSample, wantNormal: boolean): boolean {
    out.height = this.h0 + this.slopeX * x + this.slopeZ * z;
    out.water = this.water;
    if (wantNormal) {
      const l = Math.hypot(this.slopeX, 1, this.slopeZ);
      out.normal[0] = -this.slopeX / l; out.normal[1] = 1 / l; out.normal[2] = -this.slopeZ / l;
    }
    return true;
  }
}

// ---------------------------------------------------------------- full air model
export interface WeatherLike {
  wind: ArrayLike<number>;
  turbulence: number;
  gustiness: number;
}

const gauss = (rng: () => number) => {
  const u = Math.max(1e-12, rng()), v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

/**
 * Wind with a logarithmic boundary layer over terrain, Dryden-style (first-order Gauss–Markov,
 * MIL-F-8785C scale lengths/intensities) translational + rotational turbulence, and
 * orographic effects: up/downdrafts from the terrain slope along the wind and extra
 * mechanical/lee (rotor) turbulence near ridges. Terrain is sampled at most every 0.15 s
 * (6 heightAt calls) so the cost stays far below the terrain query budget.
 */
export class AirModel implements AirSampler {
  weather: WeatherLike = { wind: [0, 0, 0], turbulence: 0, gustiness: 0 };
  terrain: SurfaceQuery | null = null;
  dT = 0;
  /** Surface roughness length (m) for the boundary layer profile. */
  z0 = 0.15;
  private rng = makeRng(12345);
  private turb = v3();
  private rot = v3();
  private oroW = 0;
  private oroTarget = 0;
  private mechSigma = 0;
  private groundH = 0;
  private haveGround = false;
  private refreshT = 1e9;
  private lastX = 1e30; private lastZ = 1e30;
  private s = createSurfaceSample();

  setWeather(w: WeatherLike, terrain: SurfaceQuery | null) { this.weather = w; this.terrain = terrain; }

  /** Forget everything tied to the previous place (turbulence, orographic wind, cached ground). */
  reset() {
    this.turb.fill(0); this.rot.fill(0);
    this.oroW = 0; this.oroTarget = 0; this.mechSigma = 0;
    this.groundH = 0; this.haveGround = false; this.refreshT = 1e9; this.lastX = 1e30; this.lastZ = 1e30;
  }

  /** exact discretisation of a first-order Gauss–Markov (Dryden-like) process with scale length L */
  private gaussMarkov(x: number, L: number, sig: number, V: number, dt: number) {
    const a = Math.exp((-V * dt) / L);
    return x * a + sig * Math.sqrt(Math.max(0, 1 - a * a)) * gauss(this.rng);
  }

  private refreshTerrain(pos: Vec3) {
    this.refreshT = 0; this.lastX = pos[0]; this.lastZ = pos[2];
    const t = this.terrain;
    this.oroTarget = 0; this.mechSigma = 0;
    if (!t) { this.haveGround = false; return; }
    const s = this.s;
    this.haveGround = t.sample(pos[0], pos[2], s, false);
    if (!this.haveGround) return;
    this.groundH = s.height;
    const wx = this.weather.wind[0], wz = this.weather.wind[2];
    const U = Math.hypot(wx, wz);
    if (U < 0.5) return;
    const dx = wx / U, dz = wz / U;
    // samples along the wind line, upwind negative
    const H = (d: number) => (t.sample(pos[0] + dx * d, pos[2] + dz * d, s, false) ? s.height : this.groundH);
    const hUp2 = H(-1200), hUp = H(-400), hDn = H(400), hDn2 = H(1200);
    const h0 = this.groundH;
    const slope = (hDn - hUp) / 800; // local slope along the wind (rising downwind -> air forced up)
    const agl = Math.max(0, pos[1] - h0);
    // ridge just upwind of us and we are in its lee (terrain falls away downwind of the crest)
    const crest = Math.max(hUp2, hUp) - h0;
    const lee = Math.max(0, Math.min(1, crest / 400)) * Math.max(0, Math.min(1, -slope * 3 + 0.3));
    const decay = Math.exp(-agl / 900);
    const windward = slope > 0 ? slope : slope * 0.6;
    this.oroTarget = Math.max(-0.5 * U, Math.min(0.6 * U, U * windward * 1.3 * decay)) - U * 0.15 * lee * Math.exp(-agl / 600);
    const relief = Math.abs(hDn2 - hUp2) + Math.abs(hDn - hUp);
    this.mechSigma = U * (0.06 * Math.min(1, relief / 600) * Math.exp(-agl / 500) + 0.22 * lee * Math.exp(-agl / 700));
  }

  sample(pos: Vec3, dt: number, tas: number, span: number, out: AirSample): AirSample {
    isa(pos[1], out, this.dT);
    this.refreshT += dt;
    if (this.refreshT > 0.15 || Math.abs(pos[0] - this.lastX) + Math.abs(pos[2] - this.lastZ) > 150) this.refreshTerrain(pos);
    const w = this.weather;
    const agl = this.haveGround ? Math.max(0.5, pos[1] - this.groundH) : 3000;
    // boundary layer (log law up to 500 m)
    const hRef = 500;
    const bl = agl >= hRef ? 1 : Math.max(0, Math.log(Math.max(agl, this.z0 * 1.5) / this.z0) / Math.log(hRef / this.z0));
    const U = Math.hypot(w.wind[0], w.wind[2]);
    // smooth orographic vertical wind
    this.oroW += (this.oroTarget - this.oroW) * Math.min(1, dt / 1.5);

    // ---- Dryden-like intensities and scale lengths (MIL-F-8785C), metres
    const hft = agl / 0.3048;
    const lowAlt = Math.min(1, hft / 1000);
    const Lw = hft < 1000 ? Math.max(3, agl) : 533;
    const Lu = hft < 1000 ? Math.max(5, agl / Math.pow(0.177 + 0.000823 * Math.max(hft, 10), 1.2)) : 533;
    const sigBase = w.turbulence * (1.0 + 3.5 * w.turbulence) + w.gustiness * 0.18 * U * bl + this.mechSigma;
    const sigW = sigBase * (0.6 + 0.4 * lowAlt);
    const sigU = hft < 1000 ? sigW / Math.pow(0.177 + 0.000823 * Math.max(hft, 10), 0.4) * 0.8 : sigW;
    const V = Math.max(10, tas);
    const t = this.turb;
    const gm = (x: number, L: number, sig: number) => this.gaussMarkov(x, L, sig, V, dt);
    if (sigBase > 1e-4) {
      t[0] = gm(t[0], Lu, sigU); t[2] = gm(t[2], Lu, sigU); t[1] = gm(t[1], Lw, sigW);
      const b = Math.max(2, span);
      const sigP = sigW * Math.sqrt(0.8 / Lw) * Math.pow(Math.PI / (4 * b), 1 / 6);
      const Lr = (4 * b) / Math.PI;
      const r = this.rot;
      r[0] = gm(r[0], Lr, sigP * 0.7); r[1] = gm(r[1], Lr, sigP * 0.5); r[2] = gm(r[2], Lr, sigP);
    } else { t[0] *= 0.99; t[1] *= 0.99; t[2] *= 0.99; this.rot[0] = this.rot[1] = this.rot[2] = 0; }

    out.wind[0] = w.wind[0] * bl + t[0];
    out.wind[1] = w.wind[1] + this.oroW + t[1] * (agl < 30 ? agl / 30 : 1);
    out.wind[2] = w.wind[2] * bl + t[2];
    out.windRot[0] = this.rot[0]; out.windRot[1] = this.rot[1]; out.windRot[2] = this.rot[2];
    return out;
  }
}
