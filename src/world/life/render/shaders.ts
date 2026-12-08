// GLSL for the life system: one instanced G-buffer program for all vehicle-like meshes (+ shadow variant) and
// one HDR light-sprite program (billboards with directional lobes, ground light pools, translucent discs).

/** Shared instanced vertex transform. Mesh vertex layout = aircraft/lib MeshBuilder (VERTEX_FLOATS = 16). */
const INSTANCE_COMMON = /* glsl */ `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 3) in vec3 a_col;
layout(location = 4) in vec4 a_mat;   // roughness, metallic, emissive 0..1, tint code
layout(location = 5) in float a_part; // animation part id
layout(location = 6) in vec4 i_pos;   // rel position xyz (m), uniform scale
layout(location = 7) in vec4 i_rot;   // orientation quaternion (model -> world)
layout(location = 8) in vec4 i_col;   // tint rgb (linear), animation phase (rad)
layout(location = 9) in vec4 i_par;   // lights factor 0..1, anim amplitude / flicker, anim rate (rad/s), spare

vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

// Part ids: 0 static, 1 flapping wings (rotate about the body's forward axis, mirrored by sign(x)),
// 2 rotor (spin about local +Y), 3 flicker-emissive (burner), 4 tail rotor (spin about local X through pivot y/z of the vertex hub).
vec3 animate(vec3 p, float part, out float emisMul) {
  emisMul = i_par.x;
  if (part > 0.5 && part < 1.5) {
    float ang = i_par.y * sin(i_col.w + u_time.x * i_par.z);
    float s = p.x < 0.0 ? -1.0 : 1.0;
    float a = s * ang;
    float c = cos(a), sn = sin(a);
    p.xy = vec2(p.x * c - p.y * sn, p.x * sn + p.y * c);
  } else if (part > 1.5 && part < 2.5) {
    float a = i_col.w + u_time.x * i_par.z;
    float c = cos(a), sn = sin(a);
    p.xz = vec2(p.x * c - p.z * sn, p.x * sn + p.z * c);
  } else if (part > 2.5 && part < 3.5) {
    emisMul = i_par.y;
  }
  return p;
}
`;

export const MESH_VS = /* glsl */ `
#include <frame>
${INSTANCE_COMMON}
out vec3 v_nrm;
out vec3 v_col;
out vec4 v_mat;
out vec3 v_rel;
out float v_logz;
void main() {
  float em;
  vec3 p = animate(a_pos, a_part, em) * i_pos.w;
  vec3 rel = i_pos.xyz + qrot(i_rot, p);
  v_rel = rel;
  v_nrm = qrot(i_rot, a_nrm);
  v_col = a_mat.w > 0.5 && a_mat.w < 2.5 ? a_col * i_col.rgb : a_col;
  v_mat = vec4(a_mat.xy, a_mat.z * em, a_mat.w);
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

export const MESH_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
const float EMIT_K = 0.8;               // radiance per unit albedo*emissive (engine units; 1 ≙ 909 cd/m2)
const float EMIT_GAIN = 64.0 / 255.0;   // radiance of albedo 1 at the emissive code 1/255
in vec3 v_nrm;
in vec3 v_col;
in vec4 v_mat;
in vec3 v_rel;
in float v_logz;
void main() {
  vec3 n = normalize(v_nrm);
  if (!gl_FrontFacing) n = -n;
  float code = v_mat.w;
  // Emission in cd/m2 scale: radiance = albedo * emissive * EMIT_K (lit window glass ≈ 60 cd/m2). Dim values go through the
  // G-buffer as albedo with a constant emissive code of 1/255 (8-bit emissive is too coarse down there).
  vec3 alb = v_col;
  float emis = v_mat.z;
  if (emis > 0.0) {
    vec3 rad = v_col * emis * EMIT_K;
    float m = max(rad.r, max(rad.g, rad.b));
    if (m < EMIT_GAIN) { alb = rad / EMIT_GAIN; emis = 1.0 / 255.0; } else { emis = emis * EMIT_K / 64.0; }
  }
  float mat = MAT_DEFAULT;
  if (code > 0.5 && code < 1.5) mat = MAT_AIRCRAFT;     // tinted clear-coat paint
  else if (code > 2.5 && code < 3.5) mat = MAT_GLASS;   // glazing
  writeGBuffer(alb, n, v_mat.x, v_mat.y, 1.0, emis, mat);
  gl_FragDepth = logDepth(v_logz);
}`;

export const MESH_SHADOW_VS = /* glsl */ `
#include <frame>
${INSTANCE_COMMON}
uniform mat4 u_shadowVP;
void main() {
  float em;
  vec3 p = animate(a_pos, a_part, em) * i_pos.w;
  vec3 rel = i_pos.xyz + qrot(i_rot, p);
  gl_Position = u_shadowVP * vec4(rel, 1.0);
}`;

export const MESH_SHADOW_FS = /* glsl */ `
void main() {}`;

/**
 * Light sprites. Per instance (16 floats):
 *  s0: position xyz (rel, or tile-local when u_origin is used), radius (m)
 *  s1: rgb radiance (or albedo for discs), min size px (discs: opacity)
 *  s2: direction xyz (unit; lobe axis / pool forward / disc normal), lobe exponent (0 = omni)
 *  s3: kind (0 billboard, 1 ground pool, 2 disc), switch threshold (visible when < u_switch), back fraction, flicker seed
 */
export const SPRITE_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec2 a_corner;
layout(location = 4) in vec4 s0;
layout(location = 5) in vec4 s1;
layout(location = 6) in vec4 s2;
layout(location = 7) in vec4 s3;
uniform vec3 u_origin;   // added to s0.xyz (tile origin - camera), 0 for dynamic sprites
uniform float u_switch;  // lights-on level 0..1 compared with s3.y
uniform float u_gain;    // global intensity multiplier
uniform float u_floor;   // lowest energy share of sub-pixel billboards (0.04 dynamic lights, ~0 street lamps)
out vec2 v_c;
out vec3 v_col;
out float v_kind;
out float v_alpha;
out vec3 v_rel;
out vec3 v_n;
out float v_logz;
void main() {
  vec3 rel = s0.xyz + u_origin;
  float dist = length(rel);
  float kind = s3.x;
  float on = step(s3.y, u_switch);
  v_kind = kind;
  v_c = a_corner;
  v_n = s2.xyz;
  v_alpha = 0.0;
  v_rel = rel;
  float fog = exp(-dist * 3.0 / max(u_weather.y, 1.0));
  vec4 clip;
  if (kind < 0.5) {
    // camera-facing billboard, pulled slightly towards the camera so it is not hidden by its own mesh
    vec3 p = rel - rel / max(dist, 1e-3) * min(0.6, dist * 0.3);
    clip = u_viewProj * vec4(applyCurvature(p), 1.0);
    float w = max(clip.w, 1e-3);
    float pxPerM = u_viewport.y / (2.0 * u_projParams.y * w);
    float physPx = s0.w * pxPerM;
    float px = max(physPx, s1.w);
    float energy = max(clamp((physPx * physPx) / (px * px), 0.0, 1.0), u_floor);
    float lobe = 1.0;
    if (s2.w > 0.0) {
      float d = max(dot(s2.xyz, -rel / max(dist, 1e-3)), 0.0);
      lobe = s3.z + (1.0 - s3.z) * pow(d, s2.w);
    }
    float flick = s3.w > 0.0 ? 0.75 + 0.25 * sin(u_time.x * (9.0 + s3.w * 7.0) + s3.w * 40.0) * sin(u_time.x * 13.7 + s3.w * 11.0) : 1.0;
    v_col = s1.rgb * energy * lobe * fog * on * flick * u_gain;
    clip.xy += a_corner * px * 2.0 * u_viewport.zw * clip.w;
    if (on < 0.5 || lobe * fog < 1e-4) clip = vec4(0.0, 0.0, -2.0, 1.0);
  } else {
    // flat quads: ground pool (horizontal, forward = s2.xz) or disc (normal = s2.xyz)
    vec3 f, r;
    if (kind < 1.5) {
      f = normalize(vec3(s2.x, 0.0, s2.z) + vec3(1e-5, 0.0, 0.0));
      r = vec3(-f.z, 0.0, f.x);
      float halfW = s2.w > 0.0 ? s2.w : 0.32; // optional width fraction in the lobe slot (headlight pools: default)
      float alongM = (a_corner.y * 0.5 + 0.5) * s0.w;
      vec3 p = rel + f * alongM + r * a_corner.x * s0.w * halfW + vec3(0.0, 0.15 + 0.004 * dist + s2.y * alongM, 0.0); // s2.y = ground slope along the spot; lift grows with distance (coarser terrain LODs)
      v_rel = p;
      clip = u_viewProj * vec4(applyCurvature(p), 1.0);
      v_col = s1.rgb * fog * on * u_gain;
      v_alpha = s3.z; // 0: headlight spot (dark behind the start), 1: symmetric spot
    } else {
      vec3 n = normalize(s2.xyz);
      vec3 t = abs(n.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      r = normalize(cross(t, n));
      f = cross(n, r);
      vec3 p = rel + (r * a_corner.x + f * a_corner.y) * s0.w;
      v_rel = p;
      clip = u_viewProj * vec4(applyCurvature(p), 1.0);
      v_col = s1.rgb;
      v_alpha = s1.w;
    }
  }
  gl_Position = clip;
  v_logz = logDepthVarying(clip);
}`;

export const SPRITE_FS = /* glsl */ `
#include <frame>
in vec2 v_c;
in vec3 v_col;
in float v_kind;
in float v_alpha;
in vec3 v_rel;
in vec3 v_n;
in float v_logz;
out vec4 o_color;
void main() {
  float r2 = dot(v_c, v_c);
  if (r2 > 1.0) discard;
  if (v_kind < 0.5) {
    float a = exp(-r2 * 7.0) * 0.7 + exp(-r2 * 50.0) * 1.8;
    o_color = vec4(v_col * a, 0.0);
  } else if (v_kind < 1.5) {
    // elongated pool: brightest a little ahead of the car, soft edges
    float along = v_c.y * 0.5 + 0.5;
    float a = (1.0 - r2) * (1.0 - r2) * mix(smoothstep(0.0, 0.25, along), 1.0, v_alpha);
    o_color = vec4(v_col * a, 0.0);
  } else {
    // translucent disc (rotor blur): lit by sun + sky, denser towards the rim
    vec3 n = normalize(v_n);
    vec3 V = normalize(-v_rel);
    if (dot(n, V) < 0.0) n = -n;
    float diff = max(dot(n, u_sunDir.xyz), 0.0) * 0.6 + 0.4;
    vec3 lit = v_col * (u_sunColor.rgb * diff + u_ambientSky.rgb) / PI;
    float dist = length(v_rel);
    float fog = exp(-dist * 3.0 / max(u_weather.y, 1.0));
    lit = mix(u_ambientSky.rgb / PI, lit, fog);
    float a = v_alpha * (0.55 + 0.45 * smoothstep(0.3, 0.95, sqrt(r2))) * (1.0 - smoothstep(0.93, 1.0, sqrt(r2)));
    o_color = vec4(lit * a, a);
  }
  gl_FragDepth = logDepth(v_logz);
}`;

/** Thin cables (GL_LINES), dark, slightly translucent, fogged. a_pos = rel position. */
export const LINE_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 a_pos;
out vec3 v_rel;
out float v_logz;
void main() {
  v_rel = a_pos;
  gl_Position = u_viewProj * vec4(applyCurvature(a_pos), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;
export const LINE_FS = /* glsl */ `
#include <frame>
in vec3 v_rel;
in float v_logz;
out vec4 o_color;
uniform vec4 u_lineColor; // rgb albedo, max opacity
void main() {
  float dist = length(v_rel);
  float fog = exp(-dist * 3.0 / max(u_weather.y, 1.0));
  vec3 lit = u_lineColor.rgb * (u_sunColor.rgb * 0.5 + u_ambientSky.rgb) / PI;
  lit = mix(u_ambientSky.rgb / PI, lit, fog);
  float a = u_lineColor.a * clamp(1.0 - dist / 3000.0, 0.0, 1.0);
  o_color = vec4(lit * a, a);
  gl_FragDepth = logDepth(v_logz);
}`;
