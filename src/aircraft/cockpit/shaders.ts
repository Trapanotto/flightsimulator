// GLSL ES 3.00 sources for the cockpit renderer (`Program` prepends #version + precision).
// Geometry is in body coordinates; bones are body-space affine matrices (3 row vec4s each) applied first,
// then u_model (body -> camera-relative world).
import { EMISSION_GLSL } from '../render/emission';

export const MAX_COCKPIT_BONES = 64;

const ATTRIBS = /* glsl */ `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec3 a_col;
layout(location = 4) in vec4 a_mat;
layout(location = 5) in float a_part;
`;

const BONES = /* glsl */ `
uniform vec4 u_bones[MAX_BONES * 3];
vec3 boneXf(int i, vec3 p) {
  vec4 p4 = vec4(p, 1.0);
  return vec3(dot(u_bones[i * 3], p4), dot(u_bones[i * 3 + 1], p4), dot(u_bones[i * 3 + 2], p4));
}
vec3 boneDir(int i, vec3 n) {
  return vec3(dot(u_bones[i * 3].xyz, n), dot(u_bones[i * 3 + 1].xyz, n), dot(u_bones[i * 3 + 2].xyz, n));
}
`;

/** Shared vertex shader (G-buffer, glass, HUD). */
export const COCKPIT_VS = /* glsl */ `
#include <frame>
${ATTRIBS}
${BONES}
uniform mat4 u_model;
out vec3 v_rel;
out vec3 v_body;
out vec3 v_bodyN;
out vec2 v_uv;
out vec3 v_col;
out vec4 v_mat;
out float v_logz;
void main() {
  int bi = int(a_part + 0.5);
  vec3 body = boneXf(bi, a_pos);
  vec3 rel = (u_model * vec4(body, 1.0)).xyz;
  v_rel = rel;
  v_body = body;
  v_bodyN = boneDir(bi, a_nrm);
  v_uv = a_uv;
  v_col = a_col;
  v_mat = a_mat;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

/** Opaque cockpit surfaces into the G-buffer. */
export const COCKPIT_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_rel;
in vec3 v_body;
in vec3 v_bodyN;
in vec2 v_uv;
in vec3 v_col;
in vec4 v_mat;
in float v_logz;
uniform mat4 u_model;
uniform sampler2D u_static;
uniform sampler2D u_display;
uniform vec4 u_ao;        // floor y, sill y, panel z (front), cockpit half width
uniform vec4 u_aoPlane;   // main instrument panel plane (body): unit normal towards the pilot, d = dot(n, p); |n| = 0 disables
uniform vec4 u_light;     // x backlight 0..1, y flood 0..1, z display white radiance, w crackle strength
uniform vec4 u_light2;    // x lit lamp-legend radiance, y backlit legend radiance (at backlight 1), z flood irradiance (at flood 1)
uniform vec3 u_backColor; // integral (legend) lighting colour
uniform vec3 u_floodColor;
uniform vec4 u_flood[4];  // body position xyz, reach (m)
uniform int u_floodCount;
${EMISSION_GLSL}

// value noise with its analytic gradient (cubic Hermite): xyz gradient, w value. Band-limited bump mapping from the
// analytic gradient instead of dFdx/dFdy of a noise height (which is quantised per 2x2 quad and aliases into
// sparkling pixel noise on fine grain).
vec4 noiseGrad(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  vec3 u = f * f * (3.0 - 2.0 * f);
  vec3 du = 6.0 * f * (1.0 - f);
  float a = hash13(i);
  float b = hash13(i + vec3(1.0, 0.0, 0.0));
  float c = hash13(i + vec3(0.0, 1.0, 0.0));
  float d = hash13(i + vec3(1.0, 1.0, 0.0));
  float e = hash13(i + vec3(0.0, 0.0, 1.0));
  float g = hash13(i + vec3(1.0, 0.0, 1.0));
  float h = hash13(i + vec3(0.0, 1.0, 1.0));
  float k = hash13(i + vec3(1.0, 1.0, 1.0));
  float k1 = b - a, k2 = c - a, k3 = e - a, k4 = a - b - c + d, k5 = a - c - e + h, k6 = a - b - e + g, k7 = -a + b + c - d + e - g - h + k;
  float v = a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z;
  vec3 gr = du * vec3(k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
                      k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
                      k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y);
  return vec4(gr, v);
}

void main() {
  float mode = v_mat.w;
  float family = floor(mode + 0.01);
  bool crackle = fract(mode + 0.01) > 0.25;
  // ---- all derivative-based work in uniform control flow
  vec2 duvx = dFdx(v_uv);
  vec2 duvy = dFdy(v_uv);
  vec4 ts = textureGrad(u_static, v_uv, duvx, duvy);
  vec4 td = textureGrad(u_display, v_uv, duvx, duvy);
  vec3 N0 = normalize(v_bodyN);
  if (!gl_FrontFacing) N0 = -N0;
  vec3 dpx = dFdx(v_body);
  vec3 dpy = dFdy(v_body);
  vec3 dnx = dFdx(N0);
  vec3 dny = dFdy(N0);
  float pix = max(max(length(dpx), length(dpy)), 1e-6);   // metres per pixel
  // curvature (1/m) of smooth-shaded geometry: bevels, knob rims, lever ends
  float curv = (length(dnx) + length(dny)) / pix;
  vec3 N = N0;

  vec3 albedo = v_col;
  float rough = v_mat.x;
  float metal = v_mat.y;
  float emis = 0.0;
  float matId = MAT_DEFAULT;
  float legend = 0.0;
  bool textured = family > 1.5;
  if (family > 1.5 && family < 2.5) {
    // static atlas: cut-outs, opaque faces, backlit legends
    if (ts.a < 0.3) discard;
    albedo = ts.rgb * v_col;
    legend = smoothstep(0.75, 0.95, ts.a);
  } else if (family > 2.5 && family < 3.5) {
    // emissive display (unlit): radiance = texture · display white level
    albedo = td.rgb;
    emis = 1.0;
    matId = MAT_UNLIT;
  } else if (family > 3.5 && family < 4.5) {
    // mechanical counter / printed display: lit surface with integral lighting at night
    albedo = td.rgb;
    legend = 0.6;
  } else if (family > 4.5) {
    // lamp lens / annunciator: legend colour emits when lit
    float lum = dot(td.rgb, vec3(0.2126, 0.7152, 0.0722));
    albedo = td.rgb * 0.85 + 0.02;
    emis = lum;
  }

  // ---- surface micro structure: crackle (wrinkle) finish / plastic grain, faded per octave before it can alias
  bool dielectric = metal < 0.5 && matId != MAT_UNLIT && family < 2.5;
  float bump = crackle ? 3.5 * u_light.w : (dielectric && !textured ? 1.1 : 0.0);
  if (bump > 0.0) {
    const float F1 = 230.0;
    const float F2 = 560.0;
    float w1 = 1.0 - smoothstep(0.18, 0.4, F1 * pix);
    float w2 = 1.0 - smoothstep(0.18, 0.4, F2 * pix);
    vec3 gsum = vec3(0.0);
    if (w1 > 0.0) gsum += noiseGrad(v_body * F1).xyz * (F1 * 6.0e-5 * w1);
    if (w2 > 0.0) gsum += noiseGrad(v_body * F2 + 7.31).xyz * (F2 * 2.5e-5 * w2);
    vec3 gt = gsum - dot(gsum, N) * N;
    N = normalize(N - gt * bump);
  }
  // low-frequency roughness / tone variation (never aliases): finger marks, uneven sheen, slight discolouration
  {
    float rn = vnoise3(v_body * 23.0) * 0.6 + vnoise3(v_body * 61.0 + 3.1) * 0.4;
    float rv = crackle ? 0.16 : (textured ? 0.06 : 0.1);
    rough = clamp(rough + (rn - 0.5) * rv, 0.05, 1.0);
    if (dielectric && !textured) albedo *= 0.94 + 0.12 * vnoise3(v_body * 9.0 + 1.7);
  }
  // ---- edge wear on bevels / rims: paint and plastic rub through to a lighter, smoother layer; metal polishes
  if (family < 1.5) {
    // only tight bevels / rims (radius below ~1 cm): the derivative curvature of gently curved trim (tubes, pillar
    // covers) is quantised per pixel quad and would speckle
    float edge = smoothstep(90.0, 220.0, curv) * (1.0 - smoothstep(0.004, 0.012, pix));
    float mask = smoothstep(0.35, 0.7, vnoise3(v_body * 140.0));
    float wearK = edge * mask;
    if (metal > 0.5) { rough = mix(rough, rough * 0.45, wearK); albedo *= 1.0 + 0.25 * wearK; }
    else { albedo = mix(albedo, albedo * 1.6 + vec3(0.035), wearK * 0.6); rough = mix(rough, 0.32, wearK * 0.6); }
  }
  // analytic ambient occlusion: dark footwell, deep under the glare shield, near the side walls
  float ao = mix(0.35, 1.0, smoothstep(u_ao.x, u_ao.y + 0.05, v_body.y));
  ao *= mix(0.55, 1.0, smoothstep(u_ao.z - 0.05, u_ao.z + 0.25, v_body.z) * 0.6 + smoothstep(u_ao.y, u_ao.y + 0.25, v_body.y) * 0.4);
  ao *= mix(0.75, 1.0, smoothstep(0.0, 0.08, u_ao.w - abs(v_body.x)));
  // instrument panel: cavities behind the face (gauge cans, recessed displays) and contact shadow just in front
  if (dot(u_aoPlane.xyz, u_aoPlane.xyz) > 0.5) {
    float depth = dot(u_aoPlane.xyz, v_body) - u_aoPlane.w;
    ao *= mix(0.5, 1.0, smoothstep(-0.03, -0.001, depth));
    if (depth > 0.0015) ao *= mix(0.8, 1.0, smoothstep(0.0015, 0.03, depth));
  }
  // ---- emitted light (physical levels, see emission.ts PHOTOMETRY). Only displays, lamp legends, the integral
  // backlighting of panel legends and the dimmable flood lights emit; every other interior material is lit only.
  vec3 Le = vec3(0.0);
  if (matId == MAT_UNLIT) Le = albedo * u_light.z;                 // display
  else if (emis > 0.0) Le = albedo * emis * u_light2.x;            // annunciator / lamp legend (lit segments)
  // integral backlighting of legends (albedo tinted towards the lamp colour)
  float bl = legend * u_light.x;
  albedo = mix(albedo, u_backColor, bl * 0.85);
  Le += u_backColor * (bl * u_light2.y);
  // flood lights: lambertian irradiance from the lamp positions (warm, weak)
  float floodE = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= u_floodCount) break;
    vec3 L = u_flood[i].xyz - v_body;
    float d = length(L);
    float att = clamp(1.0 - d / u_flood[i].w, 0.0, 1.0);
    floodE += max(dot(N, L / max(d, 1e-4)), 0.0) * att * att;
  }
  if (matId != MAT_UNLIT) Le += albedo * u_floodColor * (floodE * u_light.y * u_light2.z / PI) * (1.0 - 0.5 * metal);
  // 8-bit G-buffer emission: whole steps + exact remainder carried in the albedo (no temporal dither / crawling)
  vec3 ambR = matId == MAT_UNLIT ? vec3(0.0) : u_ambientSky.rgb / PI * ao * (1.0 - metal);
  emis = encodeEmission(albedo, Le, ambR);
  vec3 nW = normalize(mat3(u_model) * N);
  writeGBuffer(albedo, nW, rough, metal, ao, emis, matId);
  gl_FragDepth = logDepth(v_logz);
}`;

/** Gauge/display cover glass, drawn in the transparent pass. */
export const COCKPIT_GLASS_FS = /* glsl */ `
#include <frame>
#include <noise>
in vec3 v_rel;
in vec3 v_body;
in vec3 v_bodyN;
in vec2 v_uv;
in vec3 v_col;
in vec4 v_mat;
in float v_logz;
uniform mat4 u_model;
uniform vec4 u_glass; // x ambient scale (cockpit shading), y night, z,w unused
out vec4 o_color;
void main() {
  vec3 V = normalize(-v_rel);
  vec3 N = normalize(mat3(u_model) * v_bodyN);
  if (dot(N, V) < 0.0) N = -N;
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float F = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N);
  // the cockpit interior is dim: reflect a darkened sky plus a sun glint
  vec3 env = u_ambientSky.rgb / PI * (0.25 + 0.35 * clamp(R.y, 0.0, 1.0)) * u_glass.x;
  float spec = pow(max(dot(R, u_sunDir.xyz), 0.0), 600.0) * 30.0;
  // fine scratches + dust catch the light
  float scr = smoothstep(0.82, 0.95, vnoise3(v_body * vec3(4000.0, 60.0, 4000.0))) * 0.5 + smoothstep(0.7, 0.9, fbm3(v_body * 300.0)) * 0.5;
  float sunFacing = clamp(dot(N, u_sunDir.xyz), 0.0, 1.0);
  vec3 col = env * F + u_sunColor.rgb * (spec * F + scr * 0.004 * sunFacing);
  float a = clamp(0.02 + F * 0.6, 0.0, 1.0);
  o_color = vec4(col, a * 0.5);
  gl_FragDepth = logDepth(v_logz);
}`;

/**
 * Collimated HUD: the combiner mesh is drawn in the transparent pass; each fragment looks up the symbology
 * texture by its view direction in body axes (gnomonic projection), so symbols appear at infinity.
 */
export const HUD_FS = /* glsl */ `
#include <frame>
in vec3 v_rel;
in vec3 v_body;
in vec3 v_bodyN;
in vec2 v_uv;
in vec3 v_col;
in vec4 v_mat;
in float v_logz;
uniform sampler2D u_hud;
uniform vec3 u_camBody;  // camera position in body coordinates
uniform vec4 u_hudP;     // x tan(half field), y depression (rad), z brightness, w combiner tint alpha
uniform vec3 u_hudTint;
out vec4 o_color;
void main() {
  vec3 d = normalize(v_body - u_camBody);
  float c = cos(u_hudP.y);
  float s = sin(u_hudP.y);
  float y = d.y * c - d.z * s;
  float z = d.y * s + d.z * c;
  float f = -z;
  vec4 sym = vec4(0.0);
  if (f > 1e-3) {
    vec2 t = vec2(d.x, y) / f;
    vec2 uv = vec2(0.5 + t.x / (2.0 * u_hudP.x), 0.5 - t.y / (2.0 * u_hudP.x));
    if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) {
      // explicit LOD (non-uniform control flow); the coarser mip adds the slight bloom of a real HUD so thin strokes
      // keep their weight against a bright background instead of thinning to a pale hairline
      vec4 s0 = textureLod(u_hud, uv, 0.0);
      vec4 s1 = textureLod(u_hud, uv, 1.5);
      sym = vec4(max(s0.rgb * s0.a, s1.rgb * s1.a * 0.55), 1.0);
    }
  }
  vec3 add = sym.rgb * u_hudP.z;
  // faint combiner tint (premultiplied) + additive symbology
  // the combiner tint is a reflection of the surroundings, not a light: it follows the ambient level
  o_color = vec4(u_hudTint * u_hudP.w * (u_ambientSky.g / PI) + add, u_hudP.w);
  gl_FragDepth = logDepth(v_logz);
}`;

/** Shadow caster (depth only, cascade 0). */
export const COCKPIT_SHADOW_VS = /* glsl */ `
${ATTRIBS}
${BONES}
uniform mat4 u_model;
uniform mat4 u_shadowViewProj;
void main() {
  int bi = int(a_part + 0.5);
  gl_Position = u_shadowViewProj * (u_model * vec4(boneXf(bi, a_pos), 1.0));
}`;
export const COCKPIT_SHADOW_FS = /* glsl */ `
void main() {}`;
