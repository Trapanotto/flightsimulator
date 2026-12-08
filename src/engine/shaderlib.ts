// Shared GLSL chunks. Use with `#include <name>` (see core/gl.ts).
import { registerChunk } from '../core/gl';

/** Number of floats in the Frame UBO (must match the block below; std140, only mat4/vec4). */
export const FRAME_UBO_FLOATS = 16 * 5 + 4 * 16;
/** Float offsets into the Frame UBO. */
export const FU = {
  viewProj: 0, invViewProj: 16, view: 32, proj: 48, prevViewProj: 64,
  camPos: 80, camDelta: 84, sunDir: 88, sunColor: 92, moonDir: 96, moonColor: 100,
  ambientSky: 104, ambientGround: 108, viewport: 112, projParams: 116, time: 120,
  weather: 124, wind: 128, clouds: 132, season: 136, misc: 140,
} as const;

/** Radiance = albedo * emissive(0..1) * EMISSIVE_SCALE for G-buffer emissive. */
export const EMISSIVE_SCALE = 64;

registerChunk('frame', /* glsl */ `
#ifndef FRAME_CHUNK
#define FRAME_CHUNK
// Per-frame constants. All positions in shaders are CAMERA-RELATIVE world space
// ("rel"): rel = worldPos - cameraPos, axes +X east, +Y up, +Z south.
layout(std140) uniform Frame {
  mat4 u_viewProj;      // rel -> clip
  mat4 u_invViewProj;   // clip -> rel
  mat4 u_view;          // rel -> view (rotation only)
  mat4 u_proj;
  mat4 u_prevViewProj;  // previous frame's rel(prev camera) -> clip
  vec4 u_camPos;        // xyz camera world position (float precision!), w = height above ground (m)
  vec4 u_camDelta;      // xyz = prevCamPos - camPos (rel_prev = rel - u_camDelta.xyz)
  vec4 u_sunDir;        // xyz unit vector TOWARDS the sun, w = sun elevation (rad)
  vec4 u_sunColor;      // rgb direct sun radiance scale at camera (after atmosphere), w = 0..1 day factor
  vec4 u_moonDir;       // xyz towards moon, w = phase 0..1
  vec4 u_moonColor;     // rgb moonlight
  vec4 u_ambientSky;    // rgb sky irradiance (upper hemisphere)
  vec4 u_ambientGround; // rgb bounce irradiance (lower hemisphere)
  vec4 u_viewport;      // w, h, 1/w, 1/h (render resolution)
  vec4 u_projParams;    // tan(fovX/2), tan(fovY/2), near, far
  vec4 u_time;          // seconds, dt, frame index, local time of day (hours)
  vec4 u_weather;       // cloud coverage 0..1, visibility (m), precipitation 0..1, turbulence 0..1
  vec4 u_wind;          // xyz wind velocity (m/s, world), w = gustiness
  vec4 u_clouds;        // cloud base (m), cloud top (m), density, cirrus amount
  vec4 u_season;        // snow line altitude (m), snow amount 0..1, day of year 0..1, wetness
  vec4 u_misc;          // exposure, jitter x, jitter y, 1/log2(far+1)
};

const float EARTH_R = 6371000.0;
const float PI = 3.14159265358979;

// Visual earth curvature: drop far geometry below the tangent plane of the camera.
// Apply to every rel-space world position before projecting (and in shadow passes).
vec3 applyCurvature(vec3 rel) {
  rel.y -= dot(rel.xz, rel.xz) * (0.5 / EARTH_R);
  return rel;
}

// ---- logarithmic depth. VS: after gl_Position is set call v_logz = logDepthVarying(gl_Position);
//      FS: gl_FragDepth = logDepth(v_logz);
float logDepthVarying(vec4 clip) { return 1.0 + clip.w; }
float logDepth(float logz) { return log2(max(logz, 1e-6)) * u_misc.w; }
// Depth buffer value -> distance along the camera forward axis (m).
float linearDepth(float d) { return exp2(d / u_misc.w) - 1.0; }
// Screen uv (0..1) + depth buffer value -> rel-space position (curved space, as rendered).
vec3 relPosFromDepth(vec2 uv, float d) {
  float z = linearDepth(d);
  vec3 v = vec3((uv * 2.0 - 1.0) * u_projParams.xy * z, -z);
  return transpose(mat3(u_view)) * v;
}
// Unit view ray (rel/world space) through screen uv.
vec3 viewRay(vec2 uv) {
  vec3 v = vec3((uv * 2.0 - 1.0) * u_projParams.xy, -1.0);
  return normalize(transpose(mat3(u_view)) * v);
}
#endif
`);

registerChunk('gbuffer', /* glsl */ `
#ifndef GBUFFER_CHUNK
#define GBUFFER_CHUNK
// G-buffer outputs (deferred shading). Every opaque fragment shader includes this
// and calls writeGBuffer() exactly once. Material ids:
#define MAT_DEFAULT 0.0
#define MAT_WATER 1.0     // lighting pass renders reflective/refractive water; albedo = bottom/scatter colour
#define MAT_FOLIAGE 2.0   // adds cheap transmission (back-lit leaves)
#define MAT_SNOW 3.0      // sparkle + subsurface tint
#define MAT_AIRCRAFT 4.0  // clearcoat paint
#define MAT_GLASS 5.0     // opaque-ish glass with strong fresnel reflection
#define MAT_UNLIT 6.0     // albedo*emissive only (displays), no lighting
layout(location = 0) out vec4 o_gAlbedo;   // rgb = sqrt(linear albedo), a = ambient occlusion
layout(location = 1) out vec4 o_gNormal;   // xyz = world normal (unit), a = roughness
layout(location = 2) out vec4 o_gMaterial; // r = metallic, g = emissive 0..1, b = material id / 255, a = spare (1)
void writeGBuffer(vec3 albedo, vec3 n, float roughness, float metallic, float ao, float emissive, float matId) {
  o_gAlbedo = vec4(sqrt(clamp(albedo, 0.0, 1.0)), clamp(ao, 0.0, 1.0));
  o_gNormal = vec4(normalize(n), clamp(roughness, 0.03, 1.0));
  o_gMaterial = vec4(clamp(metallic, 0.0, 1.0), clamp(emissive, 0.0, 1.0), matId / 255.0, 1.0);
}
#endif
`);

registerChunk('noise', /* glsl */ `
#ifndef NOISE_CHUNK
#define NOISE_CHUNK
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float hash13(vec3 p3) { p3 = fract(p3 * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
vec3 hash33(vec3 p3) { p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), f.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), f.x), f.y);
}
float vnoise3(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
float fbm3(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise3(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
#endif
`);
