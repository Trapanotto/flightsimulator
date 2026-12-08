// GLSL for the post stage (GLSL ES 3.00 bodies; Program adds the header).
import { METER, NIGHT_LOOK } from './curves';

const f = (x: number) => {
  const s = String(x);
  return /[.eE]/.test(s) ? s : s + '.0';
};
const v3 = (a: readonly number[]) => `vec3(${f(a[0])}, ${f(a[1])}, ${f(a[2])})`;

// ------------------------------------------------------------------ bloom: 13-tap downsample (CoD AW)
// First pass (from the HDR scene): sanitise, then limit every tap's EXPOSED luminance with a soft
// knee (bloomSoftKnee() in curves.ts) – a 2000-radiance runway light, additive fire particles (they
// are part of the HDR target) or a fireball can feed the glow with at most ~bloomMax display units,
// so energy-conserving bloom never floods the frame – and Karis-weight in exposed units.
// The exposure is the previous frame's adapted value. Alpha carries the UNLIMITED luminance
// (plain 13-tap average) down the chain for the exposure meter, so the meter still sees how bright
// a flash really is and can react to it.
export const DOWN_FS = /* glsl */ `
#include <frame>
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_src;
uniform sampler2D u_adapt; // 1x1 eye adaptation (g = exposure), previous frame
uniform vec2 u_texel;   // source texel size
uniform float u_first;  // 1 = first pass from the HDR scene (sanitise + limit + Karis average)
uniform vec4 u_expo;    // x auto exposure on, y manual exposure, z 2^bias
uniform vec4 u_lim;     // x knee (exposed lum), y max (exposed lum), z Karis scale (exposed lum)
float g_expo;
float bloomLimit(float l) {
  float r = max(u_lim.y - u_lim.x, 1e-4);
  return l <= u_lim.x ? l : u_lim.x + r * (1.0 - exp(-(l - u_lim.x) / r));
}
// rgb = (limited) colour for the bloom, a = unlimited luminance for the meter
vec4 tap(vec2 o) {
  vec4 t = textureLod(u_src, v_uv + o * u_texel, 0.0);
  if (u_first > 0.5) {
    vec3 c = t.rgb;
    bvec3 bad = bvec3(isnan(c.r) || isinf(c.r), isnan(c.g) || isinf(c.g), isnan(c.b) || isinf(c.b));
    c = any(bad) ? vec3(0.0) : clamp(c, vec3(0.0), vec3(60000.0));
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float le = lum * g_expo;
    if (le > u_lim.x) c *= bloomLimit(le) / le;
    return vec4(c, lum);
  }
  return t;
}
float kw(vec3 c) { return 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)) * g_expo * u_lim.z); }
void main() {
  g_expo = 0.0;
  if (u_first > 0.5) {
    float e = u_expo.x > 0.5 ? texelFetch(u_adapt, ivec2(0, 0), 0).g : u_expo.y;
    e *= u_expo.z * u_misc.x;
    // adaptation not yet valid (first frame): a typical daylight exposure, never "no limit"
    g_expo = (isnan(e) || isinf(e) || e <= 0.0) ? 0.3 : e;
  }
  vec4 a = tap(vec2(-2.0, 2.0)), b = tap(vec2(0.0, 2.0)), c = tap(vec2(2.0, 2.0));
  vec4 d = tap(vec2(-2.0, 0.0)), e = tap(vec2(0.0, 0.0)), f = tap(vec2(2.0, 0.0));
  vec4 g = tap(vec2(-2.0, -2.0)), h = tap(vec2(0.0, -2.0)), i = tap(vec2(2.0, -2.0));
  vec4 j = tap(vec2(-1.0, 1.0)), k = tap(vec2(1.0, 1.0));
  vec4 l = tap(vec2(-1.0, -1.0)), m = tap(vec2(1.0, -1.0));
  vec4 g0 = (a + b + d + e) * 0.25;
  vec4 g1 = (b + c + e + f) * 0.25;
  vec4 g2 = (d + e + g + h) * 0.25;
  vec4 g3 = (e + f + h + i) * 0.25;
  vec4 g4 = (j + k + l + m) * 0.25;
  float meter = (g0.a + g1.a + g2.a + g3.a) * 0.125 + g4.a * 0.5;
  float w0 = 0.125, w1 = 0.125, w2 = 0.125, w3 = 0.125, w4 = 0.5;
  if (u_first > 0.5) { w0 *= kw(g0.rgb); w1 *= kw(g1.rgb); w2 *= kw(g2.rgb); w3 *= kw(g3.rgb); w4 *= kw(g4.rgb); }
  vec3 r = (g0.rgb * w0 + g1.rgb * w1 + g2.rgb * w2 + g3.rgb * w3 + g4.rgb * w4) / (w0 + w1 + w2 + w3 + w4);
  o_color = vec4(r, min(meter, 60000.0));
}`;

// ------------------------------------------------------------------ bloom: 3x3 tent upsample + lerp with the current level
export const UP_FS = /* glsl */ `
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_low;
uniform sampler2D u_cur;
uniform vec2 u_lowTexel;
uniform float u_scatter;
void main() {
  vec2 t = u_lowTexel;
  vec3 s = textureLod(u_low, v_uv + vec2(-t.x, t.y), 0.0).rgb
         + textureLod(u_low, v_uv + vec2(0.0, t.y), 0.0).rgb * 2.0
         + textureLod(u_low, v_uv + vec2(t.x, t.y), 0.0).rgb
         + textureLod(u_low, v_uv + vec2(-t.x, 0.0), 0.0).rgb * 2.0
         + textureLod(u_low, v_uv, 0.0).rgb * 4.0
         + textureLod(u_low, v_uv + vec2(t.x, 0.0), 0.0).rgb * 2.0
         + textureLod(u_low, v_uv + vec2(-t.x, -t.y), 0.0).rgb
         + textureLod(u_low, v_uv + vec2(0.0, -t.y), 0.0).rgb * 2.0
         + textureLod(u_low, v_uv + vec2(t.x, -t.y), 0.0).rgb;
  s *= 1.0 / 16.0;
  o_color = vec4(mix(textureLod(u_cur, v_uv, 0.0).rgb, s, u_scatter), 1.0);
}`;

// ------------------------------------------------------------------ auto exposure
// From a small bloom level (alpha = unlimited luminance) -> 64x32 RGBA32F:
// x = log2 L, y = centre weight, z = L.
export const LUM_FS = /* glsl */ `
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_src;
void main() {
  float l = clamp(textureLod(u_src, v_uv, 0.0).a, 1e-6, 1e5);
  vec2 q = (v_uv - 0.5) * vec2(1.6, 1.0);
  float w = 0.4 + exp(-dot(q, q) * 6.0);
  o_color = vec4(log2(l), w, l, 1.0);
}`;

// Temporal eye adaptation -> 1x1 RGBA32F: x = adapted log2 luminance, y = exposure, z = target log2 L.
// Mirrors meterBand() / steadyExposure() / adaptRate() in curves.ts. dt is REAL time (works while
// the sim is paused).
//  - percentile-band meter: a weighted log2-luminance histogram of the 64x32 meter grid; only the
//    band between the u_adapt2.z and u_adapt2.w weight fractions is averaged, so single lamps,
//    runway lights, the sun disc or emissive signs (top 10 %) never pull the exposure down and a
//    black sky / deep shadow (bottom 30 %) never pushes it up;
//  - highlight cap: the adapted luminance never drops more than u_adapt2.y stops below the band's
//    LINEAR mean → a fireball filling a large part of the frame pulls the exposure down;
//  - large jumps adapt much faster (a flash is handled within ~0.1 s, back down within ~0.5 s);
//  - dark adaptation: below the night knee the exposure rises faster (u_adapt3), up to the ceiling
//    u_adapt2.x.
export const ADAPT_FS = /* glsl */ `
out vec4 o_color;
uniform sampler2D u_lum;   // meter grid (LUM_FS)
uniform sampler2D u_prev;  // 1x1 previous result
uniform ivec2 u_lumSize;   // meter grid size
uniform vec4 u_adapt;      // x speed to brighter (1/s), y speed to darker (1/s), z real dt (s), w reset
uniform vec4 u_range;      // x min log2 L, y max log2 L, z key, w compensation power
uniform vec4 u_adapt2;     // x max exposure, y highlight cap (stops below the band mean), z low / w high band fraction
uniform vec4 u_adapt3;     // x night compensation power, y night knee (log2 L)
#define METER_BINS ${METER.bins}
const float METER_MIN = ${f(METER.minLog2)};
const float METER_INV_W = ${f(METER.bins / (METER.maxLog2 - METER.minLog2))};
void main() {
  float hw[METER_BINS];
  float hl[METER_BINS];
  float hm[METER_BINS];
  for (int b = 0; b < METER_BINS; b++) { hw[b] = 0.0; hl[b] = 0.0; hm[b] = 0.0; }
  float total = 0.0;
  int n = u_lumSize.x * u_lumSize.y;
  for (int i = 0; i < n; i++) {
    vec4 t = texelFetch(u_lum, ivec2(i % u_lumSize.x, i / u_lumSize.x), 0);
    int b = int(clamp(floor((t.x - METER_MIN) * METER_INV_W), 0.0, float(METER_BINS - 1)));
    hw[b] += t.y;
    hl[b] += t.y * t.x;
    hm[b] += t.y * t.z;
    total += t.y;
  }
  float lo = u_adapt2.z * total, hi = u_adapt2.w * total;
  float cum = 0.0, sw = 0.0, sl = 0.0, sm = 0.0;
  for (int b = 0; b < METER_BINS; b++) {
    float w = hw[b];
    float take = clamp(min(cum + w, hi) - max(cum, lo), 0.0, w);
    if (take > 0.0) {
      float fr = take / w;
      sw += take; sl += hl[b] * fr; sm += hm[b] * fr;
    }
    cum += w;
  }
  float target = sw > 0.0 ? sl / sw : 0.0;
  float meanLin = sw > 0.0 ? sm / sw : 1.0;
  target = max(target, log2(max(meanLin, 1e-9)) - u_adapt2.y);
  target = clamp(target, u_range.x, u_range.y);
  float prev = texelFetch(u_prev, ivec2(0, 0), 0).r;
  float dd = target - prev;
  float rate = dd > 0.0 ? u_adapt.x * (1.0 + max(0.0, dd - 1.5)) : u_adapt.y * (1.0 + 0.5 * max(0.0, -dd - 2.0));
  float k = (u_adapt.w > 0.5 || isnan(prev) || isinf(prev)) ? 1.0 : 1.0 - exp(-u_adapt.z * rate);
  float L = mix(prev, target, k);
  if (isnan(L) || isinf(L)) L = target;
  // key / L^c, steeper (u_adapt3.x) below the night knee u_adapt3.y (exposureFromLog2() in curves.ts)
  float logE = L >= u_adapt3.y ? -u_range.w * L : -u_range.w * u_adapt3.y - u_adapt3.x * (L - u_adapt3.y);
  float exposure = min(u_range.z * exp2(logE), u_adapt2.x);
  o_color = vec4(L, exposure, target, 1.0);
}`;

// ------------------------------------------------------------------ tonemap (AgX + mid-tone contrast) + local contrast + grading + vignette + CA + dither
export const TONEMAP_FS = /* glsl */ `
#include <frame>
#include <noise>
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_hdr;
uniform sampler2D u_bloom;
uniform sampler2D u_adapt;
uniform sampler2D u_local; // blurred scene (bloom chain level 2) for local contrast
uniform vec4 u_p3;   // x local contrast strength (stops per stop), y mid-tone contrast, z mid-tone width (AgX log units)
uniform vec4 u_p0;   // x bloom intensity, y exposure multiplier (2^bias), z auto exposure on, w manual exposure
uniform vec4 u_p1;   // x vignette, y chromatic aberration (px at the corner), z saturation, w contrast (AgX look power)
uniform vec4 u_p2;   // x dither amplitude (LSB), y = 1/width, z = 1/height, w black point (display-linear)
uniform vec4 u_p4;   // night vision: x scotopic strength, y/z adapted log2 L of full night / of none, w highlight slope at night
uniform mat3 u_wb;   // camera white balance (Bradford CAT to the scene illuminant, whiteBalanceMatrix() in curves.ts)
uniform vec3 u_lift;
uniform vec3 u_gamma;
uniform vec3 u_gain;

// AgX (Troy Sobotka), minimal polynomial fit by Benjamin Wrensch.
vec3 agxContrast(vec3 x) {
  vec3 x2 = x * x;
  vec3 x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
// Mid-tone contrast around middle grey in AgX log space (agxMidContrast() in curves.ts):
// identity towards black and white → more punch without crushing shadows or burning snow.
vec3 agxMidContrast(vec3 v, float k, float sigma) {
  const float pivot = (-2.4739312 + 12.47393) / (4.026069 + 12.47393);
  vec3 x = v - pivot;
  return v + (k - 1.0) * x * exp(-(x * x) / (sigma * sigma));
}
vec3 agx(vec3 v, float k, float sigma) {
  const mat3 m = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                      0.0784335999999992, 0.878468636469772, 0.0784336,
                      0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const float minEv = -12.47393;
  const float maxEv = 4.026069;
  v = m * v;
  v = clamp(log2(max(v, vec3(1e-10))), minEv, maxEv);
  v = (v - minEv) / (maxEv - minEv);
  v = clamp(agxMidContrast(v, k, sigma), 0.0, 1.0);
  return agxContrast(v);
}
// Look: power + saturation; the saturation boost is confined to the mid-tones (midSaturationMask()
// in curves.ts) – blue shadows are not deepened and highlights keep AgX's graceful path to white.
vec3 agxLook(vec3 v, float sat, float power) {
  float l = dot(v, vec3(0.2126, 0.7152, 0.0722));
  v = pow(max(v, vec3(0.0)), vec3(power));
  float lp = pow(max(l, 0.0), power);
  float m = smoothstep(0.02, 0.18, lp) * (1.0 - smoothstep(0.6, 0.95, lp));
  return lp + mix(1.0, sat, m) * (v - lp);
}
vec3 agxEotf(vec3 v) {
  const mat3 mi = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                       -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                       -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  return mi * v;
}
vec3 srgbOetf(vec3 c) {
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
  return mix(hi, lo, vec3(lessThanEqual(c, vec3(0.0031308))));
}
// Dark adaptation (nightVision() in curves.ts): highlight compression above the knee (the eye
// adapts locally to lamps) and mesopic rod vision for the dim parts – desaturated, reds darker
// (Purkinje), slightly blue. c = exposed linear rgb, night = 0..1 from the adapted luminance.
vec3 nightVision(vec3 c, float night) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float e = log2(max(l, 1e-10) / 0.18) - ${f(NIGHT_LOOK.knee)};
  if (e > 0.0) {
    float g = exp2(e * (mix(1.0, u_p4.w, night) - 1.0));
    c *= g;
    l *= g;
  }
  float m = u_p4.x * night * (1.0 - smoothstep(${f(NIGHT_LOOK.mesopic[0])}, ${f(NIGHT_LOOK.mesopic[1])}, l));
  float rod = max(dot(c, ${v3(NIGHT_LOOK.rod)}), 0.0);
  return mix(c, rod * ${v3(NIGHT_LOOK.tint)}, m);
}
vec3 sanitize(vec3 c) {
  bvec3 bad = bvec3(isnan(c.r) || isinf(c.r), isnan(c.g) || isinf(c.g), isnan(c.b) || isinf(c.b));
  return any(bad) ? vec3(0.0) : clamp(c, vec3(0.0), vec3(65000.0));
}
void main() {
  vec3 c;
  if (u_p1.y > 0.0) {
    vec2 dir = (v_uv - 0.5) * 2.0 * u_p1.y * u_p2.yz;
    c = vec3(textureLod(u_hdr, v_uv + dir, 0.0).r, textureLod(u_hdr, v_uv, 0.0).g, textureLod(u_hdr, v_uv - dir, 0.0).b);
  } else {
    c = textureLod(u_hdr, v_uv, 0.0).rgb;
  }
  c = sanitize(c);
  if (u_p0.x > 0.0) c = mix(c, textureLod(u_bloom, v_uv, 0.0).rgb, u_p0.x);
  c = max(u_wb * c, vec3(0.0));
  vec4 adaptState = texelFetch(u_adapt, ivec2(0, 0), 0);
  float exposure = (u_p0.z > 0.5 ? adaptState.g : u_p0.w) * u_p0.y * u_misc.x;
  c *= exposure;
  float night = u_p0.z > 0.5 ? 1.0 - smoothstep(u_p4.y, u_p4.z, adaptState.r) : 0.0;
  if (night > 0.001) c = nightVision(c, night);
  // subtle local contrast (localContrastStops() in curves.ts): detail relative to the blurred
  // neighbourhood, windowed so silhouettes get no halos; positive gain fades out in highlights.
  if (u_p3.x > 0.0) {
    float lc = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float lb = dot(textureLod(u_local, v_uv, 0.0).rgb, vec3(0.2126, 0.7152, 0.0722)) * exposure;
    if (lc > 1e-6 && lb > 1e-6) {
      float dd = clamp(log2(lc / lb), -4.0, 4.0);
      float gain = u_p3.x * dd * exp(-dd * dd * 0.32);
      if (gain > 0.0) gain *= 1.0 - smoothstep(1.0, 3.0, lc);
      c *= exp2(gain);
    }
  }
  vec2 q = v_uv - 0.5;
  c *= 1.0 - u_p1.x * smoothstep(0.05, 0.6, dot(q, q) * 1.6);

  vec3 t = agx(c, u_p3.y, u_p3.z);
  t = agxLook(t, u_p1.z, u_p1.w);
  t = agxEotf(t);
  t = pow(clamp(t, 0.0, 1.0), vec3(2.2));         // display-encoded -> display-linear
  // black point (removes AgX's milky toe by day); dark-adapted, the toe is where the scene lives
  float bp = u_p2.w * (1.0 - ${f(NIGHT_LOOK.blackPointFade)} * night);
  t = max(t - bp, vec3(0.0)) / (1.0 - bp);
  t = u_gain * (t + u_lift * (1.0 - t));          // lift / gain
  t = pow(max(t, vec3(0.0)), 1.0 / max(u_gamma, vec3(0.01)));
  vec3 s = srgbOetf(clamp(t, 0.0, 1.0));

  // triangular-PDF dither (+-1 LSB), varies per frame
  vec2 fo = vec2(fract(u_time.z * 0.618034), fract(u_time.z * 0.754877)) * 113.0;
  float n = hash12(gl_FragCoord.xy + fo) + hash12(gl_FragCoord.xy + fo + vec2(37.13, 91.71)) - 1.0;
  s += n * (u_p2.x / 255.0);
  s = clamp(s, 0.0, 1.0);
  float luma = dot(s, vec3(0.299, 0.587, 0.114));
  o_color = vec4(s, luma);
}`;

// ------------------------------------------------------------------ FXAA 3.11 (quality, 12 search steps), luma in alpha
export const FXAA_FS = /* glsl */ `
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_tex;
uniform vec2 u_rcp; // 1 / size
const float EDGE_MAX = 0.125;
const float EDGE_MIN = 0.0312;
const float SUBPIX = 0.75;
float stepQ(int i) {
  if (i < 5) return 1.5;
  if (i == 5) return 2.0;
  if (i < 9) return 2.0;
  if (i == 9) return 4.0;
  return 8.0;
}
float L(vec2 uv) { return textureLod(u_tex, uv, 0.0).a; }
void main() {
  vec2 uv = v_uv;
  vec4 cM = textureLod(u_tex, uv, 0.0);
  float lC = cM.a;
  float lD = textureLodOffset(u_tex, uv, 0.0, ivec2(0, -1)).a;
  float lU = textureLodOffset(u_tex, uv, 0.0, ivec2(0, 1)).a;
  float lL = textureLodOffset(u_tex, uv, 0.0, ivec2(-1, 0)).a;
  float lR = textureLodOffset(u_tex, uv, 0.0, ivec2(1, 0)).a;
  float lMin = min(lC, min(min(lD, lU), min(lL, lR)));
  float lMax = max(lC, max(max(lD, lU), max(lL, lR)));
  float range = lMax - lMin;
  if (range < max(EDGE_MIN, lMax * EDGE_MAX)) { o_color = vec4(cM.rgb, 1.0); return; }
  float lDL = textureLodOffset(u_tex, uv, 0.0, ivec2(-1, -1)).a;
  float lUR = textureLodOffset(u_tex, uv, 0.0, ivec2(1, 1)).a;
  float lUL = textureLodOffset(u_tex, uv, 0.0, ivec2(-1, 1)).a;
  float lDR = textureLodOffset(u_tex, uv, 0.0, ivec2(1, -1)).a;
  float lDU = lD + lU;
  float lLR = lL + lR;
  float lLc = lDL + lUL;
  float lDc = lDL + lDR;
  float lRc = lDR + lUR;
  float lUc = lUR + lUL;
  float edgeH = abs(-2.0 * lL + lLc) + abs(-2.0 * lC + lDU) * 2.0 + abs(-2.0 * lR + lRc);
  float edgeV = abs(-2.0 * lU + lUc) + abs(-2.0 * lC + lLR) * 2.0 + abs(-2.0 * lD + lDc);
  bool horz = edgeH >= edgeV;
  float l1 = horz ? lD : lL;
  float l2 = horz ? lU : lR;
  float g1 = l1 - lC;
  float g2 = l2 - lC;
  bool steep1 = abs(g1) >= abs(g2);
  float gScaled = 0.25 * max(abs(g1), abs(g2));
  float stepLen = horz ? u_rcp.y : u_rcp.x;
  float lLocal;
  if (steep1) { stepLen = -stepLen; lLocal = 0.5 * (l1 + lC); } else { lLocal = 0.5 * (l2 + lC); }
  vec2 cuv = uv;
  if (horz) cuv.y += stepLen * 0.5; else cuv.x += stepLen * 0.5;
  vec2 off = horz ? vec2(u_rcp.x, 0.0) : vec2(0.0, u_rcp.y);
  vec2 uv1 = cuv - off;
  vec2 uv2 = cuv + off;
  float e1 = L(uv1) - lLocal;
  float e2 = L(uv2) - lLocal;
  bool r1 = abs(e1) >= gScaled;
  bool r2 = abs(e2) >= gScaled;
  if (!r1) uv1 -= off;
  if (!r2) uv2 += off;
  if (!(r1 && r2)) {
    for (int i = 2; i < 12; i++) {
      if (!r1) e1 = L(uv1) - lLocal;
      if (!r2) e2 = L(uv2) - lLocal;
      r1 = abs(e1) >= gScaled;
      r2 = abs(e2) >= gScaled;
      if (!r1) uv1 -= off * stepQ(i);
      if (!r2) uv2 += off * stepQ(i);
      if (r1 && r2) break;
    }
  }
  float d1 = horz ? (uv.x - uv1.x) : (uv.y - uv1.y);
  float d2 = horz ? (uv2.x - uv.x) : (uv2.y - uv.y);
  bool dir1 = d1 < d2;
  float dMin = min(d1, d2);
  float thick = d1 + d2;
  float pixOff = -dMin / max(thick, 1e-6) + 0.5;
  bool cSmaller = lC < lLocal;
  bool correct = ((dir1 ? e1 : e2) < 0.0) != cSmaller;
  float fOff = correct ? pixOff : 0.0;
  float lAvg = (1.0 / 12.0) * (2.0 * (lDU + lLR) + lLc + lRc);
  float sub1 = clamp(abs(lAvg - lC) / range, 0.0, 1.0);
  float sub2 = (-2.0 * sub1 + 3.0) * sub1 * sub1;
  fOff = max(fOff, sub2 * sub2 * SUBPIX);
  vec2 fuv = uv;
  if (horz) fuv.y += fOff * stepLen; else fuv.x += fOff * stepLen;
  o_color = vec4(textureLod(u_tex, fuv, 0.0).rgb, 1.0);
}`;

// ------------------------------------------------------------------ Catmull-Rom (9 bilinear taps) upscale
export const UPSCALE_FS = /* glsl */ `
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_src;
uniform vec2 u_srcSize;
void main() {
  vec2 sp = v_uv * u_srcSize;
  vec2 tp1 = floor(sp - 0.5) + 0.5;
  vec2 f = sp - tp1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 o12 = w2 / w12;
  vec2 t0 = (tp1 - 1.0) / u_srcSize;
  vec2 t3 = (tp1 + 2.0) / u_srcSize;
  vec2 t12 = (tp1 + o12) / u_srcSize;
  vec3 r = vec3(0.0);
  r += textureLod(u_src, vec2(t0.x, t0.y), 0.0).rgb * (w0.x * w0.y);
  r += textureLod(u_src, vec2(t12.x, t0.y), 0.0).rgb * (w12.x * w0.y);
  r += textureLod(u_src, vec2(t3.x, t0.y), 0.0).rgb * (w3.x * w0.y);
  r += textureLod(u_src, vec2(t0.x, t12.y), 0.0).rgb * (w0.x * w12.y);
  r += textureLod(u_src, vec2(t12.x, t12.y), 0.0).rgb * (w12.x * w12.y);
  r += textureLod(u_src, vec2(t3.x, t12.y), 0.0).rgb * (w3.x * w12.y);
  r += textureLod(u_src, vec2(t0.x, t3.y), 0.0).rgb * (w0.x * w3.y);
  r += textureLod(u_src, vec2(t12.x, t3.y), 0.0).rgb * (w12.x * w3.y);
  r += textureLod(u_src, vec2(t3.x, t3.y), 0.0).rgb * (w3.x * w3.y);
  o_color = vec4(clamp(r, 0.0, 1.0), 1.0);
}`;

// ------------------------------------------------------------------ RCAS sharpen (FSR1) + final write
export const FINAL_FS = /* glsl */ `
out vec4 o_color;
uniform sampler2D u_src;
uniform float u_sharp; // 0 = off .. 1 = max
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 mx = textureSize(u_src, 0) - 1;
  vec3 e = texelFetch(u_src, clamp(p, ivec2(0), mx), 0).rgb;
  if (u_sharp <= 0.0) { o_color = vec4(e, 1.0); return; }
  vec3 b = texelFetch(u_src, clamp(p + ivec2(0, 1), ivec2(0), mx), 0).rgb;
  vec3 d = texelFetch(u_src, clamp(p + ivec2(-1, 0), ivec2(0), mx), 0).rgb;
  vec3 f = texelFetch(u_src, clamp(p + ivec2(1, 0), ivec2(0), mx), 0).rgb;
  vec3 h = texelFetch(u_src, clamp(p + ivec2(0, -1), ivec2(0), mx), 0).rgb;
  vec3 mn4 = min(min(b, d), min(f, h));
  vec3 mx4 = max(max(b, d), max(f, h));
  vec3 hitMin = min(mn4, e) / max(4.0 * mx4, vec3(1e-4));
  vec3 hitMax = (1.0 - max(mx4, e)) / min(4.0 * mn4 - 4.0, vec3(-1e-4));
  vec3 lobeRGB = max(-hitMin, hitMax);
  float lobe = max(-0.1875, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * u_sharp;
  vec3 c = (lobe * (b + d + f + h) + e) / (4.0 * lobe + 1.0);
  o_color = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
