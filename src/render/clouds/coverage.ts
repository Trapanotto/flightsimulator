// Large-scale cloud weather field, shared by the volumetric clouds (weather map), the lighting
// stage (cloud shadows via `#include <cloudcoverage>`) and CPU consumers (audio, turbulence, IMC).
//
// GLSL and TS implementations below MUST stay in sync (same constants, same noise).
import { registerChunk } from '../../core/gl';
import type { Environment } from '../../engine/types';

/**
 * `#include <cloudcoverage>` provides
 *   vec2  cloudWeatherAt(vec2 worldXZ)  // x = local coverage 0..1, y = cloud type 0 (stratiform) .. 1 (cumuliform)
 *   float cloudCoverageAt(vec2 worldXZ) // 0..1 optical-thickness proxy for ground cloud shadows
 * Both are animated with u_time.x and drift with u_wind (Frame UBO). Pulls in <frame> and <noise>.
 */
export const CLOUD_COVERAGE_GLSL = /* glsl */ `
#ifndef CLOUDCOVERAGE_CHUNK
#define CLOUDCOVERAGE_CHUNK
#include <frame>
#include <noise>
vec2 cloudWeatherAt(vec2 worldXZ) {
  vec2 p = worldXZ - u_wind.xz * u_time.x;
  float c = clamp(u_weather.x, 0.0, 1.0);
  float n = fbm(p * (1.0 / 16000.0) + vec2(13.7, 71.3));
  float r = vnoise(p * (1.0 / 85000.0) + vec2(3.1, 9.7));
  n = clamp((n - 0.2) * 1.6667, 0.0, 1.0) + (r - 0.5) * 0.3;
  float cov = clamp(c + (n - 0.47) * 1.4, 0.0, 1.0) * smoothstep(0.0, 0.06, c);
  float t = clamp(vnoise(p * (1.0 / 38000.0) + vec2(41.3, 5.9)) * 1.8 - 0.35, 0.0, 1.0);
  t *= 1.0 - 0.6 * smoothstep(0.7, 1.0, c);
  return vec2(cov, t);
}
float cloudCoverageAt(vec2 worldXZ) {
  return clamp(cloudWeatherAt(worldXZ).x * u_clouds.z, 0.0, 1.0);
}
#endif
`;
registerChunk('cloudcoverage', CLOUD_COVERAGE_GLSL);

// ------------------------------------------------------------------ CPU port
const fract = (x: number) => x - Math.floor(x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Same as GLSL hash12 in <noise>. */
function hash12(x: number, y: number): number {
  let a = fract(x * 0.1031), b = fract(y * 0.1031), c = fract(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fract((a + b) * c);
}
/** Same as GLSL vnoise in <noise>. */
function vnoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  return mix(mix(hash12(ix, iy), hash12(ix + 1, iy), fx), mix(hash12(ix, iy + 1), hash12(ix + 1, iy + 1), fx), fy);
}
/** Same as GLSL fbm in <noise>. */
function fbm(x: number, y: number): number {
  let a = 0.5, s = 0;
  for (let i = 0; i < 5; i++) { s += a * vnoise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 17.1; a *= 0.5; }
  return s;
}
function hash13(x: number, y: number, z: number): number {
  let a = fract(x * 0.1031), b = fract(y * 0.1031), c = fract(z * 0.1031);
  const d = a * (c + 31.32) + b * (b + 31.32) + c * (a + 31.32);
  a += d; b += d; c += d;
  return fract((a + b) * c);
}
function vnoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const l0 = mix(mix(hash13(ix, iy, iz), hash13(ix + 1, iy, iz), fx), mix(hash13(ix, iy + 1, iz), hash13(ix + 1, iy + 1, iz), fx), fy);
  const l1 = mix(mix(hash13(ix, iy, iz + 1), hash13(ix + 1, iy, iz + 1), fx), mix(hash13(ix, iy + 1, iz + 1), hash13(ix + 1, iy + 1, iz + 1), fx), fy);
  return mix(l0, l1, fz);
}

export interface CloudWeather { coverage: number; type: number }
const _w: CloudWeather = { coverage: 0, type: 0 };

/** CPU mirror of GLSL cloudWeatherAt(). `time` = engine time (FrameState.time). Writes into `out` (shared scratch by default). */
export function cloudWeatherCPU(x: number, z: number, env: Environment, time: number, out: CloudWeather = _w): CloudWeather {
  const px = x - env.wind[0] * time, pz = z - env.wind[2] * time;
  const c = clamp01(env.cloudCoverage);
  let n = fbm(px / 16000 + 13.7, pz / 16000 + 71.3);
  const r = vnoise(px / 85000 + 3.1, pz / 85000 + 9.7);
  n = clamp01((n - 0.2) * 1.6667) + (r - 0.5) * 0.3;
  out.coverage = clamp01(c + (n - 0.47) * 1.4) * smooth(0, 0.06, c);
  let t = clamp01(vnoise(px / 38000 + 41.3, pz / 38000 + 5.9) * 1.8 - 0.35);
  t *= 1 - 0.6 * smooth(0.7, 1.0, c);
  out.type = t;
  return out;
}

/** CPU mirror of GLSL cloudCoverageAt(): 0..1 cloud-shadow / optical-thickness proxy at world x/z. */
export function sampleCloudCoverage(x: number, z: number, env: Environment, time: number): number {
  return clamp01(cloudWeatherCPU(x, z, env, time).coverage * env.cloudDensity);
}

/** Vertical density profile inside the layer (h 0..1) by cloud type (0 stratus .. 0.5 stratocumulus .. 1 cumulus). Mirrors GLSL heightProfile(). */
export function cloudHeightProfile(h: number, type: number): number {
  const strat = smooth(0, 0.08, h) * (1 - smooth(0.18, 0.38, h));
  const sc = smooth(0, 0.12, h) * (1 - smooth(0.45, 0.75, h));
  const cu = smooth(0, 0.1, h) * (1 - smooth(0.55, 1.0, h));
  return type < 0.5 ? mix(strat, sc, type * 2) : mix(sc, cu, type * 2 - 1);
}

/**
 * CPU approximation of the in-cloud density at world (x, y, z): 0 = clear air, 1 = dense core.
 * Uses the exact large-scale weather field + height profile and a cheap value-noise stand-in for the
 * GPU Perlin-Worley shape, so it correlates with what is rendered (good for IMC detection, audio,
 * turbulence) but is not pixel exact. ~40 hash evaluations per call.
 */
export function sampleCloudDensity(x: number, y: number, z: number, env: Environment, time: number): number {
  const base = env.cloudBase, top = Math.max(env.cloudTop, base + 50);
  if (env.cloudCoverage <= 0.001 || env.cloudDensity <= 0 || y <= base || y >= top) return 0;
  const h = (y - base) / (top - base);
  const w = cloudWeatherCPU(x, z, env, time);
  const prof = cloudHeightProfile(h, w.type);
  const cov = w.coverage;
  if (cov * prof < 0.003) return 0;
  const sx = (x - env.wind[0] * time) / 1700, sy = y / 1300, sz = (z - env.wind[2] * time) / 1700;
  const n = 0.65 * vnoise3(sx, sy, sz) + 0.35 * vnoise3(sx * 2.7 + 5.3, sy * 2.7 + 1.7, sz * 2.7 + 9.1);
  const b = clamp01(n * 1.25 - 0.08) * prof;
  const c = clamp01((b - (1 - cov)) / Math.max(cov, 1e-3)) * cov;
  return clamp01(c * env.cloudDensity * 2.5);
}
