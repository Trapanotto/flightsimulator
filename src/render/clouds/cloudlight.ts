// CPU side of the cloud lighting: direct light colour at the altitudes of the cloud layer (so a low
// sun reddens the bases more than the tops, and still lights them after it has set for the camera),
// clear-sky ambient above the layer, sun/moon hand-over, and the adaptive quality controller.
import { computeSunColor, mediumFromVisibility, NIGHT_FLOOR, skyIrradianceUnit, SUN_E0, type AtmoMedium } from '../lighting/atmosphereModel';
import type { Environment } from '../../engine/types';

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const smooth = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lum = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** Light parameters for the cloud shaders (all rgb in the engine's radiance units, = env.sunColor scale). */
export interface CloudLight {
  /** Unit vector towards the light that illuminates the clouds (sun, or moon at night). */
  dir: Float64Array;
  /** Direct light colour at the cloud base / top altitude and at the cirrus altitude. */
  base: Float64Array;
  top: Float64Array;
  cirrus: Float64Array;
  /** Clear-sky irradiance on a horizontal surface just above the cloud layer (incl. night floor). */
  skyTop: Float64Array;
  /** 0 = sun lights the clouds, 1 = moon. */
  night: number;
  /**
   * Upward irradiance from town lights reaching the cloud base (night skyglow, same units as the
   * ambient irradiances; from the lighting stage's `cloudBaseGlow`). 0 by day / without towns.
   */
  baseGlow: Float64Array;
}

export function createCloudLight(): CloudLight {
  return {
    dir: new Float64Array([0, 1, 0]), base: new Float64Array(3), top: new Float64Array(3),
    cirrus: new Float64Array(3), skyTop: new Float64Array(3), night: 0, baseGlow: new Float64Array(3),
  };
}

/**
 * Evaluates the cloud light from the environment. The expensive clear-sky irradiance integral
 * (~10k exp) is cached and only recomputed when the sun, the layer top or the visibility changed.
 */
export class CloudLightModel {
  readonly light = createCloudLight();
  private medium: AtmoMedium = mediumFromVisibility(80_000);
  private visibility = -1;
  private skySunY = NaN;
  private skyAlt = NaN;
  private skyAge = 0;
  private skyUnit = [0, 0, 0];
  private tmp = [0, 0, 0];
  private sunTop = [0, 0, 0];

  update(env: Environment, cirrusAltitude: number, baseGlow?: ArrayLike<number> | null): CloudLight {
    const L = this.light;
    for (let c = 0; c < 3; c++) {
      const g = baseGlow ? baseGlow[c] : 0;
      L.baseGlow[c] = Number.isFinite(g) && g > 0 ? g : 0;
    }
    if (this.visibility < 0 || Math.abs(env.visibility - this.visibility) > this.visibility * 0.01) {
      mediumFromVisibility(env.visibility, this.medium);
      this.visibility = env.visibility;
      this.skySunY = NaN;
    }
    const m = this.medium;
    const sunY = env.sunDir[1];
    const base = Math.max(0, env.cloudBase);
    const top = Math.max(env.cloudTop, env.cloudBase + 50);

    // direct sunlight at three altitudes (planet shadow included: zero once the sun has set *there*)
    computeSunColor(this.tmp, base + 30, sunY, m);
    const sb0 = this.tmp[0], sb1 = this.tmp[1], sb2 = this.tmp[2];
    computeSunColor(this.sunTop, top, sunY, m);
    computeSunColor(this.tmp, Math.max(cirrusAltitude, top), sunY, m);
    const sc0 = this.tmp[0], sc1 = this.tmp[1], sc2 = this.tmp[2];

    // sun -> moon hand-over decided at the top of the layer (where the light enters)
    const ls = lum(this.sunTop), lm = lum(env.moonColor);
    const ratio = lm / (ls + lm + 1e-9);
    const night = ls + lm < 1e-9 ? (env.moonDir[1] > env.sunDir[1] ? 1 : 0) : smooth(0.25, 0.75, ratio);
    L.night = night;
    const ld = night > 0.5 ? env.moonDir : env.sunDir;
    L.dir[0] = ld[0]; L.dir[1] = ld[1]; L.dir[2] = ld[2];
    const d = 1 - night;
    L.base[0] = sb0 * d + env.moonColor[0] * night; L.base[1] = sb1 * d + env.moonColor[1] * night; L.base[2] = sb2 * d + env.moonColor[2] * night;
    L.top[0] = this.sunTop[0] * d + env.moonColor[0] * night; L.top[1] = this.sunTop[1] * d + env.moonColor[1] * night; L.top[2] = this.sunTop[2] * d + env.moonColor[2] * night;
    L.cirrus[0] = sc0 * d + env.moonColor[0] * night; L.cirrus[1] = sc1 * d + env.moonColor[1] * night; L.cirrus[2] = sc2 * d + env.moonColor[2] * night;

    // clear sky above the layer (the clouds see the open sky, not the overcast under-deck ambient)
    this.skyAge++;
    if (!(Math.abs(sunY - this.skySunY) < 0.002) || Math.abs(top - this.skyAlt) > 60 || this.skyAge > 240) {
      skyIrradianceUnit(this.skyUnit, top, sunY, m);
      this.skySunY = sunY; this.skyAlt = top; this.skyAge = 0;
    }
    for (let c = 0; c < 3; c++) {
      // moonlit sky: scale the sun's sky colour by the moon/sun illuminance ratio (same geometry family)
      L.skyTop[c] = this.skyUnit[c] * SUN_E0[c] + NIGHT_FLOOR[c] + env.moonColor[c] * 0.08 * Math.max(0, env.moonDir[1]);
    }
    return L;
  }
}

/**
 * Frame-time driven quality scale for the raymarch. 1 = full quality, up to `maxScale` = coarser
 * steps, fewer light samples and less fine erosion. Hysteresis band keeps it from oscillating
 * around a vsync boundary; it recovers more slowly than it degrades.
 */
export class AdaptiveQuality {
  scale = 1;
  private avg = 1 / 60;
  private settle = 0;
  constructor(public targetFps = 60, public maxScale = 2) {}

  update(dt: number, enabled: boolean): number {
    if (!enabled) { this.scale = 1; this.avg = 1 / this.targetFps; return 1; }
    // ignore hitches (tab switch, shader compile, loading) instead of reacting to them
    if (!(dt > 0) || dt > 0.25) return this.scale;
    if (this.settle < 30) { this.settle++; this.avg = dt; return this.scale; }
    this.avg += (dt - this.avg) * 0.06;
    const budget = 1 / this.targetFps;
    if (this.avg > budget * 1.12) this.scale = Math.min(this.maxScale, this.scale + 0.02);
    else if (this.avg < budget * 1.03) this.scale = Math.max(1, this.scale - 0.004);
    return this.scale;
  }
}

/** Shader parameters derived from the quality scale. */
export interface MarchQuality {
  /** multiplier on the base raymarch step */
  stepScale: number;
  /** light-march samples near (< 2x detail distance) / far */
  lightNear: number;
  lightFar: number;
  /** distance (m) up to which the fine fringe erosion is evaluated, and its strength 0..1 */
  fineDistance: number;
  fineStrength: number;
}

export function marchQuality(scale: number, out: MarchQuality = { stepScale: 1, lightNear: 6, lightFar: 3, fineDistance: 6000, fineStrength: 1 }): MarchQuality {
  const s = clamp(scale, 1, 4);
  out.stepScale = s;
  out.lightNear = s < 1.25 ? 6 : s < 1.6 ? 5 : 4;
  out.lightFar = s < 1.5 ? 3 : 2;
  out.fineDistance = 6000 / s;
  out.fineStrength = clamp(1.6 - 0.6 * s, 0.3, 1);
  return out;
}

// Per-frame tolerances of [sunDir x, y, z, coverage, base (m), top (m), density, precipitation].
const SCENE_TOL = [0.004, 0.004, 0.004, 0.01, 20, 20, 0.02, 0.02];
/** Per-frame jump detector for the cloud history. Updates `key` (8 values) with the current state. */
export function sceneJumped(key: Float64Array, env: Pick<Environment, 'sunDir' | 'cloudCoverage' | 'cloudBase' | 'cloudTop' | 'cloudDensity' | 'precipitation'>): boolean {
  const cur = [env.sunDir[0], env.sunDir[1], env.sunDir[2], env.cloudCoverage, env.cloudBase, env.cloudTop, env.cloudDensity, env.precipitation];
  let jumped = false;
  for (let i = 0; i < 8; i++) {
    if (!(Math.abs(cur[i] - key[i]) <= SCENE_TOL[i])) jumped = true;
    key[i] = cur[i];
  }
  return jumped;
}

/**
 * Radiance pre-scale for the RGBA16F cloud targets. Night cloud radiance (moonlight ~5e-3, moonless
 * floor + town glow ~1e-4 .. 1e-5) would otherwise sit in or below the fp16 denormal range (< 6.1e-5),
 * which some GPUs flush to zero: black or banded/noisy clouds once auto exposure lifts the night.
 * Scaling so the brightest light is ~1 keeps full fp16 precision; 1 by day.
 */
export function cloudColorScale(L: Pick<CloudLight, 'top' | 'skyTop' | 'baseGlow'>): number {
  const ref = Math.max(lum(L.top), lum(L.skyTop), lum(L.baseGlow));
  return clamp(1 / Math.max(ref, 1e-9), 1, 1e4);
}

/** Size (m) of the cirrus fibre-direction cells; must match CI_CELL in COMPOSITE_FS (tested). */
export const CIRRUS_CELL = 5000;

// Quantiles of the warped fbm used for the cirrus field mask (measured: 160k samples of
// fbm(q + 1.4 * (fbm(1.3 q + c) - 0.5)) with the <noise> fbm), p -> value.
const CIRRUS_Q: readonly (readonly [number, number])[] = [
  [0.0, 0.2], [0.1, 0.321], [0.2, 0.372], [0.3, 0.411], [0.4, 0.447], [0.5, 0.481], [0.6, 0.515],
  [0.7, 0.551], [0.8, 0.592], [0.85, 0.617], [0.9, 0.646], [0.95, 0.687], [0.99, 0.753], [1.0, 0.85],
];
function cirrusQuantile(p: number): number {
  const x = clamp(p, 0, 1);
  for (let i = 1; i < CIRRUS_Q.length; i++) {
    const [p1, v1] = CIRRUS_Q[i];
    if (x <= p1) { const [p0, v0] = CIRRUS_Q[i - 1]; return v0 + ((x - p0) / (p1 - p0)) * (v1 - v0); }
  }
  return CIRRUS_Q[CIRRUS_Q.length - 1][1];
}

/** Sky fraction covered by cirrus fields for env.cirrus (0.3 "leicht bewölkt" -> ~18 %). */
export function cirrusSkyFraction(amount: number): number {
  return clamp(0.62 * clamp(amount, 0, 1), 0, 0.85);
}

/**
 * Cirrus shader parameters for env.cirrus: [mask threshold (fbm quantile leaving `fraction` of the sky
 * covered), veil opacity, fibre contrast, far-field mean mask].
 */
export function cirrusParams(amount: number, out: number[] = [0, 0, 0, 0]): number[] {
  const a = clamp(amount, 0, 1);
  const frac = cirrusSkyFraction(a);
  out[0] = cirrusQuantile(1 - frac);
  out[1] = 0.22 + 0.3 * a;       // thin veils; denser, more opaque fields only with much cirrus
  out[2] = 0.28 + 0.12 * a;     // fibres only hinted
  out[3] = frac;
  return out;
}
