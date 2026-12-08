// Crash effects: fuel fireball + mushroom, flash and ground glow, burning fuel pools, a persistent
// wind-bent smoke column, trailing fire/smoke on flying debris, sparks while scraping, dust / snow
// plumes, water splash column + ring foam + steam + bubbles, scorch decals and the slide gouge.
// Particles go into the shared aircraft ParticleSystem; decals/glow are drawn here (transparent pass).
import { Program, type GL } from '../core/gl';
import type { Environment, FrameState } from '../engine/types';
import type { EmitOptions, ParticleStyle } from '../aircraft/render/particles';
import type { Wreck, WreckBody } from './breakup';
import { clamp, Rng, saturate, smooth } from './math';
import type { Ground } from './rigid';
import { DECAL_FS, DECAL_VS } from './shaders';
import { createLocalLight, registerLocalLight } from '../render/lighting/localLights';

/** Explosion / fire point light: short flash (< 1 s) and a moderate fire glow, limited reach (cd, m). */
export const FLASH_CD = 2.5e6;
export const FIRE_CD = 1.2e5;
export const LIGHT_RANGE = 100;
export function explosionLight(flash: number, burn: number, flicker: number): number {
  return FLASH_CD * Math.min(Math.max(flash, 0), 1.5) + FIRE_CD * Math.min(Math.max(burn, 0), 1.5) * (0.85 + 0.15 * flicker);
}

/** Minimal particle sink (ParticleSystem satisfies it). */
export interface ParticleSink {
  emit(style: ParticleStyle, worldPos: ArrayLike<number>, worldVel: ArrayLike<number>, o?: EmitOptions): number;
}

const S = (s: ParticleStyle) => s;
/** Destruction particle styles (linear colours; additive ones are HDR radiance). */
export const FX_STYLES = {
  fireball: S({ name: 'dx-fireball', blend: 'additive', life: [0.6, 1.5], size: [1.6, 3.2], sizeOverLife: [[0, 0.5], [0.25, 1.4], [1, 2.6]],
    colorOverLife: [[0, 1, 0.95, 0.72, 0.9], [0.08, 1, 0.6, 0.16, 1], [0.35, 0.8, 0.2, 0.03, 0.7], [0.7, 0.28, 0.05, 0.01, 0.35], [1, 0.08, 0.02, 0.005, 0]], emissive: 24, drag: 1.6, gravity: 7, wind: 0.3, spin: 1.2 }),
  mushroom: S({ name: 'dx-mushroom', blend: 'alpha', life: [7, 14], size: [2.5, 4.5], sizeOverLife: [[0, 0.5], [0.2, 1.6], [1, 4.5]],
    colorOverLife: [[0, 0.03, 0.022, 0.015, 0], [0.05, 0.035, 0.026, 0.02, 0.92], [0.5, 0.05, 0.045, 0.04, 0.6], [1, 0.09, 0.09, 0.09, 0]], emissive: 0, drag: 0.7, gravity: 4.5, wind: 0.8, spin: 0.35 }),
  smokeColumn: S({ name: 'dx-column', blend: 'alpha', life: [45, 80], size: [4, 7], sizeOverLife: [[0, 0.5], [0.1, 1.2], [0.5, 3.5], [1, 7]],
    colorOverLife: [[0, 0.025, 0.022, 0.02, 0], [0.03, 0.03, 0.027, 0.025, 0.85], [0.35, 0.06, 0.058, 0.055, 0.55], [1, 0.14, 0.14, 0.15, 0]], emissive: 0, drag: 0.12, gravity: 0.65, wind: 1, spin: 0.12 }),
  poolFire: S({ name: 'dx-poolfire', blend: 'additive', life: [0.6, 1.4], size: [0.7, 1.4], sizeOverLife: [[0, 0.5], [0.35, 1.2], [1, 0.4]],
    colorOverLife: [[0, 1, 0.8, 0.4, 1], [0.3, 1, 0.42, 0.08, 0.85], [1, 0.35, 0.06, 0.01, 0]], emissive: 14, drag: 1.0, gravity: 5, wind: 0.7, spin: 1.5 }),
  dirt: S({ name: 'dx-dirt', blend: 'alpha', life: [1.5, 3], size: [0.06, 0.16], sizeOverLife: [[0, 1], [1, 0.9]],
    colorOverLife: [[0, 0.09, 0.07, 0.05, 1], [0.8, 0.09, 0.07, 0.05, 1], [1, 0.09, 0.07, 0.05, 0]], emissive: 0, drag: 0.15, gravity: -9.81, wind: 0.05, spin: 6, bounce: 0 }),
  dustPlume: S({ name: 'dx-dust', blend: 'alpha', life: [2.5, 5], size: [0.8, 1.6], sizeOverLife: [[0, 0.5], [1, 2.6]],
    colorOverLife: [[0, 0.3, 0.26, 0.2, 0.3], [0.3, 0.33, 0.29, 0.23, 0.26], [1, 0.38, 0.34, 0.28, 0]], emissive: 0, drag: 1.4, gravity: -0.2, wind: 1, spin: 0.3 }),
  snowPowder: S({ name: 'dx-snow', blend: 'alpha', life: [3, 8], size: [1.0, 2.2], sizeOverLife: [[0, 0.5], [1, 4.5]],
    colorOverLife: [[0, 0.9, 0.92, 0.96, 0.75], [0.5, 0.9, 0.92, 0.96, 0.45], [1, 0.92, 0.94, 0.97, 0]], emissive: 0, drag: 1.2, gravity: -0.5, wind: 1, spin: 0.3 }),
  splash: S({ name: 'dx-splash', blend: 'alpha', life: [1.2, 3.2], size: [0.35, 0.9], sizeOverLife: [[0, 0.5], [1, 2.5]],
    colorOverLife: [[0, 0.85, 0.89, 0.92, 0.75], [1, 0.9, 0.93, 0.96, 0]], emissive: 0, drag: 0.35, gravity: -9.81, wind: 0.4, spin: 0.6, bounce: 0 }),
  mist: S({ name: 'dx-mist', blend: 'alpha', life: [4, 9], size: [2, 4], sizeOverLife: [[0, 0.5], [1, 3]],
    colorOverLife: [[0, 0.85, 0.88, 0.92, 0], [0.1, 0.85, 0.88, 0.92, 0.45], [1, 0.9, 0.92, 0.95, 0]], emissive: 0, drag: 1.2, gravity: 0.1, wind: 1, spin: 0.2 }),
  foam: S({ name: 'dx-foam', blend: 'alpha', life: [8, 15], size: [0.8, 1.6], sizeOverLife: [[0, 0.6], [1, 3.5]],
    colorOverLife: [[0, 0.9, 0.93, 0.95, 0.8], [0.6, 0.9, 0.93, 0.95, 0.4], [1, 0.9, 0.93, 0.95, 0]], emissive: 0, drag: 0.45, gravity: 0, wind: 0.2, spin: 0.1 }),
  steam: S({ name: 'dx-steam', blend: 'alpha', life: [2.5, 5], size: [0.6, 1.2], sizeOverLife: [[0, 0.5], [1, 4]],
    colorOverLife: [[0, 0.9, 0.9, 0.92, 0], [0.1, 0.9, 0.9, 0.92, 0.5], [1, 0.95, 0.95, 0.97, 0]], emissive: 0, drag: 1.0, gravity: 2.2, wind: 1, spin: 0.4 }),
  bubbles: S({ name: 'dx-bubbles', blend: 'alpha', life: [0.6, 1.4], size: [0.1, 0.3], sizeOverLife: [[0, 0.4], [1, 1.6]],
    colorOverLife: [[0, 0.92, 0.95, 0.97, 0.8], [1, 0.95, 0.97, 0.98, 0]], emissive: 0, drag: 2, gravity: 0, wind: 0, spin: 0.5 }),
  sparks: S({ name: 'dx-sparks', blend: 'additive', life: [0.25, 0.7], size: [0.02, 0.04], sizeOverLife: [[0, 1], [1, 0.4]],
    colorOverLife: [[0, 1, 0.9, 0.6, 1], [0.4, 1, 0.55, 0.15, 0.9], [1, 0.8, 0.15, 0.02, 0]], emissive: 160, drag: 0.5, gravity: -9.81, wind: 0.05, spin: 0, stretch: 0.035, bounce: 0.3 }),
  embers: S({ name: 'dx-embers', blend: 'additive', life: [1.5, 4], size: [0.025, 0.06], sizeOverLife: [[0, 1], [1, 0.3]],
    colorOverLife: [[0, 1, 0.5, 0.12, 1], [1, 0.6, 0.1, 0.02, 0]], emissive: 45, drag: 0.7, gravity: 2.5, wind: 1, spin: 0, stretch: 0.02 }),
  smoke: S({ name: 'dx-smoke', blend: 'alpha', life: [5, 10], size: [0.9, 1.6], sizeOverLife: [[0, 0.6], [0.3, 1.8], [1, 5]],
    colorOverLife: [[0, 0.03, 0.028, 0.025, 0], [0.06, 0.03, 0.028, 0.025, 0.85], [0.5, 0.05, 0.048, 0.045, 0.55], [1, 0.08, 0.08, 0.08, 0]], emissive: 0, drag: 0.6, gravity: 3, wind: 1, spin: 0.4 }),
};

/**
 * Near fade: big soft particles right in front of the camera would fill the screen with one flat colour.
 * Opacity ramps from 0 at `near0` to 1 at `near1` metres from the camera; both grow with the particle size.
 * (The shared particle system has no per-frame camera fade, so it is applied when a particle is born.)
 */
export const NEAR_FADE_START = 5;
export function nearFade(dist: number, size: number): number {
  const s = Math.max(size, 0);
  if (s < 0.25) return 1; // sparks, embers, dirt clods: tiny, never block the view
  const a = NEAR_FADE_START * 0.6 + s * 1.2, b = a + 10 + s * 2.5;
  return smooth(a, b, dist);
}
/** Brightness factor of bright additive fire close to the ground (it would bloom the whole screen white). */
export function groundDim(heightAboveGround: number): number {
  return 0.55 + 0.45 * smooth(0.5, 7, heightAboveGround);
}
/** Light cap of the additive styles near the ground applies to emissive radiance above this. */
const BRIGHT_EMISSIVE = 15;

/** Longest visible streak (m) of velocity-stretched particles and largest sprite radius (m) at the end of its life. */
export const MAX_STREAK = 1.2;
export const MAX_SPRITE = 30;
const peakScale = (s: ParticleStyle) => { let m = 0; for (const k of s.sizeOverLife) if (k[1] > m) m = k[1]; return m; };

const MAX_POOLS = 16;
const MAX_DECALS = 10;
const GRID = 9;
const MAX_GOUGE = 512;
const VF = 9; // floats per decal vertex

interface Pool { x: number; y: number; z: number; r: number; life: number; age: number; k: number }
interface Decal { x: number; z: number; r: number; a: number; ember: number; seed: number; kind: number; heights: Float64Array; refresh: number }

export class CrashEffects {
  readonly rng = new Rng(12345);
  // pooled emit scratch
  private readonly p = new Float64Array(3);
  private readonly v = new Float64Array(3);
  private readonly opts: EmitOptions = { size: 1, life: 1, alpha: 1, tint: new Float32Array([1, 1, 1]) };
  private readonly tint = this.opts.tint as Float32Array;
  // fire pools
  private readonly pools: Pool[] = [];
  private nPools = 0;
  // smoke column
  readonly column = new Float64Array(3);
  columnLevel = 0;
  private columnAcc = 0;
  private columnActive = false;
  // flash / glow
  private readonly flashPos = new Float64Array(3);
  private flashT = 1e9;
  private flashK = 0;
  private readonly glowPos = new Float64Array(3);
  glowLevel = 0;
  private glowActive = false;
  // slough (snow slide)
  private readonly slough = new Float64Array(6);
  private sloughT = 0;
  // decals
  private readonly decals: Decal[] = [];
  private nDecals = 0;
  private readonly glowDecal: Decal;
  // gouge strips: x,y,z,width,alpha,strip,seed
  private readonly gouge = new Float64Array(MAX_GOUGE * 7);
  private gN = 0;
  private gHead = 0;
  private stripId = 1;
  // emission accumulators
  private acc = new Float64Array(16);
  time = 0;
  // GPU
  private gl: GL | null = null;
  private prog: Program | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private vbo: WebGLBuffer | null = null;
  private readonly verts: Float32Array;

  private readonly light = createLocalLight('point', { color: [1, 0.62, 0.3], range: LIGHT_RANGE, intensity: 0, enabled: false });
  private lightReg: (() => void) | null = null;
  /** Current intensity (cd) of the explosion light. */
  get lightIntensity() { return this.light.intensity; }
  private setLight(i: number, x: number, y: number, z: number) {
    const l = this.light;
    if (i > 1 && !this.lightReg) this.lightReg = registerLocalLight(l);
    l.intensity = i; l.enabled = i > 1;
    (l.position as number[])[0] = x; (l.position as number[])[1] = y; (l.position as number[])[2] = z;
  }
  /** Camera position of the last frame (for the near fade); `hasCam` false until the first frame. */
  readonly camPos = new Float64Array(3);
  hasCam = false;
  setCamera(p: ArrayLike<number>) { this.camPos[0] = p[0]; this.camPos[1] = p[1]; this.camPos[2] = p[2]; this.hasCam = true; }

  constructor(public particles: ParticleSink | null, public ground: Ground) {
    for (let i = 0; i < MAX_POOLS; i++) this.pools.push({ x: 0, y: 0, z: 0, r: 1, life: 0, age: 0, k: 0 });
    for (let i = 0; i < MAX_DECALS; i++) this.decals.push({ x: 0, z: 0, r: 1, a: 0, ember: 0, seed: 0, kind: 0, heights: new Float64Array(GRID * GRID), refresh: 0 });
    this.glowDecal = { x: 0, z: 0, r: 1, a: 0, ember: 0, seed: 0, kind: 2, heights: new Float64Array(GRID * GRID), refresh: 0 };
    const maxVerts = (MAX_DECALS + 1) * (GRID - 1) * (GRID - 1) * 6 + MAX_GOUGE * 6 + 6;
    this.verts = new Float32Array(maxVerts * VF);
  }

  clear() {
    this.nPools = 0; this.columnLevel = 0; this.columnActive = false; this.flashT = 1e9; this.flashK = 0;
    this.light.intensity = 0; this.light.enabled = false;
    this.glowLevel = 0; this.glowActive = false; this.nDecals = 0; this.gN = 0; this.gHead = 0; this.sloughT = 0; this.acc.fill(0);
  }

  get active() { return this.columnActive || this.nPools > 0 || this.nDecals > 0 || this.gN > 0 || this.glowActive; }

  // ---------------------------------------------------------------- emit helpers (no allocations)
  private emit(style: ParticleStyle, x: number, y: number, z: number, vx: number, vy: number, vz: number, size = 1, life = 1, alpha = 1) {
    if (!this.particles) return;
    if (this.hasCam) {
      const c = this.camPos;
      const f = nearFade(Math.hypot(x - c[0], y - c[1], z - c[2]), size * (style.size[1] + style.size[0]) * 0.5);
      if (f < 0.04) return;
      alpha *= f;
    }
    if (style.blend === 'additive' && style.emissive > BRIGHT_EMISSIVE) {
      const g = this.ground.height(x, z);
      if (g != null) alpha *= groundDim(y - g);
    }
    // streak limit: a velocity-stretched particle (sparks, embers) must never become a long needle / triangle
    // (stretch is seconds of velocity; the visible length is speed * stretch)
    if (style.stretch) {
      const sp = Math.hypot(vx, vy, vz), maxSp = MAX_STREAK / style.stretch;
      if (sp > maxSp) { const k = maxSp / sp; vx *= k; vy *= k; vz *= k; }
    }
    // hard size cap (radius in metres) so a single sprite can never fill the screen
    size = Math.min(size, MAX_SPRITE / Math.max(0.2, style.size[1] * peakScale(style)));
    this.p[0] = x; this.p[1] = y; this.p[2] = z;
    this.v[0] = vx; this.v[1] = vy; this.v[2] = vz;
    this.opts.size = size; this.opts.life = life; this.opts.alpha = alpha;
    this.particles.emit(style, this.p, this.v, this.opts);
  }
  /** Accumulated rate emission: returns how many to emit this frame for channel ch. */
  private count(ch: number, rate: number, dt: number) {
    this.acc[ch] += rate * dt;
    const n = Math.floor(this.acc[ch]);
    this.acc[ch] -= n;
    return Math.min(n, 200);
  }
  private isSnow(y: number, env: Environment) { return env.snowAmount > 0.25 && y > env.snowLine; }

  // ---------------------------------------------------------------- events
  onCrash(w: Wreck, env: Environment) {
    const c = w.crash!, plan = w.plan!, R = this.rng;
    R.seed((Math.floor(c.time * 977) ^ 0x5bd1e995) >>> 0);
    const [px, py, pz] = c.point;
    const [nx, ny, nz] = c.normal;
    const [vx, vy, vz] = c.velocity;
    const sev = plan.severity;
    const sizeK = clamp(w.size / 10, 0.5, 2.5);
    if (w.midAir) {
      // structural failure in the air: puff of debris and fuel mist, no ground effects
      for (let i = 0; i < 40; i++) this.emit(FX_STYLES.mist, px + R.sgn() * 2, py + R.sgn() * 1.5, pz + R.sgn() * 2, vx * 0.6 + R.sgn() * 6, vy * 0.6 + R.sgn() * 6, vz * 0.6 + R.sgn() * 6, 0.6, 0.6, 0.6);
      if (c.fuel > 5) this.burst(px, py, pz, vx * 0.5, vy * 0.5, vz * 0.5, 0.35, 0, 1, 0);
      return;
    }
    if (c.water) {
      const vn = Math.max(c.normalSpeed, 3);
      const n = Math.min(320, Math.round(60 + vn * 5 * Math.sqrt(sizeK)));
      const up = Math.min(45, 6 + vn * 0.65);
      for (let i = 0; i < n; i++) {
        const a = R.next() * Math.PI * 2, rr = R.next();
        const out = 2 + 8 * rr;
        this.emit(FX_STYLES.splash, px + Math.cos(a) * rr * 2 * sizeK, py + 0.3, pz + Math.sin(a) * rr * 2 * sizeK,
          Math.cos(a) * out + vx * 0.15, up * (0.35 + 0.65 * R.next()) * (1 - 0.5 * rr), Math.sin(a) * out + vz * 0.15, (0.7 + R.next()) * sizeK, 1 + vn / 40);
      }
      for (let i = 0; i < 50; i++) this.emit(FX_STYLES.mist, px + R.sgn() * 4 * sizeK, py + 1 + R.next() * up * 0.25, pz + R.sgn() * 4 * sizeK, R.sgn() * 3 + vx * 0.1, 2 + R.next() * 4, R.sgn() * 3 + vz * 0.1, sizeK);
      for (let i = 0; i < 72; i++) {
        const a = (i / 72) * Math.PI * 2 + R.sgn() * 0.04, s = 5 + R.next() * 4;
        this.emit(FX_STYLES.foam, px + Math.cos(a) * 2 * sizeK, py + 0.12, pz + Math.sin(a) * 2 * sizeK, Math.cos(a) * s + vx * 0.1, 0, Math.sin(a) * s + vz * 0.1, sizeK);
      }
      this.addDecalNone();
      return;
    }
    // ---- land
    const snow = this.isSnow(py, env);
    const F = plan.fireball;
    if (F > 0) {
      this.burst(px, py, pz, vx, vy, vz, F, nx, ny, nz);
      this.flashPos[0] = px + vx * 0.04; this.flashPos[1] = py + 3 + 4 * F; this.flashPos[2] = pz + vz * 0.04;
      this.flashT = 0; this.flashK = F;
      this.addPool(px, py, pz, Math.min(30, (3 + 6 * F) * sizeK), 40 + 120 * Math.min(F, 2), 1);
      this.addDecal(px, pz, (5 + 14 * F) * Math.sqrt(sizeK), 0.95, 1, 0);
      this.glowPos[0] = px; this.glowPos[1] = py; this.glowPos[2] = pz;
      this.glowActive = true;
      this.setGlowDecal(px, pz, (25 + 35 * Math.sqrt(F)) * Math.sqrt(sizeK));
    } else if (sev > 8) {
      this.addDecal(px, pz, (1.5 + sev * 0.06) * sizeK, 0.55, 0, 0);
    }
    // ground plume + flung dirt / snow
    // a local cloud (a few metres, growing slowly), not a veil: fewer, smaller, slower, fainter puffs
    const nPl = Math.min(110, Math.round(16 + sev * 1.2));
    const plume = snow ? FX_STYLES.snowPowder : FX_STYLES.dustPlume;
    for (let i = 0; i < nPl; i++) {
      const a = R.next() * Math.PI * 2, s = (1.2 + R.next() * (2.2 + sev * 0.06));
      this.emit(plume, px + R.sgn() * 2 * sizeK, py + 0.5 + R.next() * 2, pz + R.sgn() * 2 * sizeK,
        Math.cos(a) * s + vx * 0.25 * R.next(), 1 + R.next() * (3 + sev * 0.12), Math.sin(a) * s + vz * 0.25 * R.next(), (0.6 + sev / 80) * sizeK * (snow ? 1.2 : 1), 1, 0.7);
    }
    const nDirt = Math.min(160, Math.round(sev * 2));
    for (let i = 0; i < nDirt; i++) {
      const s = 4 + R.next() * sev * 0.35;
      this.emit(snow ? FX_STYLES.snowPowder : FX_STYLES.dirt, px + R.sgn(), py + 0.3, pz + R.sgn(),
        (nx + R.sgn() * 0.8) * s + vx * 0.3, (ny * 0.8 + R.next() * 0.6) * s, (nz + R.sgn() * 0.8) * s + vz * 0.3, snow ? 0.3 : 1);
    }
    const nSp = Math.min(150, Math.round(sev * 2));
    for (let i = 0; i < nSp; i++) this.emit(FX_STYLES.sparks, px, py + 0.3, pz, vx * 0.4 + R.sgn() * 10, R.next() * 10, vz * 0.4 + R.sgn() * 10);
    // snow slough down a steep slope
    if (snow && ny < 0.8 && sev > 15) {
      const hl = Math.hypot(nx, nz) || 1;
      this.slough[0] = px; this.slough[1] = py; this.slough[2] = pz;
      this.slough[3] = nx / hl; this.slough[4] = 0; this.slough[5] = nz / hl;
      this.sloughT = 7;
    }
  }

  /** Fuel fireball of scale F around a point. */
  private burst(px: number, py: number, pz: number, vx: number, vy: number, vz: number, F: number, nx: number, ny: number, nz: number) {
    const R = this.rng;
    const n = Math.round(50 + 170 * Math.pow(F, 0.7));
    const out = 6 + 14 * Math.sqrt(F);
    const sz = 0.7 + 0.9 * Math.cbrt(F);
    for (let i = 0; i < n; i++) {
      let dx = R.sgn(), dy = R.sgn(), dz = R.sgn();
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      if (dx * nx + dy * ny + dz * nz < 0) { dx -= nx * 1.2; dy -= ny * 1.2; dz -= nz * 1.2; dx = -dx; dy = -dy; dz = -dz; }
      const s = out * (0.3 + 0.7 * R.next());
      this.emit(FX_STYLES.fireball, px + dx * 1.5, py + 1 + Math.abs(dy) * 1.5, pz + dz * 1.5, vx * 0.3 + dx * s, vy * 0.1 + Math.abs(dy) * s * 0.8 + 3, vz * 0.3 + dz * s, sz * (0.7 + 0.6 * R.next()), 0.8 + 0.6 * F);
    }
    // dark soot around and in front of the flames: gives the fire contrast against bright rock / snow instead of a beige veil
    const nSoot = Math.round(25 + 90 * Math.pow(F, 0.7));
    for (let i = 0; i < nSoot; i++) {
      let dx = R.sgn(), dy = R.sgn() * 0.6 + 0.4, dz = R.sgn();
      const l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
      const s = out * (0.2 + 0.5 * R.next());
      this.emit(FX_STYLES.smoke, px + dx * 2.5, py + 1.5 + Math.abs(dy) * 2, pz + dz * 2.5, vx * 0.25 + dx * s, 2 + Math.abs(dy) * s * 0.7, vz * 0.25 + dz * s, sz * (1.2 + 0.8 * R.next()), 1 + 0.5 * F, 0.95);
    }
    const nm = Math.round(30 + 70 * Math.pow(F, 0.7));
    for (let i = 0; i < nm; i++) {
      const s = out * 0.5 * R.next();
      this.emit(FX_STYLES.mushroom, px + R.sgn() * 3, py + 2 + R.next() * 4, pz + R.sgn() * 3, vx * 0.2 + R.sgn() * s, 4 + R.next() * 8 * Math.sqrt(F), vz * 0.2 + R.sgn() * s, sz * 1.3, 1 + 0.4 * F);
    }
    for (let i = 0; i < 80 * F + 20; i++) this.emit(FX_STYLES.embers, px + R.sgn() * 2, py + 1, pz + R.sgn() * 2, R.sgn() * out, R.next() * out, R.sgn() * out);
    this.columnActive = true;
    this.column[0] = px; this.column[1] = py; this.column[2] = pz;
    this.columnLevel = Math.max(this.columnLevel, 0.6 + 0.4 * Math.min(1, F));
  }

  /** Hard secondary impact of a debris body. */
  onImpact(w: Wreck, wb: WreckBody, speed: number, env: Environment) {
    const b = wb.body!, R = this.rng;
    const [px, py, pz] = b.contactPos;
    if (b.submerged > 0 || !Number.isNaN(b.waterLevel)) {
      const wl = Number.isNaN(b.waterLevel) ? b.x[1] : b.waterLevel;
      const n = Math.min(60, Math.round(speed * 2));
      for (let i = 0; i < n; i++) this.emit(FX_STYLES.splash, b.x[0] + R.sgn(), wl + 0.2, b.x[2] + R.sgn(), R.sgn() * 4, speed * 0.4 * R.next() + 2, R.sgn() * 4, Math.min(2, wb.size * 0.25 + 0.4));
      return;
    }
    const snow = this.isSnow(py, env);
    const n = Math.min(60, Math.round(speed * 1.6 * Math.sqrt(Math.max(wb.size, 0.3))));
    for (let i = 0; i < n; i++) this.emit(snow ? FX_STYLES.snowPowder : FX_STYLES.dustPlume, px + R.sgn(), py + 0.3, pz + R.sgn(), R.sgn() * 3 + b.v[0] * 0.3, 1 + R.next() * 3, R.sgn() * 3 + b.v[2] * 0.3, clamp(wb.size * 0.15, 0.25, 1.2));
    const ns = Math.min(50, Math.round(speed * 1.5));
    for (let i = 0; i < ns; i++) this.emit(FX_STYLES.sparks, px, py + 0.2, pz, b.v[0] * 0.5 + R.sgn() * 7, R.next() * 7, b.v[2] * 0.5 + R.sgn() * 7);
    // late fuel ignition: main wreck hitting the ground after a mid-air break-up
    if (w.midAir && wb === w.main && w.crash && w.crash.fuel > 5 && speed > 15 && this.flashK === 0) {
      const F = smooth(15, 45, speed) * Math.cbrt(w.crash.fuel / 300);
      this.burst(px, py, pz, b.v[0], 0, b.v[2], F, b.contactNormal[0], b.contactNormal[1], b.contactNormal[2]);
      this.flashPos[0] = px; this.flashPos[1] = py + 3; this.flashPos[2] = pz; this.flashT = 0; this.flashK = Math.max(F, 0.05);
      this.addPool(px, py, pz, 3 + 6 * F, 40 + 100 * F, 1);
      this.addDecal(px, pz, 5 + 12 * F, 0.95, 1, 0);
      this.glowPos[0] = px; this.glowPos[1] = py; this.glowPos[2] = pz; this.glowActive = true;
      this.setGlowDecal(px, pz, 25 + 30 * Math.sqrt(F));
      for (const o of w.bodies) if (o.body && (o.fuel || o.engine)) { o.fire = o.fireMax = 60 + w.crash.fuel * 0.3; }
    }
  }

  private addPool(x: number, y: number, z: number, r: number, life: number, k: number) {
    let p: Pool | null = null;
    if (this.nPools < MAX_POOLS) p = this.pools[this.nPools++];
    else { // replace the weakest
      let wi = 0;
      for (let i = 1; i < MAX_POOLS; i++) if (this.pools[i].k * (1 - this.pools[i].age / this.pools[i].life) < this.pools[wi].k * (1 - this.pools[wi].age / this.pools[wi].life)) wi = i;
      p = this.pools[wi];
    }
    p.x = x; p.y = y; p.z = z; p.r = r; p.life = life; p.age = 0; p.k = k;
  }

  private addDecal(x: number, z: number, r: number, a: number, ember: number, kind: number) {
    let d: Decal;
    if (this.nDecals < MAX_DECALS) d = this.decals[this.nDecals++];
    else d = this.decals[1 + Math.floor(this.rng.next() * (MAX_DECALS - 1))];
    d.x = x; d.z = z; d.r = r; d.a = a; d.ember = ember; d.kind = kind; d.seed = this.rng.next() * 50; d.refresh = 0;
    this.sampleDecal(d);
  }
  private addDecalNone() { /* water: no decals */ }
  private setGlowDecal(x: number, z: number, r: number) {
    const d = this.glowDecal;
    d.x = x; d.z = z; d.r = r; d.refresh = 0;
    this.sampleDecal(d);
  }
  private sampleDecal(d: Decal) {
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
      const x = d.x + ((i / (GRID - 1)) * 2 - 1) * d.r, z = d.z + ((j / (GRID - 1)) * 2 - 1) * d.r;
      d.heights[j * GRID + i] = this.ground.height(x, z) ?? NaN;
    }
  }

  private addGougePoint(x: number, y: number, z: number, width: number, alpha: number, strip: number) {
    const o = this.gHead * 7;
    const g = this.gouge;
    g[o] = x; g[o + 1] = y; g[o + 2] = z; g[o + 3] = width; g[o + 4] = alpha; g[o + 5] = strip; g[o + 6] = this.rng.next() * 20;
    this.gHead = (this.gHead + 1) % MAX_GOUGE;
    this.gN = Math.min(this.gN + 1, MAX_GOUGE);
  }

  // ---------------------------------------------------------------- per frame
  update(dt: number, wrecks: readonly Wreck[], env: Environment) {
    if (dt <= 0) return;
    this.time += dt;
    const R = this.rng;
    let burnMax = 0;
    let colX = 0, colY = 0, colZ = 0, colW = 0;
    for (const w of wrecks) {
      if (!w.crashed && !w.broken) continue;
      for (const wb of w.bodies) {
        const b = wb.body;
        if (!b || wb.ghost) continue;
        const sp = Math.hypot(b.v[0], b.v[1], b.v[2]);
        const burn = wb.burning;
        const wet = !Number.isNaN(b.waterLevel);
        const big = clamp(wb.size * 0.18, 0.35, 2.2);
        // --- trailing fire / smoke on flying or tumbling debris
        if (burn > 0 && !b.sunk) {
          const flying = sp > 6;
          const fr = (flying ? 70 : 22 + 18 * big) * burn * (b.submerged > 0.3 ? 0 : 1);
          const n = this.countBody(wb, 0, fr, dt);
          for (let i = 0; i < n; i++) {
            const f = (i + R.next()) / Math.max(n, 1);
            const x = b.x[0] - b.v[0] * dt * f, y = b.x[1] - b.v[1] * dt * f, z = b.x[2] - b.v[2] * dt * f;
            this.emit(flying ? FX_STYLES.fireball : FX_STYLES.poolFire, x + R.sgn() * big * 0.5, y + R.sgn() * big * 0.3 + (flying ? 0 : big * 0.3), z + R.sgn() * big * 0.5,
              b.v[0] * 0.5 + R.sgn(), b.v[1] * 0.5 + 1 + R.next() * 2, b.v[2] * 0.5 + R.sgn(), flying ? 0.45 * big : big * (0.7 + 0.5 * R.next()), flying ? 0.5 : 1);
          }
          const ns = this.countBody(wb, 1, (flying ? 14 : 5) * burn, dt);
          for (let i = 0; i < ns; i++) this.emit(FX_STYLES.smoke, b.x[0] + R.sgn() * big * 0.4, b.x[1] + big * 0.5, b.x[2] + R.sgn() * big * 0.4, b.v[0] * 0.3 + R.sgn() * 0.5, 1.5 + R.next() * 1.5, b.v[2] * 0.3 + R.sgn() * 0.5, big * 0.8);
          if (!flying && R.next() < dt * 6 * burn) this.emit(FX_STYLES.embers, b.x[0] + R.sgn() * big, b.x[1] + big * 0.3, b.x[2] + R.sgn() * big, R.sgn() * 1.5, 1 + R.next() * 3, R.sgn() * 1.5);
          if (!flying) {
            const wgt = burn * wb.mass;
            colX += b.x[0] * wgt; colY += b.x[1] * wgt; colZ += b.x[2] * wgt; colW += wgt;
          }
          burnMax = Math.max(burnMax, burn * clamp(wb.mass / (w.mass * 0.3), 0.3, 1));
        }
        // --- scraping: sparks, dust/snow, gouge, fuel pools
        if (b.touching && b.slide > 3 && !wet) {
          const snow = this.isSnow(b.contactPos[1], env);
          const cx = b.contactPos[0], cy = b.contactPos[1], cz = b.contactPos[2];
          const nsp = this.countBody(wb, 2, Math.min(220, b.slide * 3.5 * (snow ? 0.3 : 1)), dt);
          for (let i = 0; i < nsp; i++) this.emit(FX_STYLES.sparks, cx + R.sgn() * 0.3, cy + 0.1, cz + R.sgn() * 0.3, b.v[0] * 0.7 + R.sgn() * 3, 1 + R.next() * 4, b.v[2] * 0.7 + R.sgn() * 3);
          const nd = this.countBody(wb, 3, Math.min(40, b.slide * 0.9 * Math.sqrt(wb.size)), dt);
          for (let i = 0; i < nd; i++) this.emit(snow ? FX_STYLES.snowPowder : FX_STYLES.dustPlume, cx + R.sgn(), cy + 0.3, cz + R.sgn(), b.v[0] * 0.25 + R.sgn() * 2, 0.8 + R.next() * 2, b.v[2] * 0.25 + R.sgn() * 2, clamp(wb.size * 0.12, 0.3, 1));
          // gouge trail for big pieces
          if (wb.mass > w.mass * 0.08) {
            if (!wb.fxHasPos) { wb.fxHasPos = true; wb.fxPos[0] = cx; wb.fxPos[1] = cy; wb.fxPos[2] = cz; wb.fxB = this.stripId++; this.addGougePoint(cx, cy, cz, clamp(wb.size * 0.12, 0.4, 2.5), 0.9, wb.fxB); }
            const dd = Math.hypot(cx - wb.fxPos[0], cz - wb.fxPos[2]);
            if (dd > 1.8) {
              this.addGougePoint(cx, cy, cz, clamp(wb.size * 0.12, 0.4, 2.5) * (0.8 + 0.4 * R.next()), clamp(b.slide / 15, 0.35, 0.95), wb.fxB);
              // burning fuel spilled along the slide path
              if (wb.fuel && burn > 0 && w.t < 10 && dd > 0 && (this.time - wb.fxA) > 0.35) {
                wb.fxA = this.time;
                const F = w.plan?.fireball ?? 0.3;
                this.addPool(cx, cy, cz, (1.5 + 3 * F) * (0.7 + 0.6 * R.next()), 20 + 50 * F * R.next(), 0.6 + 0.4 * R.next());
                if (R.next() < 0.35) this.addDecal(cx, cz, 2.5 + 4 * F, 0.8, 0.6, 0);
              }
              wb.fxPos[0] = cx; wb.fxPos[1] = cy; wb.fxPos[2] = cz;
            }
          }
        } else if (!b.touching && wb.fxHasPos && b.airTime > 0.25) {
          wb.fxHasPos = false; // bounced: next contact starts a new strip
        }
        // --- water: bubbles while flooding, steam from hot parts
        if (wet && !b.sunk) {
          const wl = b.waterLevel;
          if (b.submerged > 0.15 && b.flood < 0.98) {
            const nb = this.countBody(wb, 4, 8 * clamp(wb.size, 0.5, 4) * (1 - b.flood), dt);
            for (let i = 0; i < nb; i++) this.emit(FX_STYLES.bubbles, b.x[0] + R.sgn() * wb.size * 0.4, wl + 0.05, b.x[2] + R.sgn() * wb.size * 0.4, R.sgn() * 0.4, 0, R.sgn() * 0.4, 1 + R.next());
          }
          if (wb.hot > 0.1 && b.submerged > 0.05) {
            const nst = this.countBody(wb, 5, 18 * wb.hot, dt);
            for (let i = 0; i < nst; i++) this.emit(FX_STYLES.steam, b.x[0] + R.sgn() * 0.8, wl + 0.3, b.x[2] + R.sgn() * 0.8, R.sgn() * 0.5, 1.5 + R.next() * 2, R.sgn() * 0.5, clamp(wb.size * 0.15, 0.5, 1.5));
          }
        }
      }
    }
    // --- fuel pools
    for (let i = 0; i < this.nPools; i++) {
      const p = this.pools[i];
      p.age += dt;
      if (p.age >= p.life) { this.pools[i] = this.pools[this.nPools - 1]; this.pools[this.nPools - 1] = p; this.nPools--; i--; continue; }
      const k = p.k * (1 - smooth(0.6, 1, p.age / p.life)) * (0.85 + 0.15 * Math.sin(this.time * 7 + i));
      const n = this.count(6 + (i & 7), 28 * k * Math.sqrt(p.r), dt);
      for (let j = 0; j < n; j++) {
        const a = R.next() * Math.PI * 2, rr = Math.sqrt(R.next()) * p.r;
        this.emit(FX_STYLES.poolFire, p.x + Math.cos(a) * rr, p.y + 0.2, p.z + Math.sin(a) * rr, R.sgn() * 0.5, 1.5 + R.next() * 2.5, R.sgn() * 0.5, clamp(p.r * 0.45, 0.6, 2.6), 0.8 + 0.6 * k);
      }
      if (R.next() < dt * 5 * k) this.emit(FX_STYLES.embers, p.x + R.sgn() * p.r, p.y + 0.5, p.z + R.sgn() * p.r, R.sgn(), 2 + R.next() * 3, R.sgn());
      if (R.next() < dt * 4 * k) this.emit(FX_STYLES.smoke, p.x + R.sgn() * p.r * 0.5, p.y + 1.5, p.z + R.sgn() * p.r * 0.5, 0, 2.5, 0, clamp(p.r * 0.5, 0.8, 2.5));
      const wgt = k * p.r * 50;
      colX += p.x * wgt; colY += p.y * wgt; colZ += p.z * wgt; colW += wgt;
      burnMax = Math.max(burnMax, k);
    }
    // --- smoke column: follows the fires, decays slowly once they are out
    if (this.columnActive) {
      if (colW > 0) {
        const kx = 1 - Math.exp(-dt * 0.5);
        this.column[0] += (colX / colW - this.column[0]) * kx;
        this.column[1] += (colY / colW - this.column[1]) * kx;
        this.column[2] += (colZ / colW - this.column[2]) * kx;
      }
      const target = clamp(burnMax, 0, 1);
      this.columnLevel = target > this.columnLevel ? this.columnLevel + (target - this.columnLevel) * (1 - Math.exp(-dt * 0.8)) : this.columnLevel * Math.exp(-dt / 90);
      const n = this.count(15, 2.6 * this.columnLevel, dt);
      for (let i = 0; i < n; i++) {
        this.emit(FX_STYLES.smokeColumn, this.column[0] + R.sgn() * 2, this.column[1] + 3 + R.next() * 3, this.column[2] + R.sgn() * 2, R.sgn() * 0.6, 3.5 + R.next() * 2, R.sgn() * 0.6,
          0.8 + 0.8 * this.columnLevel, 1, clamp(this.columnLevel * 1.4, 0.2, 1));
      }
      if (this.columnLevel < 0.02 && burnMax <= 0) this.columnActive = false;
    }
    // --- glow follows fire intensity, flash decays fast
    this.flashT += dt;
    const flash = this.flashK > 0 ? this.flashK * Math.exp(-this.flashT / 0.3) : 0;
    this.glowLevel = Math.min(flash * 18, 12) + burnMax * (2.2 + 0.8 * Math.sin(this.time * 9.1) * Math.sin(this.time * 5.3));
    if (this.glowActive && this.glowLevel < 0.01 && burnMax <= 0 && this.flashT > 5) this.glowActive = false;
    {
      // point light: the flash decays in well under a second, the fire stays moderate and local
      const fl = this.flashK > 0 ? this.flashK * Math.exp(-this.flashT / 0.18) : 0;
      const useFlash = fl > 0.05;
      const lp = useFlash ? this.flashPos : this.column;
      this.setLight(explosionLight(fl, burnMax, Math.sin(this.time * 9.1) * Math.sin(this.time * 5.3)), lp[0], lp[1] + (useFlash ? 0 : 3), lp[2]);
    }
    // decals: embers cool down; refresh heights slowly (terrain LOD may refine)
    for (let i = 0; i < this.nDecals; i++) {
      const d = this.decals[i];
      d.ember = Math.max(0, d.ember - dt / 240);
      d.refresh += dt;
      if (d.refresh > 3) { d.refresh = 0; this.sampleDecal(d); }
    }
    if (this.glowActive) { const g = this.glowDecal; g.refresh += dt; if (g.refresh > 3) { g.refresh = 0; this.sampleDecal(g); } }
    // snow slough
    if (this.sloughT > 0) {
      this.sloughT -= dt;
      const s = this.slough;
      const sp = 9;
      s[0] += s[3] * sp * dt; s[2] += s[5] * sp * dt;
      const h = this.ground.height(s[0], s[2]);
      if (h !== null) s[1] = h;
      const n = this.count(5, 25, dt);
      for (let i = 0; i < n; i++) this.emit(FX_STYLES.snowPowder, s[0] + R.sgn() * 4, s[1] + 0.5, s[2] + R.sgn() * 4, s[3] * sp + R.sgn() * 2, 0.5 + R.next() * 1.5, s[5] * sp + R.sgn() * 2, 0.9);
    }
  }

  private countBody(wb: WreckBody, ch: number, rate: number, dt: number) {
    // per-body accumulators live in shared channels 8..15 hashed by body + channel (approximate but allocation free)
    return this.count(8 + ((wb.head * 3 + ch) & 7), rate, dt);
  }

  // ---------------------------------------------------------------- rendering
  private ensureGpu(gl: GL) {
    if (this.gl === gl && this.prog) return;
    this.gl = gl;
    this.prog = new Program(gl, DECAL_VS, DECAL_FS, { label: 'destruction-decals' });
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.verts.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VF * 4, 0);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VF * 4, 12);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, VF * 4, 20);
    gl.bindVertexArray(null);
  }

  private vtx(o: number, cam: ArrayLike<number>, x: number, y: number, z: number, u: number, v: number, a: number, b: number, kind: number, seed: number) {
    const V = this.verts;
    V[o] = x - cam[0]; V[o + 1] = y - cam[1]; V[o + 2] = z - cam[2];
    V[o + 3] = u; V[o + 4] = v; V[o + 5] = a; V[o + 6] = b; V[o + 7] = kind; V[o + 8] = seed;
    return o + VF;
  }

  private gridVerts(o: number, cam: ArrayLike<number>, d: Decal, a: number, b: number, kind: number) {
    const H = d.heights;
    const lift = kind === 2 ? 0.6 : 0.12;
    for (let j = 0; j < GRID - 1; j++) for (let i = 0; i < GRID - 1; i++) {
      const i00 = j * GRID + i, i10 = i00 + 1, i01 = i00 + GRID, i11 = i01 + 1;
      if (Number.isNaN(H[i00]) || Number.isNaN(H[i10]) || Number.isNaN(H[i01]) || Number.isNaN(H[i11])) continue;
      const u0 = (i / (GRID - 1)) * 2 - 1, u1 = ((i + 1) / (GRID - 1)) * 2 - 1, v0 = (j / (GRID - 1)) * 2 - 1, v1 = ((j + 1) / (GRID - 1)) * 2 - 1;
      const x0 = d.x + u0 * d.r, x1 = d.x + u1 * d.r, z0 = d.z + v0 * d.r, z1 = d.z + v1 * d.r;
      o = this.vtx(o, cam, x0, H[i00] + lift, z0, u0, v0, a, b, kind, d.seed);
      o = this.vtx(o, cam, x1, H[i10] + lift, z0, u1, v0, a, b, kind, d.seed);
      o = this.vtx(o, cam, x1, H[i11] + lift, z1, u1, v1, a, b, kind, d.seed);
      o = this.vtx(o, cam, x0, H[i00] + lift, z0, u0, v0, a, b, kind, d.seed);
      o = this.vtx(o, cam, x1, H[i11] + lift, z1, u1, v1, a, b, kind, d.seed);
      o = this.vtx(o, cam, x0, H[i01] + lift, z1, u0, v1, a, b, kind, d.seed);
    }
    return o;
  }

  renderTransparent(frame: FrameState) {
    if (!this.nDecals && !this.gN && !this.glowActive && this.flashT > 3) return;
    const gl = frame.gl;
    this.ensureGpu(gl);
    const cam = frame.camera.position;
    let o = 0;
    // scorch decals
    for (let i = 0; i < this.nDecals; i++) { const d = this.decals[i]; o = this.gridVerts(o, cam, d, d.a, d.ember, 0); }
    // gouge strips (consecutive points of the same strip)
    const g = this.gouge;
    for (let k = 1; k < this.gN; k++) {
      const ia = (this.gHead - this.gN + k - 1 + MAX_GOUGE) % MAX_GOUGE, ib = (this.gHead - this.gN + k + MAX_GOUGE) % MAX_GOUGE;
      const A = ia * 7, B = ib * 7;
      if (g[A + 5] !== g[B + 5]) continue;
      let tx = g[B] - g[A], tz = g[B + 2] - g[A + 2];
      const tl = Math.hypot(tx, tz);
      if (tl < 1e-3 || tl > 12) continue;
      tx /= tl; tz /= tl;
      const sxA = -tz * g[A + 3], szA = tx * g[A + 3], sxB = -tz * g[B + 3], szB = tx * g[B + 3];
      const yA = g[A + 1] + 0.08, yB = g[B + 1] + 0.08;
      const uA = g[A + 6], uB = uA + tl * 0.3;
      o = this.vtx(o, cam, g[A] - sxA, yA, g[A + 2] - szA, uA, -1, g[A + 4], 0, 1, 0);
      o = this.vtx(o, cam, g[A] + sxA, yA, g[A + 2] + szA, uA, 1, g[A + 4], 0, 1, 0);
      o = this.vtx(o, cam, g[B] + sxB, yB, g[B + 2] + szB, uB, 1, g[B + 4], 0, 1, 0);
      o = this.vtx(o, cam, g[A] - sxA, yA, g[A + 2] - szA, uA, -1, g[A + 4], 0, 1, 0);
      o = this.vtx(o, cam, g[B] + sxB, yB, g[B + 2] + szB, uB, 1, g[B + 4], 0, 1, 0);
      o = this.vtx(o, cam, g[B] - sxB, yB, g[B + 2] - szB, uB, -1, g[B + 4], 0, 1, 0);
    }
    // additive ground glow (fake local illumination from the fire)
    if (this.glowActive && this.glowLevel > 0.005) o = this.gridVerts(o, cam, this.glowDecal, this.glowLevel, 0, 2);
    // flash billboard
    const flash = this.flashK > 0 ? this.flashK * Math.exp(-this.flashT / 0.2) : 0;
    if (flash > 0.002) {
      const size = 12 + 30 * Math.sqrt(this.flashK);
      const [fx, fy, fz] = this.flashPos;
      // limited radiance, and faded out when the camera is close to (or inside) the flash
      const fd = Math.hypot(fx - cam[0], fy - cam[1], fz - cam[2]);
      const I = Math.min(flash * 400, 90) * smooth(size * 0.6, size * 2.2, fd);
      o = this.vtx(o, cam, fx, fy, fz, -1, -1, I, size, 3, 0);
      o = this.vtx(o, cam, fx, fy, fz, 1, -1, I, size, 3, 0);
      o = this.vtx(o, cam, fx, fy, fz, 1, 1, I, size, 3, 0);
      o = this.vtx(o, cam, fx, fy, fz, -1, -1, I, size, 3, 0);
      o = this.vtx(o, cam, fx, fy, fz, 1, 1, I, size, 3, 0);
      o = this.vtx(o, cam, fx, fy, fz, -1, 1, I, size, 3, 0);
    }
    const nv = o / VF;
    if (!nv) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.verts.subarray(0, o));
    const p = this.prog!.use();
    p.set3f('u_glowColor', 1.0, 0.42, 0.12);
    const cull = gl.isEnabled(gl.CULL_FACE);
    gl.disable(gl.CULL_FACE);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, nv);
    gl.bindVertexArray(null);
    if (cull) gl.enable(gl.CULL_FACE);
  }

  dispose() {
    this.lightReg?.(); this.lightReg = null;
    const gl = this.gl;
    if (!gl) return;
    this.prog?.dispose();
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.vbo) gl.deleteBuffer(this.vbo);
    this.prog = null; this.vao = null; this.vbo = null; this.gl = null;
  }
}

void saturate;
