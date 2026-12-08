// GLSL ES 3.00 for the skinned player character (G-buffer + shadow caster).
// Vertex layout (see skinBuilder.ts): loc0 pos, loc1 normal, loc3 colour, loc4 skin (boneA, boneB, weightB, flags),
// loc5 material (roughness, metallic, ao, kind). Linear blend skinning with 15 bones.

export const BONE_COUNT = 15;

const ATTRIBS = /* glsl */ `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 3) in vec3 a_col;
layout(location = 4) in vec4 a_skin;
layout(location = 5) in vec4 a_mat;
uniform mat4 u_model;
uniform mat4 u_bones[${BONE_COUNT}];
uniform vec4 u_opt; // x = rig visible, y = head hidden (first person)
`;

const SKIN = /* glsl */ `
bool hiddenVertex() {
  float fl = a_skin.w;
  if (fl > 0.5 && fl < 1.5 && u_opt.x < 0.5) return true;
  if (fl > 1.5 && u_opt.y > 0.5) return true;
  return false;
}
void skinVertex(out vec3 outPos, out vec3 outNrm) {
  int i0 = int(a_skin.x + 0.5);
  int i1 = int(a_skin.y + 0.5);
  float wb = a_skin.z;
  mat4 m = u_bones[i0] * (1.0 - wb) + u_bones[i1] * wb;
  outPos = (m * vec4(a_pos, 1.0)).xyz;
  outNrm = mat3(m) * a_nrm;
}
`;

export const CHARACTER_VS = /* glsl */ `
#include <frame>
${ATTRIBS}
${SKIN}
out vec3 v_nrm;
out vec3 v_col;
out vec4 v_mat;
out vec3 v_rest;
out float v_logz;
void main() {
  v_nrm = vec3(0.0, 1.0, 0.0);
  v_col = a_col;
  v_mat = a_mat;
  v_rest = a_pos;
  v_logz = 1.0;
  if (hiddenVertex()) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec3 lp, ln;
  skinVertex(lp, ln);
  vec3 rel = (u_model * vec4(lp, 1.0)).xyz;
  v_nrm = normalize(mat3(u_model) * ln);
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

/** Material kinds: 0 cloth, 1 leather, 2 shell, 3 metal, 4 visor, 5 skin, 6 webbing, 7 hair, 8 rubber, 9 glass. */
export const CHARACTER_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_nrm;
in vec3 v_col;
in vec4 v_mat;
in vec3 v_rest;
in float v_logz;
void main() {
  vec3 n = normalize(v_nrm);
  if (!gl_FrontFacing) n = -n;
  float kind = v_mat.w;
  vec3 col = v_col;
  float rough = v_mat.x;
  float metal = v_mat.y;
  float ao = v_mat.z;
  float matId = MAT_DEFAULT;
  vec3 rp = v_rest;
  // fade fine surface detail out where it would alias (footprint of one pixel in rest space)
  float foot = max(fwidth(rp.x) + fwidth(rp.y) + fwidth(rp.z), 1e-5);
  float fine = clamp(1.0 - foot * 160.0, 0.0, 1.0);
  float mid = clamp(1.0 - foot * 30.0, 0.0, 1.0);
  float mott = vnoise3(rp * vec3(14.0, 8.0, 14.0));
  if (kind < 0.5) {
    // cloth: weave, mottling, wear
    float weave = 0.5 + 0.5 * sin(rp.x * 780.0 + rp.z * 780.0) * sin(rp.y * 820.0);
    float grain = vnoise3(rp * 190.0);
    col *= 0.9 + 0.2 * mott;
    col *= mix(1.0, 0.93 + 0.1 * weave + 0.06 * (grain - 0.5), fine);
    rough = clamp(rough + 0.06 * (grain - 0.5) * fine, 0.0, 1.0);
    // soft creases near elbows and knees (rest-pose heights)
    float crease = vnoise3(rp * vec3(55.0, 9.0, 55.0));
    float nearJoint = max(1.0 - smoothstep(0.0, 0.07, abs(rp.y - 0.22)), 1.0 - smoothstep(0.0, 0.08, abs(rp.y + 0.46)));
    col *= 1.0 - 0.18 * nearJoint * crease * mid;
    n = normalize(n + 0.05 * fine * (vec3(grain, vnoise3(rp * 190.0 + 7.3), vnoise3(rp * 190.0 + 13.1)) - 0.5));
  } else if (kind < 1.5) {
    // leather: pebbled grain, sheen on ridges
    float g = vnoise3(rp * 260.0);
    col *= 0.85 + 0.3 * mott;
    col *= mix(1.0, 0.9 + 0.2 * g, fine);
    rough = clamp(rough - 0.12 * g * fine, 0.2, 1.0);
    n = normalize(n + 0.07 * fine * (vec3(g, vnoise3(rp * 260.0 + 3.1), vnoise3(rp * 260.0 + 9.7)) - 0.5));
  } else if (kind < 2.5) {
    // painted hard shell: clear-coat, faint speckle
    col *= 0.94 + 0.08 * vnoise3(rp * 120.0) * fine;
    matId = MAT_AIRCRAFT;
  } else if (kind < 3.5) {
    // metal: brushed
    float br = vnoise3(vec3(rp.x * 400.0, rp.y * 30.0, rp.z * 400.0));
    col *= 0.9 + 0.2 * br * fine;
    rough = clamp(rough + 0.1 * (br - 0.5) * fine, 0.1, 1.0);
  } else if (kind < 4.5) {
    // visor: dark mirrored coating with a gradient and edge tint
    float k = clamp((rp.y - 0.7) / 0.12, 0.0, 1.0);
    col *= mix(1.3, 0.55, k);
    matId = MAT_GLASS;
  } else if (kind < 5.5) {
    // skin: subtle colour variation, slightly redder at thin / exposed parts
    float v = vnoise3(rp * vec3(40.0, 40.0, 40.0));
    col *= 0.94 + 0.12 * v * mid;
    col = mix(col, col * vec3(1.12, 0.92, 0.9), smoothstep(0.7, 0.9, rp.y) * 0.5);
  } else if (kind < 6.5) {
    // webbing: herringbone-like ribs
    float rib = 0.5 + 0.5 * sin((rp.x + rp.y) * 1100.0) * sin((rp.z - rp.y) * 900.0);
    col *= mix(1.0, 0.8 + 0.3 * rib, fine);
    rough = 0.9;
  } else if (kind < 7.5) {
    // hair: strand streaks
    float st = vnoise3(vec3(rp.x * 260.0, rp.y * 40.0, rp.z * 260.0));
    col *= 0.7 + 0.6 * st;
    rough = 0.55 + 0.2 * st;
  } else if (kind < 8.5) {
    // rubber
    col *= 0.9 + 0.2 * mott;
  } else {
    // eye / glass bead
    matId = MAT_GLASS;
  }
  gl_FragDepth = logDepth(v_logz);
  writeGBuffer(col, n, rough, metal, ao, 0.0, matId);
}`;

export const CHARACTER_SHADOW_VS = /* glsl */ `
${ATTRIBS}
${SKIN}
uniform mat4 u_shadowViewProj;
void main() {
  if (hiddenVertex()) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec3 lp, ln;
  skinVertex(lp, ln);
  gl_Position = u_shadowViewProj * vec4((u_model * vec4(lp, 1.0)).xyz, 1.0);
}`;

export const CHARACTER_SHADOW_FS = /* glsl */ `
void main() {}`;
