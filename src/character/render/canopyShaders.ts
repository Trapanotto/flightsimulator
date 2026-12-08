// GLSL ES 3.00 for the parachute canopy, lines and slider (G-buffer + shadow casters).
// Attribute layout: see canopyMesh.ts (CANOPY_VERTEX_FLOATS = 22).

const ATTRIBS = /* glsl */ `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec4 a_misc;      // kind, side (-1/1), chord fraction, span param (cloth) or ±width (lines)
layout(location = 3) in vec3 a_col;
layout(location = 4) in vec3 a_packed;
layout(location = 5) in vec3 a_other;
layout(location = 6) in vec3 a_otherPacked;
`;

/**
 * u_state: x = inflation 0..1, y = line stretch 0..1 (bag → full length), z = collapse 0..1, w = time (s)
 * u_brake: x = left toggle, y = right toggle, z = ground height below the frame origin (m, negative), w = sink below ground/water (m)
 */
const DEFORM = /* glsl */ `
uniform mat4 u_model;
uniform vec4 u_state;
uniform vec4 u_brake;
vec3 deformPoint(vec3 inflated, vec3 pk, float kind, float side, float chordFrac) {
  float infl = smoothstep(0.0, 1.0, u_state.x);
  vec3 p = mix(pk, inflated, infl);
  // trailing-edge brake deflection (cloth + canopy ends of the lines)
  float br = side < 0.0 ? u_brake.x : u_brake.y;
  float te = clamp((chordFrac - 0.55) / 0.45, 0.0, 1.0) * step(2.0, p.y);
  p.y -= te * te * br * 0.75;
  p.z -= te * te * br * 0.2;
  // breathing / flutter of the cloth (stronger while inflating)
  if (kind < 1.5) {
    float flutter = 0.025 + 0.08 * (1.0 - infl) * step(0.01, u_state.x);
    float w = sin(u_state.w * 3.1 + p.x * 1.7 + p.z * 2.3) * 0.6 + sin(u_state.w * 5.3 - p.x * 2.9) * 0.4;
    p += a_nrm * (w * flutter * (1.0 - u_state.z));
  }
  // line stretch: everything starts in the deployment bag on the jumper's back
  vec3 bag = vec3(0.0, 0.25, 0.18) + p * 0.035;
  p = mix(bag, p, smoothstep(0.0, 1.0, u_state.y));
  // collapse onto the ground behind the jumper; high parts fall last
  float k = clamp(u_state.z * 1.6 - clamp(p.y / 7.0, 0.0, 1.0) * 0.6, 0.0, 1.0);
  vec3 flat_ = vec3(p.x * 0.95, u_brake.z + 0.05 + 0.04 * sin(p.x * 3.0 + p.z * 2.0) - u_brake.w, 0.8 + max(p.y, 0.0) * 0.8 + p.z * 0.25);
  return mix(p, flat_, k * k * (3.0 - 2.0 * k));
}
`;

export const CANOPY_VS = /* glsl */ `
#include <frame>
${ATTRIBS}
${DEFORM}
out vec3 v_nrm;
out vec3 v_col;
out vec4 v_misc;
out float v_logz;
out float v_cov;
void main() {
  float kind = a_misc.x;
  v_cov = 1.0;
  vec3 p = deformPoint(a_pos, a_packed, kind, a_misc.y, a_misc.z);
  vec3 rel = (u_model * vec4(p, 1.0)).xyz;
  vec3 n;
  if (kind > 2.5 && kind < 3.5) {
    // line ribbon: expand sideways, perpendicular to the line and the view ray, at least ~1 px wide
    vec3 q = deformPoint(a_other, a_otherPacked, kind, a_misc.y, a_misc.z);
    vec3 relQ = (u_model * vec4(q, 1.0)).xyz;
    vec3 dir = relQ - rel;
    float dl = length(dir);
    dir = dl > 1e-5 ? dir / dl : vec3(0.0, 1.0, 0.0);
    vec3 toCam = -rel;
    float dist = max(length(toCam), 0.01);
    vec3 sideV = cross(dir, toCam / dist);
    float sl = length(sideV);
    sideV = sl > 1e-5 ? sideV / sl : vec3(1.0, 0.0, 0.0);
    float px = 2.0 * dist * u_projParams.y * u_viewport.w;
    // true width (mm for the lines), but never thinner than ~1 px on screen so the lines stay visible at any range
    float halfW = max(abs(a_misc.w), px * 0.5);
    v_cov = 1.0;
    rel += sideV * halfW * sign(a_misc.w);
    n = toCam / dist;
  } else {
    float k = clamp(u_state.z * 1.6 - 0.3, 0.0, 1.0);
    vec3 ln = normalize(mix(a_nrm, vec3(0.0, 1.0, 0.0), k));
    n = normalize(mat3(u_model) * ln);
  }
  vec3 crel = applyCurvature(rel);
  gl_Position = u_viewProj * vec4(crel, 1.0);
  v_logz = logDepthVarying(gl_Position);
  v_nrm = n;
  v_col = a_col;
  v_misc = vec4(kind, a_misc.y, a_misc.z, a_misc.w);
}`;

export const CANOPY_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
in vec3 v_nrm;
in vec3 v_col;
in vec4 v_misc;
in float v_logz;
in float v_cov;
void main() {
  vec3 n = normalize(v_nrm);
  float kind = v_misc.x;
  if (!gl_FrontFacing && kind < 2.5) n = -n;
  vec3 col = v_col;
  float rough = 0.78;
  float emis = 0.0;
  if (kind < 1.5) {
    // nylon ripstop: fine weave plus a coarser reinforcing grid, panel seams between the cells, puffy cell shading
    vec2 w = vec2(v_misc.w * 4.5 * 60.0, v_misc.z * 70.0);
    float weave = 0.93 + 0.07 * sin(w.x * 6.2831) * sin(w.y * 6.2831);
    vec2 g = fract(vec2(v_misc.w * 4.5 * 6.0, v_misc.z * 14.0));
    float rip = 1.0 - 0.07 * (step(g.x, 0.06) + step(g.y, 0.06));
    float seam = abs(fract(v_misc.w * 4.5 + 0.5) - 0.5);
    float seamK = smoothstep(0.0, 0.06, seam);
    col *= weave * rip * (0.62 + 0.38 * seamK);
    rough = 0.62;
    // Swiss cross on the centre cell's top skin
    if (kind < 0.5) {
      float u = v_misc.w * 4.5;
      float c = (v_misc.z - 0.45) * 2.2;
      float arm = 0.1, len = 0.32;
      float cross_ = max(step(abs(u), arm) * step(abs(c), len), step(abs(u), len) * step(abs(c), arm));
      col = mix(col, vec3(0.62, 0.62, 0.6), cross_ * step(abs(u), 0.5));
    } else {
      // sun shining through the lower skin
      emis = 0.1;
    }
  }
  if (kind > 2.5 && kind < 3.5) rough = 0.6;
  gl_FragDepth = logDepth(v_logz);
  writeGBuffer(col, n, rough, 0.0, 1.0, emis, MAT_DEFAULT);
}`;

/** Shadow casters: same deformation, cascade projection, no curvature / log depth. Lines are skipped (degenerate). */
export const CANOPY_SHADOW_VS = /* glsl */ `
${ATTRIBS}
${DEFORM}
uniform mat4 u_shadowViewProj;
void main() {
  vec3 p = deformPoint(a_pos, a_packed, a_misc.x, a_misc.y, a_misc.z);
  gl_Position = u_shadowViewProj * vec4((u_model * vec4(p, 1.0)).xyz, 1.0);
}`;

export const CANOPY_SHADOW_FS = /* glsl */ `
void main() {}`;
