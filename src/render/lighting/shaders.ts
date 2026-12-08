// Fragment shaders of the lighting stage (all drawn with FULLSCREEN_VS).
import './chunks';
import { AIRGLOW_HORIZON, SKYGLOW_LOBES, SKYGLOW_RGB } from './skyglow';
import { MAX_LOCAL_LIGHTS } from './localLights';

const f = (x: number) => {
  const s = String(x);
  return /[.eE]/.test(s) ? s : s + '.0';
};
const v3 = (a: readonly number[]) => `vec3(${f(a[0])}, ${f(a[1])}, ${f(a[2])})`;

export const TRANSMITTANCE_FS = /* glsl */ `
#include <atmo_medium>
out vec4 o_color;
void main() {
  vec2 unit = (gl_FragCoord.xy - 0.5) / (ATM_TLUT_SIZE - 1.0);
  float H = sqrt(ATM_RT * ATM_RT - ATM_RG * ATM_RG);
  float rho = H * unit.y;
  float r = sqrt(rho * rho + ATM_RG * ATM_RG);
  float dMin = ATM_RT - r, dMax = rho + H;
  float d = dMin + unit.x * (dMax - dMin);
  float mu = d <= 0.0 ? 1.0 : (H * H - rho * rho - d * d) / (2.0 * r * d);
  mu = clamp(mu, -1.0, 1.0);
  float tMax = atmoDistToTop(r, mu);
  vec3 od = vec3(0.0);
  for (int i = 0; i < 40; i++) {
    float s0 = float(i) / 40.0, s1 = float(i + 1) / 40.0, sm = 0.5 * (s0 + s1);
    float t = tMax * sm * sm, dt = tMax * (s1 * s1 - s0 * s0);
    float h = sqrt(t * t + 2.0 * r * mu * t + r * r) - ATM_RG;
    vec3 sR, sM, ext;
    atmoMedium(h, sR, sM, ext);
    od += ext * dt;
  }
  o_color = vec4(exp(-od), 1.0);
}`;

// Hillaire 2020 multiple-scattering LUT: Psi_ms(r, mu_s) = L2 / (1 - f_ms), 64 directions x 20 steps.
export const MULTISCATTER_FS = /* glsl */ `
#include <atmo_medium>
out vec4 o_color;
void main() {
  vec2 unit = (gl_FragCoord.xy - 0.5) / 31.0;
  float muS = clamp(unit.x * 2.0 - 1.0, -1.0, 1.0);
  float r = clamp(ATM_RG + unit.y * (ATM_RT - ATM_RG), ATM_RG + 0.002, ATM_RT - 0.002);
  vec3 sunDir = vec3(0.0, muS, sqrt(max(1.0 - muS * muS, 0.0)));
  vec3 O = vec3(0.0, r, 0.0);
  vec3 lum = vec3(0.0), fms = vec3(0.0);
  const float ISO = 0.0795775; // 1 / (4 PI)
  for (int i = 0; i < 8; i++) {
    for (int j = 0; j < 8; j++) {
      float theta = 6.2831853 * (float(i) + 0.5) / 8.0;
      float phi = acos(1.0 - 2.0 * (float(j) + 0.5) / 8.0);
      vec3 dir = vec3(cos(theta) * sin(phi), cos(phi), sin(theta) * sin(phi));
      float mu = dir.y;
      float tG = atmoDistToGround(r, mu);
      float tMax = tG >= 0.0 ? tG : atmoDistToTop(r, mu);
      float dt = tMax / 20.0;
      vec3 T = vec3(1.0), L = vec3(0.0), F = vec3(0.0);
      for (int s = 0; s < 20; s++) {
        float t = (float(s) + 0.5) * dt;
        vec3 P = O + dir * t;
        float pr = length(P);
        float muSl = dot(P / pr, sunDir);
        vec3 sR, sM, ext;
        atmoMedium(pr - ATM_RG, sR, sM, ext);
        vec3 scat = sR + sM;
        vec3 Ts = atmoTransmittance(pr, muSl) * atmoPlanetShadow(pr, muSl);
        vec3 Tstep = exp(-ext * dt);
        vec3 inv = 1.0 / max(ext, vec3(1e-8));
        vec3 S = scat * Ts * ISO;
        L += T * (S - S * Tstep) * inv;
        F += T * (scat - scat * Tstep) * inv;
        T *= Tstep;
      }
      if (tG >= 0.0) {
        vec3 Pg = O + dir * tG;
        vec3 ug = normalize(Pg);
        float muG = dot(ug, sunDir);
        vec3 Tg = atmoTransmittance(ATM_RG + 0.001, muG) * atmoPlanetShadow(ATM_RG + 0.001, muG);
        L += T * Tg * clamp(muG, 0.0, 1.0) * (vec3(0.3) / PI);
      }
      lum += L;
      fms += F;
    }
  }
  lum /= 64.0;
  fms /= 64.0;
  vec3 psi = lum / max(vec3(1.0) - fms, vec3(1e-3));
  o_color = vec4(psi, 1.0);
}`;

// Sky-view LUT around the camera: absolute radiance (sun + moon), hazy ground below the horizon.
export const SKYVIEW_FS = /* glsl */ `
#include <atmo_ms>
out vec4 o_color;
uniform vec2 u_size;
uniform vec4 u_skyFloor; // rgb airglow radiance floor
uniform vec4 u_glowLobe[${SKYGLOW_LOBES}]; // city skyglow lobes: xy horizontal dir to the town (world x,z), z 1/(2 sigma^2), w amplitude (lum radiance at 45 deg)
uniform vec4 u_glow;     // x isotropic glow (lum radiance), y 1/theta0 (elevation e-folding)
// Airglow is brighter towards the horizon (van Rhijn: longer path through the ~90 km emission
// layer, partly eaten by extinction): shape normalised to keep the hemispherical irradiance.
float airglowShape(float mu) {
  float k = 1.0 - clamp(mu, 0.0, 1.0);
  return (1.0 + ${f(AIRGLOW_HORIZON)} * k * k * k) / (1.0 + ${f(AIRGLOW_HORIZON)} / 10.0);
}
// Artificial skyglow (skyglowRadiance() in skyglow.ts): warm domes over towns + zenith glow.
vec3 skyglow(vec3 dir) {
  if (u_glow.x <= 0.0 && u_glowLobe[0].w <= 0.0) return vec3(0.0);
  float el = asin(clamp(dir.y, 0.0, 1.0));
  float prof = exp((0.78539816 - el) * u_glow.y);
  float hl = length(dir.xz);
  vec2 h = hl > 1e-4 ? dir.xz / hl : vec2(1.0, 0.0);
  float L = u_glow.x;
  for (int i = 0; i < ${SKYGLOW_LOBES}; i++) {
    vec4 lb = u_glowLobe[i];
    if (lb.w <= 0.0) continue;
    float phi = acos(clamp(hl > 1e-4 ? dot(h, lb.xy) : 1.0, -1.0, 1.0));
    float gAvg = min(1.0, inversesqrt(2.0 * lb.z) * 0.39894228);
    float g = gAvg + (exp(-phi * phi * lb.z) - gAvg) * hl;
    L += lb.w * prof * g;
  }
  return L * ${v3(SKYGLOW_RGB)};
}
void main() {
  float vUnit = (gl_FragCoord.y - 0.5) / (u_size.y - 1.0);
  float zha = u_atmoSkyRef.w, beta = u_atmoSkyRef.z;
  float vza;
  if (vUnit < 0.5) {
    float c = 1.0 - 2.0 * vUnit;
    c = 1.0 - c * c;
    vza = zha * c;
  } else {
    float c = vUnit * 2.0 - 1.0;
    vza = zha + beta * c * c;
  }
  float az = (gl_FragCoord.x / u_size.x - 0.5) * 6.2831853;
  vec2 ref = u_atmoSkyRef.xy;
  vec2 perp = vec2(-ref.y, ref.x);
  vec2 hz = cos(az) * ref + sin(az) * perp;
  float sz = sin(vza);
  vec3 dir = vec3(hz.x * sz, cos(vza), hz.y * sz);
  float r = u_atmo.x;
  vec3 O = vec3(0.0, r, 0.0);
  float tG = atmoDistToGround(r, dir.y);
  float tMax = tG >= 0.0 ? tG : atmoDistToTop(r, dir.y);
  int steps = tG >= 0.0 ? 24 : 32;
  vec3 T;
  vec3 L = atmoIntegrate(O, dir, tMax, steps, T);
  if (tG >= 0.0) {
    // hazy ground fallback: lambertian ground lit by sun, moon and sky
    vec3 Pg = O + dir * tG;
    vec3 ug = normalize(Pg);
    float muS = dot(ug, u_sunDir.xyz), muM = dot(ug, u_moonDir.xyz);
    vec3 E = u_atmoSunE.rgb * atmoTransmittance(ATM_RG + 0.001, muS) * atmoPlanetShadow(ATM_RG + 0.001, muS) * clamp(muS, 0.0, 1.0);
    E += u_atmoMoonE.rgb * atmoTransmittance(ATM_RG + 0.001, muM) * atmoPlanetShadow(ATM_RG + 0.001, muM) * clamp(muM, 0.0, 1.0);
    E += u_ambientSky.rgb;
    L += T * ATM_GROUND_ALBEDO / PI * E;
  }
  // night sky: airglow/starlight floor + town skyglow (both seen through the haze above the
  // ground fallback at a reduced level)
  L += (u_skyFloor.rgb * airglowShape(dir.y) + skyglow(dir)) * (tG >= 0.0 ? 0.3 : 1.0);
  o_color = vec4(L, 1.0);
}`;

// One slice of the aerial-perspective froxel volume (MRT: inscatter, transmittance).
export const AERIAL_FS = /* glsl */ `
#include <atmo_ms>
layout(location = 0) out vec4 o_inscatter;
layout(location = 1) out vec4 o_transmit;
uniform float u_slice;
uniform int u_steps;
void main() {
  vec2 uv = gl_FragCoord.xy / 32.0;
  vec3 dir = viewRay(uv);
  float w = (u_slice + 0.5) / u_atmo.z;
  float dist = u_atmo.y * w * w;
  vec3 O = vec3(0.0, u_atmo.x, 0.0);
  vec3 T;
  vec3 L = atmoIntegrate(O, dir, dist, u_steps, T);
  o_inscatter = vec4(L, 1.0);
  o_transmit = vec4(T, 1.0);
}`;

// Half-resolution scalable ambient obscurance. Two regimes in one pass:
//  near: world radius dist*5 % clamped to 0.12..3 m (contact / object-scale AO, aircraft on the apron),
//  far:  world radius = dist * u_aoParams.w (constant screen size) → terrain-scale sky visibility
//        (gullies, couloirs, valley floors) so shadowed mountain faces keep their relief.
export const SSAO_FS = /* glsl */ `
#include <frame>
#include <lighting_util>
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_depth;
uniform sampler2D u_normal;
uniform vec4 u_aoParams; // x intensity, y max distance (m), z near radius scale, w far radius (fraction of distance)
void main() {
  float d = textureLod(u_depth, v_uv, 0.0).r;
  if (d >= 1.0) { o_color = vec4(1.0); return; }
  vec3 P = relPosFromDepth(v_uv, d);
  float z = linearDepth(d);
  float dist = length(P);
  if (dist > u_aoParams.y) { o_color = vec4(1.0); return; }
  vec3 n = textureLod(u_normal, v_uv, 0.0).xyz;
  float R = max(clamp(dist * 0.05 * u_aoParams.z, 0.12, 3.0), dist * u_aoParams.w);
  float rUv = R / (z * 2.0 * u_projParams.y);
  float aspectInv = u_viewport.y * u_viewport.z;
  float noise = ign(gl_FragCoord.xy) * 6.2831853;
  float occ = 0.0;
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float ang = fi * 2.3999632 + noise;
    float rr = (fi + 0.5) / 8.0;
    vec2 off = vec2(cos(ang) * aspectInv, sin(ang)) * (rr * rUv);
    vec2 suv = v_uv + off;
    float sd = textureLod(u_depth, suv, 0.0).r;
    vec3 Q = relPosFromDepth(suv, sd);
    vec3 v = Q - P;
    float vv = dot(v, v);
    float fall = max(0.0, 1.0 - vv / (R * R));
    occ += max(0.0, dot(v, n) * inversesqrt(vv + 1e-4) - 0.12) * fall;
  }
  float ao = clamp(1.0 - occ * u_aoParams.x * (1.6 / 8.0), 0.0, 1.0);
  ao = mix(ao, 1.0, smoothstep(u_aoParams.y * 0.5, u_aoParams.y, dist));
  o_color = vec4(ao, 0.0, 0.0, 1.0);
}`;

// Separable bilateral blur of the AO buffer.
export const BLUR_FS = /* glsl */ `
#include <frame>
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_src;
uniform sampler2D u_depth;
uniform vec2 u_dir; // texel step in uv
const float W[4] = float[4](0.383, 0.242, 0.061, 0.006);
void main() {
  float zc = linearDepth(textureLod(u_depth, v_uv, 0.0).r);
  float tol = 0.04 * zc + 0.05;
  float sum = textureLod(u_src, v_uv, 0.0).r * W[0];
  float wsum = W[0];
  for (int i = 1; i < 4; i++) {
    for (int s = 0; s < 2; s++) {
      vec2 uv = v_uv + u_dir * (s == 0 ? float(i) : -float(i));
      float z = linearDepth(textureLod(u_depth, uv, 0.0).r);
      float w = W[i] * max(0.0, 1.0 - abs(z - zc) / tol);
      sum += textureLod(u_src, uv, 0.0).r * w;
      wsum += w;
    }
  }
  o_color = vec4(sum / max(wsum, 1e-4), 0.0, 0.0, 1.0);
}`;

// Main deferred shading pass.
export const LIGHTING_FS = /* glsl */ `
#include <frame>
#include <noise>
#include <lighting_util>
#include <atmosphere>
#include <shadows>
#include <cloudshadow>
#include <cloudshadow_vol>
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_skySH;  // 9x1: order-2 SH of the upper-hemisphere sky radiance (SKYSH_FS)
uniform vec4 u_bounce;      // rgb mean terrain albedo, w bounce strength
uniform vec4 u_contact;     // x contact-shadow max distance (m, 0 = off), y ray length scale, z max ray length (m), w lit fraction of surrounding terrain
uniform sampler2D u_gAlbedo;
uniform sampler2D u_gNormal;
uniform sampler2D u_gMaterial;
uniform sampler2D u_gDepth;
uniform sampler2D u_ssao;
uniform vec4 u_ambClear;    // rgb clear-sky irradiance (camera altitude, incl. night floor)
uniform vec4 u_ambOvercast; // rgb overcast irradiance, w = overcast strength 0..1 under the deck
uniform vec4 u_nightFloor;  // rgb airglow radiance floor (sky)
uniform vec4 u_llPos[${MAX_LOCAL_LIGHTS}]; // local lights: xyz flat rel position, w range (m)
uniform vec4 u_llCol[${MAX_LOCAL_LIGHTS}]; // rgb intensity (engine irradiance * m^2), w cos(inner) for spots, 2 = point
uniform vec4 u_llDir[${MAX_LOCAL_LIGHTS}]; // xyz spot axis, w cos(outer)
uniform int u_llCount;
uniform mat3 u_starRot;     // world dir -> equatorial frame
uniform vec4 u_skyParams;   // x star brightness, y milky way brightness, z sun disc scale, w moon disc radiance
uniform vec4 u_waterParams; // x wind speed (m/s), yz unit wind dir (x,z), w SSR on (1/0)
uniform vec4 u_lightFlags;  // x SSAO on, y shadow light is moon (1/0), z sun angular radius, w moon angular radius
uniform vec4 u_waterOrigin; // xy = camera xz minus a 4096 m aligned origin (double precision on CPU)

const float EMISSIVE_RADIANCE = 64.0;

// ---------------------------------------------------------------- BRDF
float D_GGX(float NoH, float a) {
  float a2 = a * a;
  float d = (NoH * a2 - NoH) * NoH + 1.0;
  return a2 / (PI * d * d + 1e-7);
}
float V_SmithJoint(float NoV, float NoL, float a) {
  float gv = NoL * (NoV * (1.0 - a) + a);
  float gl = NoV * (NoL * (1.0 - a) + a);
  return 0.5 / max(gv + gl, 1e-5);
}
vec3 F_Schlick(vec3 f0, float VoH) {
  float f = pow(1.0 - VoH, 5.0);
  return f0 + (vec3(1.0) - f0) * f;
}
float F_Schlick1(float f0, float VoH) {
  float f = pow(1.0 - VoH, 5.0);
  return f0 + (1.0 - f0) * f;
}
vec3 envBRDFApprox(vec3 f0, float rough, float NoV) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = rough * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * NoV)) * r.x + r.y;
  vec2 AB = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * AB.x + AB.y;
}

// ---------------------------------------------------------------- ambient helpers
// Directional sky irradiance from the order-2 SH of the sky-view LUT (Ramamoorthi & Hanrahan).
// Mirrors shIrradiance() in sh.ts. Coefficients are loaded once per pixel by loadSkySH().
vec3 g_sh[9];
void loadSkySH() {
  for (int i = 0; i < 9; i++) g_sh[i] = texelFetch(u_skySH, ivec2(i, 0), 0).rgb;
}
vec3 shIrradiance(vec3 n) {
  const float A0 = 3.14159265 * 0.282095;
  const float A1 = 2.09439510 * 0.488603;
  const float A2a = 0.78539816 * 1.092548;
  const float A2b = 0.78539816 * 0.315392;
  const float A2c = 0.78539816 * 0.546274;
  vec3 e = g_sh[0] * A0
         + (g_sh[1] * n.x + g_sh[2] * n.y + g_sh[3] * n.z) * A1
         + (g_sh[4] * (n.x * n.y) + g_sh[5] * (n.y * n.z) + g_sh[7] * (n.x * n.z)) * A2a
         + g_sh[6] * (A2b * (3.0 * n.y * n.y - 1.0))
         + g_sh[8] * (A2c * (n.x * n.x - n.z * n.z));
  return max(e, vec3(0.0));
}
// Multi-bounce AO (Jimenez 2016): bright surfaces (snow) lose less light to occlusion.
vec3 aoMultiBounce(float ao, vec3 alb) {
  vec3 a = 2.0404 * alb - 0.3324;
  vec3 b = -4.7951 * alb + 0.6417;
  vec3 c = 2.7552 * alb + 0.6903;
  return max(vec3(ao), ((ao * a + b) * ao + c) * ao);
}
// Geometric (face) normal of the visible surface, reconstructed from the depth buffer. The shadow
// receiver bias must follow the real surface, not the G-buffer's detail-mapped shading normal
// (terrain ground/rock/micro normals tilt it by up to ~30°, which mis-sizes the slope bias).
// Per axis the neighbour with the shorter step is taken (same surface at silhouettes). Earth
// curvature tilts it by < 0.5° within 60 km – irrelevant for the bias. Falls back to the shading
// normal where the reconstruction is unreliable (sky neighbours, sub-pixel geometry).
vec3 depthNeighbour(vec2 uv) {
  float d = textureLod(u_gDepth, uv, 0.0).r;
  return d >= 1.0 ? vec3(1e9) : relPosFromDepth(uv, d);
}
vec3 geometricNormal(vec2 uv, vec3 P, vec3 nShade) {
  vec2 px = u_viewport.zw;
  vec3 xp = depthNeighbour(uv + vec2(px.x, 0.0)) - P;
  vec3 xm = P - depthNeighbour(uv - vec2(px.x, 0.0));
  vec3 yp = depthNeighbour(uv + vec2(0.0, px.y)) - P;
  vec3 ym = P - depthNeighbour(uv - vec2(0.0, px.y));
  vec3 dx = dot(xp, xp) < dot(xm, xm) ? xp : xm;
  vec3 dy = dot(yp, yp) < dot(ym, ym) ? yp : ym;
  if (max(dot(dx, dx), dot(dy, dy)) > 1e16) return nShade;
  vec3 g = cross(dx, dy);
  float g2 = dot(g, g);
  if (!(g2 > 1e-24)) return nShade;
  g *= inversesqrt(g2);
  if (dot(g, nShade) < 0.0) g = -g;
  return dot(g, nShade) > 0.3 ? g : nShade;
}

// Screen-space contact shadow: short depth-buffer march towards the light. Catches what the
// shadow-map texels and biases miss (gear / fuselage on the apron, kerbs, small objects).
float contactShadow(vec3 P, vec3 n, vec3 L, float dist, float noise) {
  float maxD = u_contact.x;
  if (maxD <= 0.0 || dist > maxD) return 1.0;
  float len = clamp(dist * u_contact.y, 0.25, u_contact.z);
  vec3 O = P + n * (0.01 + dist * 0.0004);
  float thick = max(len * 0.35, 0.12);
  float occ = 0.0;
  for (int i = 0; i < 12; i++) {
    float s = (float(i) + noise) / 12.0;
    float t = len * s * s + 0.02;
    vec4 clip = u_viewProj * vec4(O + L * t, 1.0);
    if (clip.w <= 0.0) break;
    vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.y < 0.0 || suv.x > 1.0 || suv.y > 1.0) break;
    float sd = textureLod(u_gDepth, suv, 0.0).r;
    if (sd >= 1.0) continue;
    float dz = clip.w - linearDepth(sd);
    float bias = 0.015 + clip.w * 0.0012;
    if (dz > bias && dz < thick + bias) { occ = 1.0; break; }
  }
  return 1.0 - occ * (1.0 - smoothstep(maxD * 0.6, maxD, dist));
}

// Direct light of one directional source. E = irradiance (already shadowed / transmitted).
vec3 directLight(vec3 E, vec3 l, vec3 n, vec3 v, float NoV, vec3 diff, vec3 f0, float rough, float mat, vec3 albedo, vec3 wpos, float dist) {
  float NoLr = dot(n, l);
  float NoL = clamp(NoLr, 0.0, 1.0);
  vec3 h = normalize(v + l);
  float NoH = clamp(dot(n, h), 0.0, 1.0);
  float VoH = clamp(dot(v, h), 0.0, 1.0);
  float a = max(rough * rough, 0.002);
  vec3 F = F_Schlick(f0, VoH);
  vec3 spec = D_GGX(NoH, a) * V_SmithJoint(NoV, NoL, a) * F * NoL;
  vec3 kd = vec3(1.0) - F;
  vec3 dl;
  if (mat == MAT_FOLIAGE) {
    float wrap = clamp((NoLr + 0.45) / 1.45, 0.0, 1.0);
    float back = pow(clamp(dot(-v, l), 0.0, 1.0), 4.0) * 0.6 + clamp(-NoLr, 0.0, 1.0) * 0.25;
    vec3 trans = albedo * vec3(0.9, 1.15, 0.5) * back;
    dl = diff / PI * (wrap * kd) + trans / PI;
  } else if (mat == MAT_SNOW) {
    float wrap = clamp((NoLr + 0.3) / 1.3, 0.0, 1.0);
    vec3 sss = vec3(0.72, 0.86, 1.0);
    dl = diff / PI * kd * mix(sss * wrap, vec3(NoL), 0.75);
    // sparkle: hashed micro facets, close range only
    if (dist < 90.0) {
      vec3 cell = floor(wpos * 7.0);
      vec3 hn = hash33(cell) - 0.5;
      vec3 mn = normalize(n + hn * 0.9);
      float g = pow(clamp(dot(reflect(-l, mn), v), 0.0, 1.0), 900.0) * step(0.82, hash13(cell + 17.0));
      spec += vec3(g * 60.0 * NoL) * (1.0 - smoothstep(30.0, 90.0, dist));
    }
  } else {
    dl = diff / PI * kd * NoL;
  }
  if (mat == MAT_AIRCRAFT) {
    // clear coat: thin dielectric layer on top
    float ac = 0.0025;
    float Fc = F_Schlick1(0.04, VoH);
    float sc = D_GGX(NoH, ac) * V_SmithJoint(NoV, NoL, ac) * Fc * NoL;
    return (dl + spec) * (1.0 - Fc) * E + E * sc;
  }
  return (dl + spec) * E;
}

// Local point / spot lights (localLights.ts: aircraft landing, taxi, nav, strobe, beacon). Inverse
// square falloff with a smooth window at the range; spots: smoothstep between the outer and inner
// cone. Unshadowed. P = flat rel position.
vec3 localLights(vec3 P, vec3 n, vec3 v, float NoV, vec3 diff, vec3 f0, float rough, float mat, vec3 albedo, vec3 wpos, float dist) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${MAX_LOCAL_LIGHTS}; i++) {
    if (i >= u_llCount) break;
    vec4 lp = u_llPos[i];
    vec3 dl = lp.xyz - P;
    float d2 = dot(dl, dl);
    if (d2 >= lp.w * lp.w) continue;
    vec3 l = dl * inversesqrt(max(d2, 1e-8));
    float q = d2 / (lp.w * lp.w);
    float win = (1.0 - q * q) * (1.0 - q * q);
    vec4 lc = u_llCol[i];
    float cone = 1.0;
    if (lc.w < 1.5) cone = smoothstep(u_llDir[i].w, lc.w, dot(-l, u_llDir[i].xyz));
    if (cone <= 0.0) continue;
    sum += directLight(lc.rgb * (win * cone / max(d2, 0.04)), l, n, v, NoV, diff, f0, rough, mat, albedo, wpos, dist);
  }
  return sum;
}

// ---------------------------------------------------------------- water
// Value noise with analytic derivative, lattice wrapped to "period" cells so that it is seamless in the
// 4096 m origin-relative space (u_waterOrigin jumps by whole periods). xy = d/dp, z = value 0..1.
// Quintic interpolation: the derivative is C1 (cubic Hermite leaves creases along every lattice line, which
// shows up in the reflections as a fine square grid).
vec3 waterNoiseD(vec2 p, float period) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0), du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  vec2 i0 = mod(i, period), i1 = mod(i + 1.0, period);
  float a = hash12(i0), b = hash12(vec2(i1.x, i0.y)), c = hash12(vec2(i0.x, i1.y)), d = hash12(i1);
  float k1 = b - a, k2 = c - a, k3 = a - b - c + d;
  return vec3(du * vec2(k1 + k3 * u.y, k2 + k3 * u.x), a + k1 * u.x + k2 * u.y + k3 * u.x * u.y);
}

// Wind waves: 28 trains (see below) plus two octaves of animated noise chop -> no periodic crossing pattern. Every component fades out before it
// gets smaller than ~4 pixel footprints; its slope variance moves into lostVar (wider GGX lobe), and in the
// distance part of the still-resolved variance moves there too (glint distribution instead of sharp facets).
// nLow: normal of the long waves only (smooth; used to distort reflections without per-pixel speckle).
// calm 0..1 scales the wave energy. xz: world position (large-scale noise only); local: origin-relative position.
// Pixel footprint on the water is anisotropic: fp0 across the view, fp0 * stretch (= 1 / cos(view zenith)) along
// the horizontal view direction vdir. Every wave train is filtered with the footprint along ITS direction (an
// isotropic estimate lets short trains running towards the camera alias into a fine moire / chequer pattern at
// grazing angles); the isotropic noise chop uses the long axis.
vec3 waterNormal(vec2 xz, vec2 local, float fp0, float stretch, vec2 vdir, float calm, out float lostVar, out vec3 nLow) {
  int dbg = int(u_waterOrigin.z + 0.5);
  float footprint = fp0 * sqrt(stretch);           // geometric mean (distance glint)
  float fpMajor = fp0 * stretch;
  float U = u_waterParams.x;
  vec2 wd = u_waterParams.yz;
  // mean square slope: lakes (short fetch) are calmer than the open sea (Cox-Munk ~0.003 + 0.005 U); nearly a
  // mirror without wind
  float variance = 0.00015 + 0.0024 * clamp(U, 0.0, 15.0);
  // gust patches ("cat's paws") drifting with the wind, two scales; in light wind they are the only roughness
  // (contrast glassy <-> rippled), in strong wind they only modulate it
  vec2 drift = wd * (0.5 + U) * u_time.x * 0.6;
  float gust = vnoise((xz - drift) * (1.0 / 260.0)) * 0.65 + vnoise((xz - drift * 1.3) * (1.0 / 75.0)) * 0.35;
  float light = 1.0 - smoothstep(1.5, 6.0, U);
  float patchy = mix(0.3 + 1.4 * gust, 0.05 + 2.6 * smoothstep(0.42, 0.75, gust), light);
  variance *= patchy * calm;
  // TRAINS wave trains, wavelength 60 m .. 0.3 m in a geometric series with an irrational ratio, each with its
  // own random direction (+-60 deg around the wind for long waves, up to +-95 deg for the shortest), random phase,
  // slope spectrum flatter for short waves, its OWN patchy amplitude envelope and its OWN crest-bending phase
  // warp (low-frequency noise, a few wavelengths .. tens of metres). Plane waves of similar length crossing at
  // fixed angles would form a regular, world-fixed rhombic lattice ("fabric"); independent envelopes and
  // warps make every neighbourhood a different mixture, so no lattice survives.
  const int TRAINS = 28;
  const float RATIO = 0.82307;                        // irrational-ish; 60 m * RATIO^27 = 0.31 m
  const float SPEC = 0.7;                             // slope weight^2 ~ RATIO^(SPEC * i): short waves flatter
  float wsum = (1.0 - pow(RATIO, SPEC * float(TRAINS))) / (1.0 - pow(RATIO, SPEC));
  float sAmp0 = sqrt(2.0 * variance * 0.8 / wsum);
  // weak common warp at a few tens of metres (long crests are not ruler-straight)
  vec2 warpA = vec2(vnoise((xz - drift * 0.3) * (1.0 / 37.0)), vnoise((xz - drift * 0.3) * (1.0 / 41.0) + 5.3)) * 6.0 - 3.0;
  vec2 grad = vec2(0.0), gradLow = vec2(0.0);
  float visVar = 0.0;
  lostVar = 0.0;
  float lambda = 60.0;
  float wAmp = 1.0;
  for (int i = 0; i < TRAINS; i++) {
    float fi = float(i);
    float h1 = hash11(fi * 3.17 + 0.5), h2 = hash11(fi * 7.31 + 1.3), h3 = hash11(fi * 1.93 + 4.1), h4 = hash11(fi * 5.77 + 2.9);
    float lam = lambda * (0.9 + 0.2 * h3);
    lambda *= RATIO;
    float tI = fi / float(TRAINS - 1);
    float spread = mix(1.05, 1.65, tI);
    float r = h1 * 2.0 - 1.0;
    float ang = sign(r) * pow(abs(r), 1.3) * spread;  // denser around the wind direction
    float cs = cos(ang), sn = sin(ang);
    vec2 d = vec2(wd.x * cs - wd.y * sn, wd.x * sn + wd.y * cs);
    float k = 6.2831853 / lam;
    // wave vector snapped to the 4096 m lattice -> seamless when the origin jumps
    vec2 K = floor(d * (k * 4096.0 / 6.2831853) + 0.5) * (6.2831853 / 4096.0);
    float w = sqrt(9.81 * k);
    float dv = dot(d, vdir);
    float fpd = fp0 * sqrt(1.0 + dv * dv * (stretch * stretch - 1.0));
    // >= 5 footprints per wavelength before a train shows (the sun glitter picks up any residual crossing pattern)
    float vis = smoothstep(5.0 * fpd, 12.0 * fpd, lam);
    if (dbg == 6) vis = 0.0;
    // own envelope (patches of this train, drifting) and own phase warp (bent crests)
    vec2 q = (xz - drift * (0.2 + 0.3 * h4)) * (1.0 / (5.0 * lam + 9.0)) + vec2(h1, h2) * 97.0;
    float env = 0.2 + 1.6 * smoothstep(0.2, 0.8, vnoise(q));
    float pw = vnoise((xz - drift * 0.25) * (1.0 / (11.0 * lam + 14.0)) + vec2(h3, h4) * 131.0);
    // waves running against the wind are weaker
    float amp = sAmp0 * wAmp * env * mix(0.4, 1.0, smoothstep(-0.5, 0.7, cs));
    wAmp *= pow(RATIO, 0.5 * SPEC);
    vec2 p = local + warpA * (0.4 + 0.8 * h2);
    float ph = dot(K, p) - w * u_time.x + h2 * 6.2831853 + pw * 9.0;
    vec2 g = d * (amp * vis * cos(ph));
    grad += g;
    gradLow += g * smoothstep(3.0, 9.0, lam);
    visVar += vis * vis * amp * amp * 0.5;
    lostVar += (1.0 - vis * vis) * amp * amp * 0.5;
  }
  // capillary chop: animated gradient noise, ~1.6 m and ~0.5 m cells. The lattices are rotated by atan(4/3) and
  // atan(3/4) with integer matrices / 5 (a 4096 m origin jump is still a whole number of cells -> seamless) so no
  // two octaves share an axis-aligned grid; each fades out well before it gets near the pixel footprint.
  float chopAmp = sqrt(variance * 0.2);
  const mat2 ROT_A = mat2(3.0, -4.0, 4.0, 3.0);   // (3x + 4y, -4x + 3y)
  const mat2 ROT_B = mat2(4.0, 3.0, -3.0, 4.0);   // (4x - 3y, 3x + 4y)
  {
    float cell = 1.6;                                // 4096 / (5 * 1.6) = 512 cells per period
    float vis = dbg == 3 || dbg == 6 ? 0.0 : smoothstep(5.0 * fpMajor, 12.0 * fpMajor, cell);
    if (vis > 0.0) {
      vec2 la = local + wd * (u_time.x * 0.9 * cell);
      vec2 lb = local - wd * (u_time.x * 0.6 * cell) + vec2(17.3, 4.1);
      vec3 n1 = waterNoiseD(ROT_A * la * (1.0 / (5.0 * cell)), 512.0);
      vec3 n2 = waterNoiseD(ROT_B * lb * (1.0 / (5.0 * cell)), 512.0);
      grad += ((n1.xy * ROT_A) - (n2.xy * ROT_B)) * (chopAmp * vis * 0.1);
    }
    visVar += vis * vis * chopAmp * chopAmp * 0.25;
    lostVar += (1.0 - vis * vis) * chopAmp * chopAmp * 0.25;
  }
  {
    float cell = 0.512;                              // 4096 / (5 * 0.512) = 1600 cells per period
    float vis = dbg == 3 || dbg == 6 ? 0.0 : smoothstep(6.0 * fpMajor, 14.0 * fpMajor, cell);
    if (vis > 0.0) {
      vec2 lc = local + wd * (u_time.x * 1.6 * cell);
      vec3 n1 = waterNoiseD(ROT_B * lc * (1.0 / (5.0 * cell)) + vec2(3.7, 9.1), 1600.0);
      grad += (n1.xy * ROT_B) * (chopAmp * vis * 0.07);
    }
    lostVar += (1.0 - vis * vis) * chopAmp * chopAmp * 0.1;
  }
  // distance: resolved facets turn into a statistical glint lobe (kills residual moire / crossing patterns)
  float glint = smoothstep(0.03, 0.35, footprint) * 0.75;
  grad *= 1.0 - glint;
  gradLow *= 1.0 - glint;
  lostVar += visVar * (1.0 - (1.0 - glint) * (1.0 - glint));
  nLow = normalize(vec3(-gradLow.x, 1.0, -gradLow.y));
  return normalize(vec3(-grad.x, 1.0, -grad.y));
}

// Screen-space reflection march (curved rel space): 40 growing steps from a fixed start (no per-pixel jitter
// -> no speckle), 7 bisection steps on a hit. Rays passing BEHIND foreground geometry keep marching. The
// confidence fades softly with the hit's depth mismatch, the screen border and grazing rays, so the result
// blends into the sky / environment fallback without hard cut edges. Returns radiance, w = confidence.
vec4 traceSSR(vec3 P, vec3 R, float dist) {
  if (R.y < 0.002) return vec4(0.0);
  float t = max(0.8, dist * 0.008);
  float tPrev = 0.0;
  float wPrev = (u_viewProj * vec4(P, 1.0)).w;
  for (int i = 0; i < 40; i++) {
    vec3 Q = P + R * t;
    vec4 clip = u_viewProj * vec4(Q, 1.0);
    if (clip.w <= 0.0) break;
    vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) break;
    float d = textureLod(u_gDepth, uv, 0.0).r;
    float thick = abs(clip.w - wPrev) * 1.5 + 0.004 * clip.w + 0.3;
    if (d < 1.0) {
      float dz = clip.w - linearDepth(d);
      if (dz > 0.0 && dz < thick) {
        float a = tPrev, b = t;
        for (int j = 0; j < 7; j++) {
          float m = 0.5 * (a + b);
          vec4 c2 = u_viewProj * vec4(P + R * m, 1.0);
          vec2 uv2 = c2.xy / c2.w * 0.5 + 0.5;
          float d2 = textureLod(u_gDepth, uv2, 0.0).r;
          if (d2 < 1.0 && c2.w > linearDepth(d2)) { b = m; uv = uv2; } else { a = m; }
        }
        vec4 cb = u_viewProj * vec4(P + R * b, 1.0);
        float hd = textureLod(u_gDepth, uv, 0.0).r;
        float mis = abs(cb.w - linearDepth(hd)) / max(thick, 1e-3);
        float mid = floor(textureLod(u_gMaterial, uv, 0.0).b * 255.0 + 0.5);
        if (mid == MAT_WATER) return vec4(0.0);
        vec4 ga = textureLod(u_gAlbedo, uv, 0.0);
        vec3 alb = ga.rgb * ga.rgb;
        vec3 hn = textureLod(u_gNormal, uv, 0.0).xyz;
        float em = textureLod(u_gMaterial, uv, 0.0).g;
        vec3 hp = relPosFromDepth(uv, hd);
        vec3 Es = atmoSunIrradiance(hp) * clamp(dot(hn, u_sunDir.xyz), 0.0, 1.0);
        Es += atmoMoonIrradiance(hp) * clamp(dot(hn, u_moonDir.xyz), 0.0, 1.0);
        vec3 amb = mix(u_ambientGround.rgb, u_ambClear.rgb, hn.y * 0.5 + 0.5) * ga.a;
        // emissive surfaces (lit windows, lamps written to the G-buffer) are reflected at full radiance
        vec3 col = alb / PI * (Es + amb) + alb * em * EMISSIVE_RADIANCE;
        col = atmoApplyAerial(col, uv, length(hp));
        vec2 e = abs(uv * 2.0 - 1.0);
        float fade = (1.0 - smoothstep(0.7, 1.0, max(e.x, e.y))) * smoothstep(0.002, 0.04, R.y);
        fade *= 1.0 - smoothstep(0.35, 1.0, mis);
        return vec4(col, fade);
      }
    }
    tPrev = t;
    wPrev = clip.w;
    t *= 1.24;
  }
  return vec4(0.0);
}

// ---------------------------------------------------------------- sky
vec3 starField(vec3 ray, float pixAngle) {
  vec3 c = u_starRot * ray;
  vec3 col = vec3(0.0);
  // two layers: dense faint + sparse bright
  for (int layer = 0; layer < 2; layer++) {
    float S = layer == 0 ? 260.0 : 90.0;
    vec3 p = c * S;
    vec3 cell = floor(p);
    vec3 h = hash33(cell + float(layer) * 41.0);
    if (h.x < (layer == 0 ? 0.32 : 0.12)) {
      vec3 sp = cell + 0.25 + 0.5 * hash33(cell * 1.37 + 11.0);
      vec3 cp = normalize(sp) * S;
      float d = length(p - cp);
      float sigma = max(pixAngle * S * 0.65, 0.02);
      float mag = h.y;
      float b = exp2(-mag * (layer == 0 ? 9.0 : 6.0)) * (layer == 0 ? 0.35 : 1.6);
      float tw = 1.0 + 0.45 * sin(u_time.x * (2.0 + 6.0 * h.z) + h.x * 90.0) * (1.0 - clamp(ray.y * 3.0, 0.0, 1.0));
      vec3 tint = mix(vec3(1.0, 0.72, 0.5), vec3(0.68, 0.8, 1.0), h.z);
      float spread = (0.02 * 0.02) / (sigma * sigma);
      col += tint * (b * tw * spread * exp(-d * d / (2.0 * sigma * sigma)));
    }
  }
  // Milky Way: band around the galactic equator, brighter towards the galactic centre
  const vec3 GAL_POLE = vec3(-0.8676, -0.1981, 0.4560);
  const vec3 GAL_CENTER = vec3(-0.0548, -0.8734, -0.4838);
  float x = dot(c, GAL_POLE);
  float band = exp(-x * x / 0.018);
  float n = vnoise3(c * 9.0) * 0.6 + vnoise3(c * 23.0) * 0.4;
  float dust = 1.0 - 0.65 * exp(-x * x / 0.0016) * smoothstep(0.35, 0.7, vnoise3(c * 14.0 + 3.0));
  float core = 1.0 + 2.0 * pow(max(dot(c, GAL_CENTER), 0.0), 4.0);
  col += vec3(0.85, 0.9, 1.0) * (band * (0.35 + 0.9 * n) * dust * core * u_skyParams.y);
  return col * u_skyParams.x;
}

vec3 renderSky(vec3 ray) {
  vec3 col = atmoSkyRadiance(ray);
  float camR = u_atmo.x;
  vec3 Tv = atmoTransmittance(camR, ray.y) * atmoPlanetShadow(camR, ray.y);
  float pixAngle = 2.0 * u_projParams.y * u_viewport.w;
  // sun disc with limb darkening
  vec3 L = u_sunDir.xyz;
  float cS = dot(ray, L);
  float sunR = u_lightFlags.z;
  if (cS > 0.99) {
    float ang = length(cross(ray, L));
    float disc = 1.0 - smoothstep(sunR - pixAngle, sunR + pixAngle, ang);
    float x = clamp(ang / sunR, 0.0, 1.0);
    float limb = 1.0 - 0.6 * (1.0 - sqrt(max(1.0 - x * x, 0.0)));
    col += u_atmoSunE.rgb * Tv * (u_skyParams.z * limb * disc);
  }
  // moon disc with phase (lit by the sun direction), earthshine and maria
  vec3 M = u_moonDir.xyz;
  float cM = dot(ray, M);
  float moonMask = 0.0;
  float moonR = u_lightFlags.w;
  if (cM > 0.99) {
    vec3 e1 = L - dot(L, M) * M;
    float le = length(e1);
    e1 = le > 1e-4 ? e1 / le : normalize(cross(M, vec3(0.0, 1.0, 0.0)) + vec3(1e-4));
    vec3 e2 = cross(M, e1);
    float x = dot(ray, e1) / moonR, y = dot(ray, e2) / moonR;
    float rr = sqrt(x * x + y * y);
    moonMask = 1.0 - smoothstep(1.0 - pixAngle / moonR, 1.0 + pixAngle / moonR, rr);
    if (moonMask > 0.0) {
      float z = sqrt(max(1.0 - min(rr * rr, 1.0), 0.0));
      vec3 N = x * e1 + y * e2 - z * M;
      float a = (1.0 - u_moonDir.w) * PI;
      vec3 Lm = sin(a) * e1 - cos(a) * M;
      float lit = clamp(dot(N, Lm), 0.0, 1.0);
      vec2 mp = vec2(x, y);
      float maria = 0.62 + 0.38 * smoothstep(0.35, 0.65, vnoise(mp * 2.6 + 4.1) * 0.7 + vnoise(mp * 7.0) * 0.3);
      float shade = lit * maria + 0.012;
      col = mix(col, col * 0.2, moonMask) + vec3(1.0, 0.97, 0.92) * (u_skyParams.w * shade * moonMask) * Tv;
    }
  }
  // stars & Milky Way fade with sky brightness and extinction
  float skyL = lumin(col);
  float starVis = (1.0 - smoothstep(0.004, 0.05, skyL)) * (1.0 - moonMask) * smoothstep(-0.02, 0.05, ray.y);
  if (starVis > 0.0) col += starField(ray, pixAngle) * Tv * starVis;
  return col;
}

void main() {
  float d = textureLod(u_gDepth, v_uv, 0.0).r;
  vec3 ray = viewRay(v_uv);
  if (d >= 1.0) {
    vec3 sky = renderSky(ray);
    o_color = vec4(min(sky, vec3(60000.0)), 1.0);
    return;
  }
  vec4 ga = textureLod(u_gAlbedo, v_uv, 0.0);
  vec4 gn = textureLod(u_gNormal, v_uv, 0.0);
  vec4 gm = textureLod(u_gMaterial, v_uv, 0.0);
  float mat = floor(gm.b * 255.0 + 0.5);
  vec3 albedo = ga.rgb * ga.rgb;
  float emissive = gm.g;
  vec3 P = relPosFromDepth(v_uv, d);  // curved rel
  float dist = length(P);
  vec3 col;
  if (mat == MAT_UNLIT) {
    col = albedo * emissive * EMISSIVE_RADIANCE;
    o_color = vec4(min(atmoApplyAerial(col, v_uv, dist), vec3(60000.0)), 1.0);
    return;
  }
  vec3 n = normalize(gn.xyz);
  float rough = gn.a;
  float metallic = gm.r;
  float ao = ga.a;
  if (u_lightFlags.x > 0.5) ao *= textureLod(u_ssao, v_uv, 0.0).r;
  vec3 v = -ray;
  vec3 relFlat = shadowUncurve(P);
  vec3 wpos = u_camPos.xyz + relFlat;
  float noise = ign(gl_FragCoord.xy);

  // ---- lights
  // Per-pixel sun/moon irradiance: transmittance (Rayleigh + Mie + ozone) along the light ray from
  // THIS point's altitude incl. the planet shadow → sunlit peaks turn warm/pink (alpenglow) while
  // valleys already lie in the earth's shadow.
  vec3 Esun = atmoSunIrradiance(P);
  vec3 Emoon = atmoMoonIrradiance(P);
  vec3 EsunU = Esun, EmoonU = Emoon; // unshadowed (terrain bounce)
  // cloud shadows: exact volumetric integration of the visible cloud layer
  float csSun = lumin(Esun) > 1e-6 ? cloudShadowVolume(relFlat, u_sunDir.xyz) : 1.0;
  float csMoon = lumin(Emoon) > 1e-8 ? cloudShadowVolume(relFlat, u_moonDir.xyz) : 1.0;
  float lightUp = lumin(Esun + Emoon);
  float sh = 1.0;
  if (lightUp > 1e-6 && u_shadowLight.w > 0.5) {
    float ndlS = dot(n, u_shadowLight.xyz);
    if (ndlS > -0.2 || mat == MAT_FOLIAGE || mat == MAT_WATER) {
      vec3 nGeo = mat == MAT_WATER ? vec3(0.0, 1.0, 0.0) : geometricNormal(v_uv, P, n);
      sh = sampleShadow(P, nGeo, noise);
    }
    if (mat != MAT_WATER && ndlS > 0.0 && sh > 0.02) sh = min(sh, contactShadow(P, n, u_shadowLight.xyz, dist, noise));
  }
  bool moonShadow = u_lightFlags.y > 0.5;
  Esun *= csSun * (moonShadow ? 1.0 : sh);
  Emoon *= csMoon * (moonShadow ? sh : 1.0);

  // ---- ambient (hemispherical, overcast-aware, sky-LUT tinted)
  float ocLocal = u_ambOvercast.w * (1.0 - smoothstep(u_clouds.x, max(u_clouds.y, u_clouds.x + 1.0), wpos.y));
  vec3 ambSky = mix(u_ambClear.rgb, u_ambOvercast.rgb, ocLocal);

  if (mat == MAT_WATER) {
    // ================================================= water
    // G-buffer (terrain): albedo = lake tint from the orthophoto, metallic = shore distance
    // (sqrt-encoded, 0..160 m), ao slot = 1 when that distance comes from the vector water mask.
    bool maskAuth = ga.a > 0.5;
    float shoreM = maskAuth ? metallic * metallic * 160.0 : 160.0;
    float U = u_waterParams.x;
    if (!maskAuth) {
      // photo-classified water: estimate the shoreline from neighbouring non-water pixels
      vec2 px = u_viewport.zw * 3.0;
      float sh4 = 0.0;
      sh4 += step(0.5, abs(floor(textureLod(u_gMaterial, v_uv + vec2(px.x, 0.0), 0.0).b * 255.0 + 0.5) - MAT_WATER));
      sh4 += step(0.5, abs(floor(textureLod(u_gMaterial, v_uv - vec2(px.x, 0.0), 0.0).b * 255.0 + 0.5) - MAT_WATER));
      sh4 += step(0.5, abs(floor(textureLod(u_gMaterial, v_uv + vec2(0.0, px.y), 0.0).b * 255.0 + 0.5) - MAT_WATER));
      sh4 += step(0.5, abs(floor(textureLod(u_gMaterial, v_uv - vec2(0.0, px.y), 0.0).b * 255.0 + 0.5) - MAT_WATER));
      shoreM = mix(160.0, 8.0, sh4 * 0.25 * (1.0 - smoothstep(2000.0, 8000.0, dist)));
    }
    float calm = mix(0.4, 1.0, smoothstep(0.0, 70.0, shoreM));    // sheltered next to the bank

    float pixAngle = 2.0 * u_projParams.y * u_viewport.w;
    float fp0 = dist * pixAngle;
    float vStretch = 1.0 / max(v.y, 0.0144);                     // pixel elongation along the view (<= 69x)
    vec2 vdirH = length(v.xz) > 1e-4 ? -normalize(v.xz) : vec2(1.0, 0.0);
    int dbg = int(u_waterOrigin.z + 0.5);
    // wake / spray foam painted by the terrain (roughness slot, see terrain shaders): churned, rough, white
    float wakeFoam = clamp((rough - 0.05) / 0.9, 0.0, 1.0);
    calm = mix(calm, 1.8, wakeFoam);
    float lostVar;
    vec3 nLow;
    vec3 wn = waterNormal(wpos.xz, u_waterOrigin.xy + relFlat.xz, fp0, vStretch, vdirH, calm, lostVar, nLow);
    // seaplane Kelvin waves painted by the terrain into the normal slot: add their slopes
    vec2 wkG = n.xz / max(n.y, 0.3);
    if (dot(wkG, wkG) > 1e-8 && dbg != 4) {
      wn = normalize(vec3(wn.x / wn.y + wkG.x, 1.0, wn.z / wn.y + wkG.y));
      nLow = normalize(vec3(nLow.x / nLow.y + wkG.x, 1.0, nLow.z / nLow.y + wkG.y));
    }
    float a = min(sqrt(0.0004 + 2.0 * lostVar) + wakeFoam * 0.25, 0.6);
    float NoV = max(dot(wn, v), 1e-3);
    vec3 R = reflect(-v, wn);
    R.y = abs(R.y);
    float F = F_Schlick1(0.02, NoV);
    float night = 1.0 - smoothstep(-0.12, 0.04, u_sunDir.y);
    vec3 refl = atmoSkyRadianceLod(R, sqrt(a) * u_atmo.w * 0.6);
    refl = mix(refl, ambSky / PI, ocLocal * 0.85);
    refl = max(refl, ambSky * (0.6 / PI) * night);               // never pitch black at night (sky glow)
    if (u_waterParams.w > 0.5 && dbg != 2) {
      // reflection direction from the smooth long-wave normal (no per-pixel speckle); at night partly from the
      // full normal so lit windows / lamps turn into glittering vertical glint paths
      float distort = mix(0.55, 0.25, smoothstep(300.0, 4000.0, dist));
      vec3 nR = normalize(mix(vec3(0.0, 1.0, 0.0), nLow, distort));
      nR = normalize(mix(nR, wn, night * 0.5));
      vec3 Rs = reflect(-v, nR);
      vec4 hit = traceSSR(P, Rs, dist);
      // rough / foamy water: the sharp screen-space hit gives way to the blurred environment
      hit.a *= 1.0 - smoothstep(0.12, 0.45, a);
      refl = mix(refl, hit.rgb, hit.a);
    }
    // sun / moon glitter
    vec3 spec = vec3(0.0);
    {
      vec3 h = normalize(v + u_sunDir.xyz);
      float NoL = clamp(dot(wn, u_sunDir.xyz), 0.0, 1.0);
      float Fs = F_Schlick1(0.02, clamp(dot(v, h), 0.0, 1.0));
      spec += Esun * (D_GGX(clamp(dot(wn, h), 0.0, 1.0), a) * V_SmithJoint(NoV, NoL, a) * Fs * NoL);
      vec3 hm = normalize(v + u_moonDir.xyz);
      float NoLm = clamp(dot(wn, u_moonDir.xyz), 0.0, 1.0);
      float am = max(a, 0.03);
      spec += Emoon * (D_GGX(clamp(dot(wn, hm), 0.0, 1.0), am) * V_SmithJoint(NoV, NoLm, am) * 0.02 * NoLm);
    }
    // body scattering: deep blue-green far out, the bank's bottom showing through in the shallows, both tinted
    // by the lake's own photo colour (turbidity / algae differ per lake)
    vec3 deepCol = vec3(0.0045, 0.019, 0.027);
    float tl = lumin(albedo);
    // bottom seen through the water: muted sand / pebble / weed green-grey, pulled towards the lake's photo hue,
    // desaturated (no neon turquoise); fades softly with the shore distance (depth proxy, exponential like the
    // light path) and is weaker from afar, where a uniform band would read as a painted outline
    vec3 photoHue = tl > 1e-4 ? albedo * (0.1 / tl) : vec3(0.08, 0.1, 0.09);
    vec3 bankCol = mix(vec3(0.085, 0.1, 0.08), photoHue, 0.45);
    bankCol = mix(vec3(lumin(bankCol)), bankCol, 0.55);
    float bankW = exp(-shoreM / 7.0) * 0.85 + exp(-shoreM / 25.0) * 0.15;
    bankW *= 1.0 - 0.65 * smoothstep(800.0, 5000.0, dist);
    vec3 photoDeep = albedo * (lumin(deepCol) / max(tl, 1e-4));
    vec3 deepAlb = mix(deepCol, photoDeep, tl > 1e-4 ? 0.35 : 0.0);
    // volume scattering of the deep water: all incident light
    vec3 Edirect = Esun * max(u_sunDir.y, 0.0) + Emoon * max(u_moonDir.y, 0.0);
    vec3 body = deepAlb * (Edirect * 0.6 + ambSky) / PI;
    // shallow banks: light reaching the bottom and coming back up -> mostly the DIRECT light through the surface
    // (twice attenuated by the water column), little of the diffuse sky; at dusk / night it fades with the light
    // instead of glowing turquoise against the darkening lake.
    vec3 bankAlb = max(bankCol - deepCol, vec3(0.0)) * bankW;
    body += bankAlb * (Edirect * 0.75 + ambSky * 0.25) / PI;
    col = body * (1.0 - F) + refl * F + spec;
    if (wakeFoam > 0.0) {
      vec3 Ew = Esun * max(u_sunDir.y, 0.0) + Emoon * max(u_moonDir.y, 0.0) + ambSky;
      col = mix(col, vec3(0.7) * Ew / PI, wakeFoam * 0.85);
    }
    // shore foam: thin, broken, lapping band along the bank (vector-mask water only, close range)
    if (maskAuth && shoreM < 6.0 && dist < 1500.0) {
      vec2 lp = u_waterOrigin.xy + relFlat.xz;
      float n1 = waterNoiseD(lp, 4096.0).z;
      float n2 = waterNoiseD(lp * (1.0 / 3.2) + u_waterParams.yz * u_time.x * 0.3, 1280.0).z;
      float lap = 0.5 + 0.5 * sin(shoreM * 2.4 - u_time.x * (1.2 + 0.08 * U) + n2 * 4.0);
      float zone = 1.0 - smoothstep(0.2, 1.8 + 0.22 * clamp(U, 0.0, 15.0), shoreM);
      float foam = zone * smoothstep(0.5, 0.85, n1 * 0.55 + n2 * 0.3 + lap * 0.35);
      foam *= (0.3 + 0.7 * clamp(U / 8.0, 0.0, 1.0)) * (1.0 - smoothstep(600.0, 1500.0, dist));
      vec3 Ef = Esun * max(u_sunDir.y, 0.0) + Emoon * max(u_moonDir.y, 0.0) + ambSky;
      col = mix(col, vec3(0.6) * Ef / PI, foam * 0.6);
    }
    // debug views (terrain.waterDebug): 1 wave normal, 5 reconstructed position (1 m / 10 cm bands),
    // 7 no sun / moon glitter; 2 no SSR, 3 no capillary chop, 4 no Kelvin waves, 6 flat normal (see above)
    if (dbg == 1 || dbg == 5 || dbg == 7) {
      float lv = max(lumin(ambSky) / PI * 3.0, 1e-4);
      vec2 lp = u_waterOrigin.xy + relFlat.xz;
      if (dbg == 1) col = vec3(wn.x * 2.0 + 0.5, wn.y * 0.5, wn.z * 2.0 + 0.5) * lv;
      else if (dbg == 5) col = vec3(fract(lp.x), fract(lp.y), fract(lp.x * 10.0) * 0.5 + fract(lp.y * 10.0) * 0.5) * lv;
      else col -= spec;
    }
  } else {
    // ================================================= opaque surfaces
    // wetness: darker albedo, glossier
    if (mat == MAT_DEFAULT) {
      float wet = u_season.w * smoothstep(0.2, 0.7, n.y);
      albedo *= mix(1.0, 0.55, wet);
      rough = mix(rough, 0.12, wet * 0.85);
    }
    float NoV = max(dot(n, v), 1e-3);
    vec3 diff = albedo * (1.0 - metallic);
    vec3 f0 = mix(vec3(0.04), albedo, metallic);
    if (mat == MAT_GLASS) { f0 = vec3(0.05); diff *= 0.5; rough = min(rough, 0.15); }
    col = directLight(Esun, u_sunDir.xyz, n, v, NoV, diff, f0, rough, mat, albedo, wpos, dist);
    if (lumin(Emoon) > 1e-7) col += directLight(Emoon, u_moonDir.xyz, n, v, NoV, diff, f0, rough, mat, albedo, wpos, dist);
    if (u_llCount > 0) col += localLights(relFlat, n, v, NoV, diff, f0, rough, mat, albedo, wpos, dist);

    // ---- diffuse ambient = directional sky (SH of the sky-view LUT) + directional terrain bounce
    // Sky: the SH gives direction and colour (bright sun-side sky and horizon glow vs. the dark
    // zenith opposite the sun) – shaded faces get relief instead of a flat blue fill. Its level is
    // calibrated to the CPU-integrated irradiance (u_ambClear) that the rest of the engine uses.
    loadSkySH();
    vec3 eUp = shIrradiance(vec3(0.0, 1.0, 0.0));
    // per-channel calibration: the horizontal sky irradiance equals the (chroma-calibrated) CPU value
    // in level AND colour; the SH only contributes the directional variation.
    vec3 skyCal = clamp(u_ambClear.rgb / max(eUp, vec3(1e-7)), vec3(0.3), vec3(3.0));
    vec3 skyClearN = shIrradiance(n) * skyCal;
    vec3 skyOcN = u_ambOvercast.rgb * (0.5 + 0.5 * n.y);
    vec3 irrSky = mix(skyClearN, skyOcN, ocLocal);
    vec3 skyUp = mix(eUp * skyCal, u_ambOvercast.rgb, ocLocal);
    // Bounce: radiance of the terrain this surface looks at (ground below, opposite slope across
    // the valley), lit by the per-pixel (alpenglow-coloured) sun/moon and the sky. The opposite
    // slope faces back towards us, so a shadowed face opposite a sunlit slope gets warm fill.
    vec3 gN = normalize(vec3(-n.x * 0.8, 1.0, -n.z * 0.8));
    float snowGround = u_season.y * smoothstep(u_season.x - 300.0, u_season.x + 300.0, wpos.y);
    vec3 rhoG = mix(u_bounce.rgb, vec3(0.72, 0.75, 0.8), snowGround * 0.8);
    if (mat == MAT_DEFAULT || mat == MAT_SNOW || mat == MAT_FOLIAGE) rhoG = mix(rhoG, min(albedo, vec3(0.85)), 0.35);
    // Painted / built surfaces: the bounce reaches them from a wide, mixed surround, not from pure
    // meadow – keep only a hint of its hue so that white undersides (wings) do not turn olive.
    if (mat == MAT_DEFAULT) rhoG = mix(vec3(dot(rhoG, vec3(0.2126, 0.7152, 0.0722))), rhoG, 0.35);
    vec3 eGround = (EsunU * (csSun * max(dot(gN, u_sunDir.xyz), 0.0)) + EmoonU * (csMoon * max(dot(gN, u_moonDir.xyz), 0.0))) * u_contact.w + skyUp;
    vec3 Lground = rhoG * eGround / PI; // radiance of the surrounding terrain
    // Occluded sky directions (AO) do not see black – they see the surrounding terrain (about half
    // of it sunlit): the occluded part of the sky irradiance is replaced by terrain radiance. In deep
    // alpine valleys this turns part of the blue sky fill into neutral/warm terrain light.
    vec3 aoMB = aoMultiBounce(ao, diff);
    // (terrain scale only: near-field AO – aircraft belly, eaves – stays a real occlusion)
    vec3 irrOcc = Lground * (PI * (0.5 + 0.5 * n.y) * 0.5 * u_bounce.w * smoothstep(150.0, 1500.0, dist));
    vec3 irr = irrSky * aoMB + irrOcc * (vec3(1.0) - aoMB) + Lground * (PI * (0.5 - 0.5 * n.y) * u_bounce.w) * aoMB;
    vec3 kdA = vec3(1.0) - envBRDFApprox(f0, rough, NoV);
    vec3 ambDiff = diff * irr / PI * kdA;
    if (mat == MAT_FOLIAGE) ambDiff *= 1.15;
    // specular ambient: sky along the reflection vector, roughness-blurred
    vec3 Rv = reflect(-v, n);
    vec3 skyR = atmoSkyRadianceLod(Rv, rough * u_atmo.w);
    skyR = mix(skyR, ambSky / PI, ocLocal * 0.8);
    if (Rv.y < 0.0) skyR = mix(skyR, Lground, clamp(-Rv.y * 4.0, 0.0, 1.0));
    float a = rough * rough;
    float specOcc = clamp(pow(NoV + ao, exp2(-16.0 * a - 1.0)) - 1.0 + ao, 0.0, 1.0);
    vec3 envB = envBRDFApprox(f0, rough, NoV);
    if (mat == MAT_GLASS) envB = vec3(F_Schlick1(0.05, NoV)) * 1.4;
    vec3 ambSpec = skyR * envB * specOcc;
    if (mat == MAT_AIRCRAFT) {
      float Fc = F_Schlick1(0.04, NoV);
      ambSpec = ambSpec * (1.0 - Fc) + atmoSkyRadianceLod(Rv, 0.4) * Fc * specOcc;
    }
    col += ambDiff + ambSpec;
  }
  col += albedo * emissive * EMISSIVE_RADIANCE;
  col = atmoApplyAerial(col, v_uv, dist);
  if (any(isnan(col)) || any(isinf(col))) col = vec3(0.0);
  o_color = vec4(min(col, vec3(60000.0)), 1.0);
}`;

// Order-2 SH projection of the upper-hemisphere sky radiance (sky-view LUT, prefiltered mip) into a
// 9x1 target: fragment i = coefficient i (rgb). Mid-point quadrature, mirrors projectUpperHemisphere() in sh.ts.
export const SKYSH_FS = /* glsl */ `
#include <atmosphere>
out vec4 o_color;
float shBasis(int i, vec3 d) {
  if (i == 0) return 0.282095;
  if (i == 1) return 0.488603 * d.x;
  if (i == 2) return 0.488603 * d.y;
  if (i == 3) return 0.488603 * d.z;
  if (i == 4) return 1.092548 * d.x * d.y;
  if (i == 5) return 1.092548 * d.y * d.z;
  if (i == 6) return 0.315392 * (3.0 * d.y * d.y - 1.0);
  if (i == 7) return 1.092548 * d.x * d.z;
  return 0.546274 * (d.x * d.x - d.z * d.z);
}
void main() {
  int idx = int(gl_FragCoord.x);
  const int NT = 16;
  const int NP = 32;
  const float dT = 1.5707963 / 16.0;
  const float dP = 6.2831853 / 32.0;
  vec3 acc = vec3(0.0);
  for (int a = 0; a < NT; a++) {
    float th = (float(a) + 0.5) * dT;
    float st = sin(th), ct = cos(th);
    float wgt = st * dT * dP;
    for (int b = 0; b < NP; b++) {
      float ph = (float(b) + 0.5) * dP;
      vec3 d = vec3(st * cos(ph), ct, st * sin(ph));
      acc += atmoSkyRadianceLod(d, 2.0) * (shBasis(idx, d) * wgt);
    }
  }
  o_color = vec4(acc, 1.0);
}`;
