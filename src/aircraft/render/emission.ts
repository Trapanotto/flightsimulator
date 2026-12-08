// Emission into the 8-bit G-buffer, and the photometric scale of every lamp / display / interior light of the aircraft
// and cockpits.
//
// G-buffer: radiance = albedo · emissive · 64 with `emissive` stored in 8 bits (one step = albedo · 0.251) and the
// albedo stored sqrt-encoded in 8 bits. The night auto exposure reaches ≈ 500–1500, so a single emissive step on a
// white surface (0.25) is already ~200× over white – lamps tuned for the old exposure burnt out and the cockpit /
// cabin interiors (which used small emissive values as "fill light") glowed white. encodeEmission() therefore emits
// whole steps and carries the exact radiance in the finely quantised albedo (dithered, screen-fixed), so any radiance
// from 1e-5 up to 64 can be written while albedo · (ambient + emission) is preserved.
//
// Photometry: engine radiance unit ≈ 10 900 cd/m² for daylight; lamps are boosted ×12 (CANDELA_TO_INTENSITY, see
// src/render/lighting/localLights.ts) against the boosted night sky, so a lamp of L cd/m² is NIT · L radiance.
import { CANDELA_TO_INTENSITY } from '../../render/lighting/localLights';

/** Radiance of one 8-bit emissive step per unit albedo (EMISSIVE_RADIANCE / 255). */
export const EMIS_STEP = 64 / 255;
/** cd/m² → engine radiance for lamps / displays / interior lights (same ×12 lamp boost as the local lights). */
export const NIT = CANDELA_TO_INTENSITY;

/** Photometric levels (engine radiance unless noted). */
export const PHOTOMETRY = {
  /** Glass-cockpit display white: day (sunlight readable, below a sunlit white surface) / fully dimmed at night. */
  displayDay: 1.2,
  displayNight: 2.2 * NIT,
  /** Annunciator / lamp legends (lit) day / night. */
  lampDay: 1.0,
  lampNight: 4 * NIT,
  /** Integral (edge-lit) panel legends at night, white legend. */
  backlight: 1.6 * NIT,
  /** Cockpit flood lights: irradiance (engine units) at full dimmer on the panel next to the lamp (≈ 10 lx ×12). */
  floodIrradiance: 0.011,
  /** HUD symbology radiance day / night (green, collimated): by day well above a sunlit snow field (≈ 3) so the
   * symbology stays saturated green against bright sky and snow. */
  hudDay: 10,
  hudNight: 3 * NIT,
  /** Passenger cabin general light: irradiance (engine units) bright (boarding / day) and dimmed (night cruise). */
  cabinDay: 0.12,
  cabinNight: 0.03,
  /** Cabin light fittings (cove strips, PSU signs): lamp level bright / dimmed. */
  cabinLampDay: 1,
  cabinLampNight: 0.3,
} as const;

/** Geometric interpolation (log space) between a day and a night level, night 0..1. */
export function dayNight(day: number, night: number, n: number): number {
  const t = Math.max(0, Math.min(1, n));
  return Math.exp(Math.log(day) * (1 - t) + Math.log(night) * t);
}

/**
 * Material.emissive classes of the exterior model (the shader scales them differently):
 *  0 < e ≤ 1  exterior lamp lens / formation strip, switched by the nav-light switch
 *  e < 0      cabin light fitting / lit cabin window (|e|), dimmed with the cabin light level
 *  e ≥ 2      always-on emergency / sign lamp (e − 2): EXIT signs, seat-belt signs, lav indicators
 * radiance = albedo · |e| · 64 · scale.
 */
export const EMISSIVE_CABIN = (e: number) => -Math.abs(e);
export const EMISSIVE_SIGN = (e: number) => 2 + Math.abs(e);
/** Material.emissive for a lamp of `nits` cd/m² with albedo `albedo` (max channel). */
export const emissiveForNits = (nits: number, albedo: number) => (nits * NIT) / (Math.max(albedo, 1e-3) * 64);

/**
 * GLSL: encodeEmission(albedo, Le, ambR) writes emitted radiance Le (rgb) on top of a surface whose ambient light
 * reflects as albedo · ambR, returning the 8-bit emissive value and the albedo to store.
 */
export const EMISSION_GLSL = /* glsl */ `
const float EMIS_STEP_RAD = ${EMIS_STEP.toFixed(7)};
float emisHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float encodeEmission(inout vec3 albedo, vec3 Le, vec3 ambR) {
  float m = max(Le.r, max(Le.g, Le.b));
  if (m <= 1e-7) return 0.0;
  vec3 target = albedo * ambR + Le;
  float ambMax = max(ambR.r, max(ambR.g, ambR.b));
  float q = clamp(ceil((max(target.r, max(target.g, target.b)) - ambMax) / EMIS_STEP_RAD - 1e-4), 1.0, 255.0);
  vec3 a = clamp(target / (ambR + vec3(q * EMIS_STEP_RAD)), 0.0, 1.0);
  // sqrt-encoded 8-bit albedo: static ordered dither so dim lamps do not band (never temporal: no crawling)
  vec3 sa = sqrt(a) + (emisHash(gl_FragCoord.xy) - 0.5) / 255.0;
  albedo = max(sa, vec3(0.0)) * max(sa, vec3(0.0));
  return q / 255.0;
}`;

/** CPU mirror of encodeEmission (without dither): [albedo', emissive] and the radiance the lighting pass reproduces. */
export function encodeEmission(albedo: readonly number[], Le: readonly number[], ambR: readonly number[]) {
  const m = Math.max(...Le);
  if (m <= 1e-7) return { albedo: [...albedo], emissive: 0, radiance: albedo.map((a, i) => a * ambR[i]) };
  const target = albedo.map((a, i) => a * ambR[i] + Le[i]);
  const q = Math.min(255, Math.max(1, Math.ceil((Math.max(...target) - Math.max(...ambR)) / EMIS_STEP - 1e-4)));
  const a = target.map((t, i) => Math.min(1, Math.max(0, t / (ambR[i] + q * EMIS_STEP))));
  // 8-bit sqrt quantisation of the stored albedo
  const aq = a.map((v) => (Math.round(Math.sqrt(v) * 255) / 255) ** 2);
  const e = q / 255;
  return { albedo: aq, emissive: e, radiance: aq.map((v, i) => v * ambR[i] + v * e * 64) };
}
