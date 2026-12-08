// GLSL ES 3.00 sources for the destruction system (header/precision are prepended by Program).

/** Instanced shards → G-buffer. Instance: i0 = rel position xyz + scale, i1 = quaternion, i2 = linear albedo rgb + heat 0..1. */
export const SHARD_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_normal;
layout(location = 4) in vec4 a_i0;
layout(location = 5) in vec4 a_i1;
layout(location = 6) in vec4 a_i2;
out vec3 v_n;
out vec3 v_col;
out vec3 v_lp;
out float v_hot;
out float v_logz;
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  vec3 rel = a_i0.xyz + qrot(a_i1, a_pos * a_i0.w);
  v_n = qrot(a_i1, a_normal);
  v_col = a_i2.rgb;
  v_hot = a_i2.a;
  v_lp = a_pos * 4.0 + a_i0.w * 37.0;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

export const SHARD_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_n;
in vec3 v_col;
in vec3 v_lp;
in float v_hot;
in float v_logz;
void main() {
  float speck = hash13(floor(v_lp * 6.0));
  float soot = smoothstep(0.35, 0.85, vnoise3(v_lp * 1.7));
  vec3 alb = v_col * (0.8 + 0.2 * speck);
  alb = mix(alb, vec3(0.025, 0.022, 0.02), soot * 0.75);
  float heat = clamp(v_hot, 0.0, 1.0) * (0.55 + 0.45 * vnoise3(v_lp * 3.1));
  alb = mix(alb, vec3(1.0, 0.33, 0.07), heat);
  float metal = 0.55 * (1.0 - soot);
  writeGBuffer(alb, normalize(v_n), mix(0.45, 0.85, soot), metal, 1.0, heat * 0.45, MAT_DEFAULT);
  gl_FragDepth = logDepth(v_logz);
}`;

export const SHARD_SHADOW_VS = /* glsl */ `
layout(location = 0) in vec3 a_pos;
layout(location = 4) in vec4 a_i0;
layout(location = 5) in vec4 a_i1;
uniform mat4 u_shadowViewProj;
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  vec3 rel = a_i0.xyz + qrot(a_i1, a_pos * a_i0.w);
  gl_Position = u_shadowViewProj * vec4(rel, 1.0);
}`;

export const SHARD_SHADOW_FS = /* glsl */ `
void main() {}`;

/**
 * Ground decals (scorch / gouge), additive ground glow and the fireball flash billboard, one draw.
 * a_x: x = opacity / intensity, y = ember glow (scorch) or billboard size (flash), z = kind (0 scorch, 1 gouge, 2 glow, 3 flash), w = noise seed.
 */
export const DECAL_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 a_pos;
layout(location = 2) in vec2 a_uv;
layout(location = 4) in vec4 a_x;
out vec2 v_uv;
out vec4 v_x;
out float v_dist;
out float v_logz;
void main() {
  vec3 rel = a_pos;
  if (a_x.z > 2.5) {
    vec3 right = vec3(u_view[0][0], u_view[1][0], u_view[2][0]);
    vec3 up = vec3(u_view[0][1], u_view[1][1], u_view[2][1]);
    float dc = length(rel);
    rel -= rel / max(dc, 1e-3) * min(a_x.y, dc * 0.5);
    rel += (right * a_uv.x + up * a_uv.y) * a_x.y;
  }
  float d = length(rel);
  v_dist = d;
  if (a_x.z < 2.5) {
    // lift towards the camera so the decal sits on the (possibly coarser) terrain mesh
    rel *= max(0.0, 1.0 - (0.3 + d * 0.004) / max(d, 1.0));
  }
  v_uv = a_uv;
  v_x = a_x;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

export const DECAL_FS = /* glsl */ `
#include <frame>
#include <noise>
in vec2 v_uv;
in vec4 v_x;
in float v_dist;
in float v_logz;
uniform vec3 u_glowColor;
out vec4 o_color;
void main() {
  float kind = v_x.z;
  vec4 c = vec4(0.0);
  vec3 light = (u_sunColor.rgb * max(u_sunDir.y, 0.0) + u_ambientSky.rgb) / PI;
  if (kind < 0.5) {
    float r = length(v_uv);
    float n = fbm(v_uv * 2.7 + vec2(v_x.w));
    float a = (1.0 - smoothstep(0.3, 1.0, r + (n - 0.5) * 0.6)) * v_x.x;
    vec3 col = vec3(0.012, 0.011, 0.01) * light;
    c = vec4(col * a, a * 0.93);
    float ember = v_x.y * (1.0 - smoothstep(0.0, 0.55, r)) * smoothstep(0.55, 0.85, vnoise(v_uv * 9.0 + vec2(u_time.x * 0.25, v_x.w)));
    c.rgb += vec3(1.0, 0.3, 0.05) * ember * 6.0;
  } else if (kind < 1.5) {
    float s = abs(v_uv.y);
    float n = vnoise(vec2(v_uv.x * 1.3, v_uv.y * 3.0) + vec2(v_x.w));
    float a = (1.0 - smoothstep(0.4, 1.0, s + (n - 0.5) * 0.5)) * v_x.x;
    vec3 col = vec3(0.07, 0.055, 0.04) * light;
    c = vec4(col * a, a * 0.85);
  } else if (kind < 2.5) {
    float r = length(v_uv);
    float f = clamp(1.0 - r, 0.0, 1.0);
    f = f * f * (3.0 - 2.0 * f);
    // fake local illumination: subtle in daylight, dominant at night
    float night = 1.0 - 0.7 * clamp(u_sunColor.w, 0.0, 1.0);
    // near fade: the glow decal is drawn right over the ground, close to the camera it must not wash out the view
    float nearK = smoothstep(6.0, 40.0, v_dist);
    c = vec4(u_glowColor * (min(v_x.x, 14.0) * f * f * night * nearK), 0.0);
  } else {
    float r = length(v_uv);
    float f = exp(-r * r * 3.5) * (1.0 - smoothstep(0.8, 1.0, r));
    float nearK = smoothstep(10.0, 60.0, v_dist);
    c = vec4(vec3(1.0, 0.72, 0.42) * (min(v_x.x, 90.0) * f * nearK), 0.0);
  }
  float fog = exp(-v_dist * 3.0 / max(u_weather.y, 50.0));
  o_color = c * fog;
  gl_FragDepth = logDepth(v_logz);
}`;
