// GLSL ES 3.00 for airport lights (transparent pass) and windsocks (G-buffer pass).
// `Program` prepends #version + precision.

/** Sprite radius (px) below which a lamp is drawn at minimum size with reduced radiance. */
export const LIGHT_MIN_RADIUS_PX = 0.8;
/** Atmospheric extinction coefficient of a lamp's light: Koschmieder, 3.912 / meteorological visibility (m). */
export const lightExtinction = (distM: number, visM: number) => Math.exp(-distM * 3.912 / Math.max(visM, 500));
/**
 * Energy factor of a sprite whose true apparent radius is rpx. Sub-pixel lamps are drawn with the minimum radius, so the
 * radiance falls with the covered AREA (rpx / minR)^2: the flux (radiance * drawn area) then equals the physical I / d^2.
 */
export const spriteEnergy = (rpx: number, minR = LIGHT_MIN_RADIUS_PX) => (rpx >= minR ? 1 : (Math.max(rpx, 0) / minR) ** 2);
/** Flux (radiance * drawn area, arbitrary px^2 units) of one lamp: energy conserving, so it follows the physical 1/d^2. */
export const spriteFlux = (rpx: number, minR = LIGHT_MIN_RADIUS_PX) => spriteEnergy(rpx, minR) * Math.max(rpx, minR) ** 2;
/** Directional weight of a lamp with beam exponent `lobe` seen at azimuth cosine c (mirrors LIGHT_VS lobeW). */
export const lampLobe = (c: number, lobe: number) => (lobe > 0 ? 0.03 + 0.97 * Math.pow(Math.abs(c), lobe) : 1);
/** Edge light beam exponent: bright along the runway axis, ~20 % at 60 degrees off axis, 3 % from the side. */
export const EDGE_LOBE = 2.5;

/**
 * Light sprites. One instance = one lamp (see lights.ts for the layout). Camera-facing quads are expanded
 * in clip space so every lamp keeps a minimum pixel radius; radiance falls off with sqrt of the coverage
 * below that minimum (readable from far away) and with fog.
 */
export const LIGHT_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec2 a_corner;
layout(location = 4) in vec4 i_a0; // pos (rel to airport origin), radius
layout(location = 5) in vec4 i_a1; // front colour, intensity
layout(location = 6) in vec4 i_a2; // dir xz, lobe, kind
layout(location = 7) in vec4 i_a3; // back colour, extra
uniform vec3 u_origin;  // airport origin relative to the camera
uniform vec4 u_gain;    // steady, strobe, papi, beacon
out vec3 v_rad;
out vec2 v_c;
out float v_logz;
void main() {
  vec3 rel = u_origin + i_a0.xyz;
  float dist = length(rel);
  vec3 V = -rel / max(dist, 1e-3);                 // light -> viewer
  float vhl = length(V.xz);
  vec2 vh = vhl > 1e-4 ? V.xz / vhl : vec2(1.0, 0.0);
  float c = dot(i_a2.xy, vh);
  float lobe = i_a2.z;
  int kind = int(i_a2.w + 0.5);
  float lobeW = lobe > 0.0 ? mix(0.03, 1.0, pow(abs(c), lobe)) : 1.0;
  // vertical beam spread: strongest below ~40 degrees elevation, dim from above
  float ev = mix(0.1, 1.0, smoothstep(0.75, 0.25, V.y));
  vec3 col;
  float gain;
  float pulse = 1.0;
  if (kind == 0) {
    col = mix(i_a3.rgb, i_a1.rgb, smoothstep(-0.12, 0.12, c));
    gain = u_gain.x;
  } else if (kind == 1) {
    float ph = fract(u_time.x * 2.0 - i_a3.a);
    pulse = exp(-ph * 14.0);
    col = mix(i_a3.rgb, i_a1.rgb, smoothstep(-0.12, 0.12, c));
    gain = u_gain.y;
  } else if (kind == 2) {
    float elev = degrees(atan(V.y, max(vhl, 1e-4)));
    float th = i_a3.a;
    float wht = smoothstep(th - 0.03, th + 0.03, elev);
    col = mix(vec3(1.0, 0.03, 0.01), vec3(1.0, 0.93, 0.82), wht);
    ev = 1.0;
    gain = u_gain.z;
  } else {
    float ang = u_time.x * 1.5707963;
    vec2 d1 = vec2(cos(ang), sin(ang));
    float b1 = pow(max(dot(d1, vh), 0.0), 20.0);
    float b2 = pow(max(-dot(d1, vh), 0.0), 20.0);
    col = vec3(1.0, 0.95, 0.85) * b1 + vec3(0.1, 1.0, 0.25) * b2;
    ev = 1.0;
    gain = u_gain.w;
  }
  vec4 clip = u_viewProj * vec4(applyCurvature(rel), 1.0);
  if (clip.w < 0.1 || gain <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); v_rad = vec3(0.0); v_c = vec2(0.0); v_logz = 1.0; return; }
  // apparent radius in pixels (render resolution)
  float rpx = i_a0.w * u_viewport.y / (2.0 * u_projParams.y * clip.w);
  float minR = ${LIGHT_MIN_RADIUS_PX.toFixed(1)};
  // by day (small steady gain) lamps stay small dots; the halo only grows with the night / low-visibility gain
  float sizeCap = kind == 0 ? mix(2.0, 40.0, smoothstep(0.04, 0.5, gain)) : 40.0;
  float sr = min(max(rpx, minR), sizeCap);
  float energy = rpx >= minR ? 1.0 : (max(rpx, 0.0) / minR) * (max(rpx, 0.0) / minR);   // energy conserving (area), see spriteEnergy()
  float fog = exp(-dist * 3.912 / max(u_weather.y, 500.0));   // Koschmieder extinction
  float daySuppress = kind == 0 ? mix(0.35, 1.0, smoothstep(0.04, 0.5, gain)) : 1.0;
  v_rad = col * (i_a1.a * energy * lobeW * ev * gain * fog * pulse * daySuppress);
  v_c = a_corner;
  v_logz = logDepthVarying(clip);
  float rq = sr * 3.0;
  clip.xy += a_corner * rq * 2.0 * u_viewport.zw * clip.w;
  gl_Position = clip;
}`;

export const LIGHT_FS = /* glsl */ `
#include <frame>
in vec3 v_rad;
in vec2 v_c;
in float v_logz;
out vec4 o_color;
void main() {
  float r = length(v_c) * 3.0;
  if (r > 3.0) discard;
  float core = 1.0 - smoothstep(0.5, 1.0, r);
  float halo = 0.12 * exp(-r * r * 0.7) * (1.0 - smoothstep(2.0, 3.0, r));
  o_color = vec4(v_rad * (core + halo), 0.0);
  // bias towards the camera so lamps are not swallowed by coarse terrain LODs
  gl_FragDepth = logDepth(max(v_logz * 0.996 - 2.0, 1.0));
}`;

/**
 * Windsock + pole. Vertex attribute a_v = (s, angle, kind, band): kind 0 = pole (s = height fraction, band = stripe parity),
 * kind 1 = sock (s = 0 at the mouth .. 1 at the tail). The sock is bent / inflated / fluttered in the vertex shader from the
 * frame wind (u_wind) so it needs no per-frame CPU work. Per instance: base position (camera-relative) + phase.
 */
export const SOCK_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec4 a_v;
layout(location = 4) in vec4 i_pos;
out vec3 v_rel;
out vec3 v_nrm;
out vec3 v_col;
out float v_logz;
const float POLE_H = 6.0;
const float SOCK_L = 3.6;
void main() {
  float s = a_v.x;
  float ang = a_v.y;
  int kind = int(a_v.z + 0.5);
  vec3 base = i_pos.xyz;
  vec3 p;
  vec3 n;
  vec3 col;
  if (kind == 0) {
    float r = mix(0.09, 0.05, s);
    vec3 off = vec3(cos(ang), 0.0, sin(ang));
    p = base + vec3(0.0, s * POLE_H, 0.0) + off * r;
    n = off;
    col = a_v.w < 0.5 ? vec3(0.62, 0.62, 0.6) : vec3(0.55, 0.05, 0.04);
  } else {
    float t = u_time.x + i_pos.w;
    float spd = length(u_wind.xz);
    float gust = u_wind.w;
    float eff = spd * (1.0 + gust * (0.35 * sin(t * 1.9) + 0.2 * sin(t * 4.3)));
    float k = smoothstep(1.0, 8.0, eff);          // 0 = hanging limp, 1 = fully inflated / horizontal
    vec2 wd = spd > 0.05 ? u_wind.xz / spd : vec2(1.0, 0.0);
    vec3 W = vec3(wd.x, 0.0, wd.y);
    vec3 D = normalize(mix(vec3(0.0, -1.0, 0.0), W, k));
    vec3 R = normalize(vec3(0.37, 0.8, 0.47));    // never parallel to D (D.y <= 0)
    vec3 B1 = normalize(cross(D, R));
    vec3 B2 = cross(D, B1);
    float Ls = SOCK_L * s;
    vec3 P = vec3(-W.z, 0.0, W.x);
    float fl = (0.02 + 0.12 * gust * k + 0.03 * k) * Ls;
    vec3 centre = D * Ls
      + vec3(0.0, -1.0, 0.0) * (0.18 * Ls * s * (1.0 - 0.9 * k))
      + P * fl * sin(t * 6.0 - s * 7.0) * s
      + vec3(0.0, 1.0, 0.0) * fl * 0.5 * sin(t * 5.0 - s * 6.0 + 1.3) * s;
    float rm = mix(0.42, 0.14, s) * mix(0.55, 1.0, k) * (1.0 + 0.05 * k * sin(t * 7.0 - s * 9.0));
    vec3 radial = cos(ang) * B1 + sin(ang) * B2;
    p = base + vec3(0.0, POLE_H, 0.0) + centre + radial * rm;
    n = normalize(radial + D * 0.12);
    col = a_v.w < 0.5 ? vec3(0.85, 0.17, 0.02) : vec3(0.8, 0.8, 0.77);
  }
  v_rel = p;
  v_nrm = n;
  v_col = col;
  gl_Position = u_viewProj * vec4(applyCurvature(p), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

export const SOCK_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
in vec3 v_rel;
in vec3 v_nrm;
in vec3 v_col;
in float v_logz;
void main() {
  vec3 n = normalize(v_nrm);
  if (dot(n, -v_rel) < 0.0) n = -n;   // double sided
  writeGBuffer(v_col, n, 0.75, 0.0, 1.0, 0.0, MAT_DEFAULT);
  gl_FragDepth = logDepth(v_logz);
}`;


/** Soft ground light pools under the apron floodlight masts (additive, transparent pass). Vertex: (x, y, z) rel. to the airport, (u, v) in -1..1. */
export const POOL_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec2 a_uv;
uniform vec3 u_origin;
out vec2 v_uv;
out float v_logz;
out float v_d;
void main() {
  vec3 rel = u_origin + a_pos;
  v_d = length(rel);
  v_uv = a_uv;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

export const POOL_FS = /* glsl */ `
#include <frame>
in vec2 v_uv;
in float v_logz;
in float v_d;
uniform float u_pool;   // 0..1 night factor
out vec4 o_color;
void main() {
  float r2 = dot(v_uv, v_uv);
  if (r2 >= 1.0) discard;
  float f = (1.0 - r2);
  f *= f;
  float fog = exp(-v_d * 1.5 / max(u_weather.y, 500.0));
  vec3 warm = vec3(1.0, 0.8, 0.55);
  // ground luminance of a flood-lit apron: peak ~3 cd/m2 = 3.3e-3 engine radiance (1 cd/m2 = 1.1e-3, see localLights.ts)
  o_color = vec4(warm * (3.3e-3 * f * u_pool * fog), 0.0);
  gl_FragDepth = logDepth(max(v_logz * 0.995 - 2.0, 1.0));
}`;
