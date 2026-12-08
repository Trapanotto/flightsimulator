// GLSL for the volumetric cloud stage. All shaders are GLSL ES 3.00 bodies (Program adds the header).
import { registerChunk } from '../../core/gl';
import './coverage';
// registers <atmosphere> (aerial perspective for the USE_ATMO composite variant)
import '../lighting/chunks';

// ------------------------------------------------------------------ shared helpers
export const CLOUD_COMMON_GLSL = /* glsl */ `
#ifndef CLOUDCOMMON_CHUNK
#define CLOUDCOMMON_CHUNK
#include <frame>
float remap(float v, float l0, float h0, float l1, float h1) { return l1 + (v - l0) * (h1 - l1) / (h0 - l0); }
// Interleaved gradient noise (Jimenez).
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// Henyey-Greenstein, normalised (1/4pi).
float hg(float c, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (4.0 * PI * pow(max(1.0 + g2 - 2.0 * g * c, 1e-4), 1.5));
}
// Dual-lobe phase: strong, narrow forward lobe (silver lining in back light) + weak back lobe
// (glory side stays lit). k scales the anisotropy (multiple-scattering octaves get more isotropic).
float phaseDual(float c, float k) { return mix(hg(c, 0.82 * k), hg(c, -0.3 * k), 0.32); }
// Blue-noise value (64x64 tile) for an integer pixel, animated with the golden ratio offset.
float blueNoise(sampler2D bn, ivec2 p, float offset) { return fract(texelFetch(bn, p & 63, 0).r + offset); }
// Rejects NaN / Inf (one bad texel must never become a speck after premultiplied blending).
vec4 sanitize(vec4 v) {
  return (any(isnan(v)) || any(isinf(v))) ? vec4(0.0) : v;
}
// Vertical density profile by cloud type (0 stratus, 0.5 stratocumulus, 1 cumulus). Mirrors coverage.ts.
float heightProfile(float h, float type) {
  float strat = smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(0.18, 0.38, h));
  float sc = smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.45, 0.75, h));
  float cu = smoothstep(0.0, 0.1, h) * (1.0 - smoothstep(0.55, 1.0, h));
  return type < 0.5 ? mix(strat, sc, type * 2.0) : mix(sc, cu, type * 2.0 - 1.0);
}
// Curved-shell altitude along a camera ray: h(t) = camY + b t + a t^2, a = (1 - dy^2) / (2R), b = dy.
// Returns the t-interval where h(t) <= H for c = camY - H (empty interval: x > y).
vec2 belowInterval(float a, float b, float c) {
  const float BIG = 1e30;
  if (a < 1e-14) {
    if (abs(b) < 1e-9) return c <= 0.0 ? vec2(-BIG, BIG) : vec2(BIG, -BIG);
    float r = -c / b;
    return b > 0.0 ? vec2(-BIG, r) : vec2(r, BIG);
  }
  float disc = b * b - 4.0 * a * c;
  if (disc < 0.0) return vec2(BIG, -BIG);
  float s = sqrt(disc);
  float q = -0.5 * (b + (b >= 0.0 ? s : -s));
  float r0 = q / a;
  float r1 = abs(q) > 1e-20 ? c / q : r0;
  return vec2(min(r0, r1), max(r0, r1));
}
// Farthest scene depth of the 2x2 full-res block under half-res pixel hp.
float maxDepth2x2(sampler2D dtex, ivec2 hp, ivec2 fullSize) {
  ivec2 p = clamp(hp * 2, ivec2(0), fullSize - 2);
  float a = texelFetch(dtex, p, 0).r;
  float b = texelFetch(dtex, p + ivec2(1, 0), 0).r;
  float c = texelFetch(dtex, p + ivec2(0, 1), 0).r;
  float d = texelFetch(dtex, p + ivec2(1, 1), 0).r;
  return max(max(a, b), max(c, d));
}
// Linear distance (m) from a log2(distance + 1) value.
float unlog(float l) { return exp2(l) - 1.0; }
// Distance (m) from the camera to the scene along the pixel ray; sky = far plane.
float sceneDistance(vec2 uv, float d) { return d >= 0.99999 ? u_projParams.w : length(relPosFromDepth(uv, d)); }
#endif
`;
registerChunk('cloudcommon', CLOUD_COMMON_GLSL);

// ------------------------------------------------------------------ noise generation (init only)
// u_mode 0: 128^3 base shape  R = Perlin-Worley, G/B/A = Worley fbm at 4/8/16 cells
// u_mode 1: 32^3 detail       R/G/B = Worley fbm at 2/4/8 cells
// u_mode 2: 128^2 2D curl     RG = curl of tileable Perlin fbm (0.5 = zero)
export const NOISEGEN_FS = /* glsl */ `
in vec2 v_uv;
out vec4 o_color;
uniform float u_slice;
uniform int u_mode;

uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 cellHash(vec3 c, float period, uint seed) {
  vec3 w = mod(c, period);
  uvec3 h = pcg3d(uvec3(w + 0.5) + uvec3(seed * 131u, seed * 71u + 3u, seed * 29u + 11u));
  return vec3(h & uvec3(0xFFFFFFu)) * (1.0 / 16777216.0);
}
float worley(vec3 p, float period, uint seed) {
  vec3 id = floor(p);
  vec3 f = p - id;
  float md = 1e9;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z));
    vec3 d = o + cellHash(id + o, period, seed) - f;
    md = min(md, dot(d, d));
  }
  return 1.0 - clamp(sqrt(md), 0.0, 1.0);
}
float worleyFbm(vec3 p, float freq, uint seed) {
  return worley(p * freq, freq, seed) * 0.625
       + worley(p * freq * 2.0, freq * 2.0, seed + 1u) * 0.25
       + worley(p * freq * 4.0, freq * 4.0, seed + 2u) * 0.125;
}
float gcorner(vec3 i, vec3 f, vec3 o, float period, uint seed) {
  vec3 g = normalize(cellHash(i + o, period, seed) * 2.0 - 1.0 + vec3(1e-4));
  return dot(g, f - o);
}
float gradNoise(vec3 p, float period, uint seed) {
  vec3 i = floor(p);
  vec3 f = p - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = gcorner(i, f, vec3(0.0, 0.0, 0.0), period, seed);
  float n100 = gcorner(i, f, vec3(1.0, 0.0, 0.0), period, seed);
  float n010 = gcorner(i, f, vec3(0.0, 1.0, 0.0), period, seed);
  float n110 = gcorner(i, f, vec3(1.0, 1.0, 0.0), period, seed);
  float n001 = gcorner(i, f, vec3(0.0, 0.0, 1.0), period, seed);
  float n101 = gcorner(i, f, vec3(1.0, 0.0, 1.0), period, seed);
  float n011 = gcorner(i, f, vec3(0.0, 1.0, 1.0), period, seed);
  float n111 = gcorner(i, f, vec3(1.0, 1.0, 1.0), period, seed);
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
             mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
float perlinFbm(vec3 p, float freq, uint seed) {
  float s = 0.0, a = 1.0, norm = 0.0;
  for (int o = 0; o < 5; o++) {
    s += a * gradNoise(p * freq, freq, seed + uint(o));
    norm += a;
    a *= 0.5;
    freq *= 2.0;
  }
  return s / norm;
}
void main() {
  vec3 p = vec3(v_uv, u_slice);
  if (u_mode == 0) {
    float pn = clamp(perlinFbm(p, 4.0, 1u) * 0.9 + 0.5, 0.0, 1.0);
    float w4 = worleyFbm(p, 4.0, 10u);
    float pw = w4 + pn * (1.0 - w4); // remap(perlin, 0, 1, worleyFbm, 1)
    o_color = vec4(pw, w4, worleyFbm(p, 8.0, 20u), worleyFbm(p, 16.0, 30u));
  } else if (u_mode == 1) {
    o_color = vec4(worleyFbm(p, 2.0, 40u), worleyFbm(p, 4.0, 50u), worleyFbm(p, 8.0, 60u), 1.0);
  } else {
    float e = 1.0 / 128.0;
    vec3 q = vec3(v_uv, 0.0);
    float nx1 = perlinFbm(q + vec3(e, 0.0, 0.0), 4.0, 70u);
    float nx0 = perlinFbm(q - vec3(e, 0.0, 0.0), 4.0, 70u);
    float ny1 = perlinFbm(q + vec3(0.0, e, 0.0), 4.0, 70u);
    float ny0 = perlinFbm(q - vec3(0.0, e, 0.0), 4.0, 70u);
    vec2 curl = vec2(ny1 - ny0, nx0 - nx1) / (2.0 * e);
    float l = length(curl);
    curl = curl / (l + 1e-4) * min(l / 10.0, 1.0);
    o_color = vec4(curl * 0.5 + 0.5, 0.0, 1.0);
  }
}`;

// ------------------------------------------------------------------ weather map (per frame)
export const WEATHER_FS = /* glsl */ `
#include <frame>
#include <cloudcoverage>
in vec2 v_uv;
out vec4 o_color;
uniform vec4 u_rect; // xy = world xz of the texture's min corner, z = extent (m)
void main() {
  vec2 w = cloudWeatherAt(u_rect.xy + v_uv * u_rect.z);
  o_color = vec4(w, 0.0, 1.0);
}`;

// ------------------------------------------------------------------ raymarch (checkerboard / low res)
// One pixel of every NxN block of the half-res grid per frame. Output: premultiplied in-scattered
// radiance + opacity, and the transmittance-weighted mean / the front distance of the cloud along the
// ray (log2(m + 1)), which drive reprojection and the depth-aware upsample.
export const MARCH_FS = /* glsl */ `
#include <frame>
#include <cloudcommon>
in vec2 v_uv;
layout(location = 0) out vec4 o_color; // premultiplied radiance, a = 1 - transmittance
layout(location = 1) out vec4 o_depth; // x = log2(mean cloud distance + 1), y = log2(front distance + 1)
uniform sampler2D u_depth;
uniform sampler3D u_shape;
uniform sampler3D u_detail;
uniform sampler2D u_weatherTex;
uniform sampler2D u_curl;
uniform sampler2D u_blueNoise;
uniform vec4 u_checker;     // N, offset x, offset y, temporal jitter offset 0..1
uniform vec4 u_sizes;       // full w, h, half w, h
uniform vec4 u_weatherRect; // xy = rel xz of weather map min corner, z = 1/extent, w = max march distance
uniform vec3 u_shapeOrigin;
uniform vec3 u_detailOrigin;
uniform vec4 u_scales;      // x shape scale (1/m), y detail scale (1/m), z base step (m), w step growth (1/m)
uniform vec4 u_tune;        // x extinction (1/m), y sun intensity, z ambient intensity, w detail erosion
uniform vec4 u_tune2;       // x detail distance (m), y light step (m), z precipitation darkening, w shape texels per m
uniform vec4 u_quality;     // x light samples near, y light samples far, z fine-erosion distance (m), w fine-erosion strength
uniform vec4 u_lod;         // x = radians per half-res pixel, y = detail texels per m, z = empty-space step factor, w = near step (m)
uniform vec3 u_lightDir;
uniform vec3 u_lightBase;   // direct light colour at the cloud base altitude (+ LIGHT_EPS)
uniform vec3 u_lightLogGrad; // log((top + eps) / (base + eps)): light varies ~exponentially with altitude near the terminator
uniform vec3 u_skyTop;      // clear-sky irradiance above the layer
uniform vec3 u_baseGlow;    // upward irradiance from town lights at the cloud base (night skyglow)
uniform float u_colorScale; // radiance pre-scale of the RGBA16F cloud targets (keeps night values out of the fp16 denormal range)
uniform vec4 u_far;         // x = mean extinction of the distant deck (1/m, at full coverage), y/z = radial start/end (m) of the hand-over from marched clouds to the distant deck, w = coverage of the distant deck 0..1
uniform vec4 u_hang;        // x = depth of hanging scraps / virga below the base (layer fraction), y = their strength, z = base fade height (layer fraction), w = sky-occlusion strength

#ifndef MAX_STEPS
#define MAX_STEPS 96
#endif

const float LIGHT_EPS = 1e-5;
float g_base;
float g_invThick;

vec2 weatherAt(vec2 xz) {
  vec2 uv = (xz - u_weatherRect.xy) * u_weatherRect.z;
  vec2 w = textureLod(u_weatherTex, uv, 0.0).rg;
  // radial hand-over to the analytic distant deck (see farSigma) - never a ring or a square map edge
  w.x *= 1.0 - smoothstep(u_far.y, u_far.z, length(xz));
  return w;
}

// Density at the flat rel position f (x, altitude - camY, z); h = height in the layer (0 base, 1 top;
// slightly negative below the base where scraps / virga hang).
//  level 0: ground form (shape noise x weather coverage x height profile) - the part the cloud shadows
//           of the lighting stage reproduce - plus the hanging-scrap envelope; used for empty-space
//           skipping, so it is an upper bound of the refined density.
//  level 1: + curl-distorted Worley erosion (wispy base, billowy cauliflower tops), streaky scraps.
//  fineW  : 0..1 weight of a second, 3.3x finer Worley octave that rags the thin fringes (near only).
// The refinements only ever REMOVE density from the ground form.
float cloudDensity(vec3 f, float h, vec2 w, int level, float lod, float lodD, float fineW) {
  if (h >= 1.0 || h <= -u_hang.x) return 0.0;
  float cov = w.x;
  float prof = h > 0.0 ? heightProfile(h, w.y) : 0.0;
  // the underside zone: density ramps in over 100-200 m, scraps hang from the cloud column above
  bool lowZone = h < u_hang.z;
  float colProf = lowZone ? heightProfile(0.15, w.y) * u_hang.y : 0.0;
  if (cov * max(prof, colProf) < 0.003) return 0.0;
  vec4 s = textureLod(u_shape, f * u_scales.x + u_shapeOrigin, lod);
  float lowFbm = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  float shape = clamp((remap(s.r, lowFbm - 1.0, 1.0, 0.0, 1.0) - 0.55) * 2.2, 0.0, 1.0);
  float c = clamp(remap(shape * prof, 1.0 - cov, 1.0, 0.0, 1.0), 0.0, 1.0) * cov;
  // Underside: the onset height varies with the mid-size Worley cells (50..100 % of the fade height),
  // so the base has relief and never reads as one ruler-straight cut across the sky.
  float fadeH = u_hang.z * mix(0.5, 1.0, s.b);
  c *= smoothstep(0.0, fadeH, h);
  float scrap = 0.0;
  if (lowZone && u_hang.y > 0.0) {
    // cloud column above this point (ground form at h = 0.15), hanging down below the base
    float col = clamp(remap(shape * heightProfile(0.15, w.y), 1.0 - cov, 1.0, 0.0, 1.0), 0.0, 1.0) * cov;
    float below = smoothstep(-u_hang.x, 0.0, h);
    float inside = 1.0 - smoothstep(0.0, fadeH, h);
    scrap = col * u_hang.y * below * below * inside;
  }
  float dens0 = max(c, scrap);
  if (dens0 <= 0.0 || level == 0) return dens0;

  vec2 curl = textureLod(u_curl, f.xz * (u_scales.x * 1.7) + u_shapeOrigin.xz, 0.0).rg * 2.0 - 1.0;
  vec3 dp = f * u_scales.y + u_detailOrigin + vec3(curl.x, 0.0, curl.y) * (0.2 + 0.4 * (1.0 - clamp(h, 0.0, 1.0)));
  float hc = clamp(h, 0.0, 1.0);
  float eroded = 0.0;
  if (c > 0.0) {
    vec3 d = textureLod(u_detail, dp, lodD).rgb;
    float hf = d.r * 0.625 + d.g * 0.25 + d.b * 0.125;
    float hfRaw = hf;
    // wispy (plain Worley) at the base, billowy (inverted Worley) higher up; cumulus billows the most
    float billow = smoothstep(0.06, 0.3, hc) * mix(0.55, 1.0, w.y);
    hf = mix(hf, 1.0 - hf, billow);
    if (fineW > 0.0) {
      vec3 d2 = textureLod(u_detail, dp * 3.31 + vec3(0.37, 0.11, 0.73), lodD + 1.73).rgb;
      float hf2 = d2.r * 0.5 + d2.g * 0.3 + d2.b * 0.2;
      hf2 = mix(hf2, 1.0 - hf2, billow);
      // only the thin fringe is ragged; the dense core keeps its smooth billows
      float fringe = (1.0 - smoothstep(0.04, 0.4, c)) * fineW;
      hf = mix(hf, hf * 0.55 + hf2 * 0.45, fringe);
    }
    // erosion: strongest at the ragged base, a little weaker in the tops
    float ero = min(u_tune.w * mix(1.2, 0.9, smoothstep(0.0, 0.4, hc)), 0.9);
    eroded = max(remap(c, hf * ero, 1.0, 0.0, 1.0), 0.0);
    // ragged underside: the local onset is lifted by up to 1.3x the fade height where the plain
    // Worley detail is low (between its cells) -> pockets, lumps and frayed lower edges at the
    // 100-300 m scale on top of the slow undulation above; never a planar cut
    eroded *= smoothstep(0.0, fadeH, h - u_hang.z * 1.3 * pow(1.0 - hfRaw, 1.5));
  }
  if (scrap > 0.0) {
    // vertically stretched Worley: hanging tendrils / virga streaks instead of blobs
    vec3 ds = textureLod(u_detail, vec3(dp.x, dp.y * 0.22, dp.z) * 1.7 + vec3(0.53, 0.29, 0.17), lodD).rgb;
    float streak = ds.r * 0.6 + ds.g * 0.4;
    scrap *= smoothstep(0.45, 0.85, streak);
  }
  return max(eroded, scrap);
}

const float LSTEP[6] = float[6](1.0, 1.6, 2.6, 4.2, 6.8, 14.0);
// cumulative LSTEP: path length covered by the first n samples (index n)
const float LSUM[7] = float[7](0.0, 1.0, 2.6, 5.2, 9.4, 16.2, 30.2);
const vec3 CONE[6] = vec3[6](
  vec3(0.38, -0.65, 0.66), vec3(-0.73, 0.38, -0.57), vec3(0.15, 0.9, -0.41),
  vec3(-0.5, -0.28, 0.82), vec3(0.81, 0.35, 0.47), vec3(-0.12, -0.77, -0.63));

// Density integral (density * m) towards the light, cone sampled. With fewer samples the strides are
// stretched (sqrt) so far clouds still self-shadow over a similar distance.
float lightDepth(vec3 f, int nSteps, bool nearDetail, float lod0) {
  int n = clamp(nSteps, 1, 6);
  float stretch = sqrt(LSUM[6] / LSUM[n]);
  float tau = 0.0;
  float s = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= n) break;
    float ds = LSTEP[i] * u_tune2.y * stretch;
    float sc = s + 0.5 * ds;
    s += ds;
    vec3 p = f + u_lightDir * sc + CONE[i] * (sc * 0.3);
    float h = (p.y + u_camPos.y - g_base) * g_invThick;
    if (h <= 0.0 || h >= 1.0) continue;
    vec2 w = weatherAt(p.xz);
    tau += cloudDensity(p, h, w, (nearDetail && i < 2) ? 1 : 0, lod0 + float(i) * 0.5, lod0 + 1.3, 0.0) * ds;
  }
  return tau;
}

// Ray-march step length at distance t: finer near the camera (fly-through), growing with distance.
float stepLen(float t) {
  return max(u_scales.z * (1.0 + t * u_scales.w) * mix(0.35, 1.0, smoothstep(0.0, 800.0, t)), u_lod.w);
}

// Homogeneous stand-in for the cloud deck beyond the marched range: takes over exactly where the
// marched coverage fades out radially, so the layer continues to the horizon (into the haze) instead
// of ending in a line.
float farSigma(vec3 f, float h) {
  if (h <= 0.0 || h >= 1.0) return 0.0;
  return u_far.x * u_far.w * smoothstep(u_far.y, u_far.z, length(f.xz));
}

// Open-sky visibility from inside the cloud: optical depth of the column straight above (2 samples,
// same weather texel). Thick cores get dark bases, thin parts and gaps stay bright -> relief.
float skyVisibility(vec3 f, float h, vec2 w, float lod, float sigmaScale, float thick) {
  float tau = 0.0;
  float h1 = h + 0.1;
  float h2 = h + 0.32;
  if (h1 < 1.0) tau += cloudDensity(f + vec3(0.0, 0.1 * thick, 0.0), h1, w, 0, lod + 1.0, 0.0, 0.0) * 0.2;
  if (h2 < 1.0) tau += cloudDensity(f + vec3(0.0, 0.32 * thick, 0.0), h2, w, 0, lod + 1.5, 0.0, 0.0) * 0.3;
  tau *= thick * sigmaScale;
  // multiple scattering lets far more sky light through than Beer-Lambert: soft, floored response
  return mix(0.1, 1.0, exp(-tau * u_hang.w));
}

void main() {
  ivec2 lp = ivec2(gl_FragCoord.xy);
  int N = int(u_checker.x + 0.5);
  ivec2 hp = lp * N + ivec2(int(u_checker.y + 0.5), int(u_checker.z + 0.5));
  vec2 uv = (vec2(hp) * 2.0 + 1.0) / u_sizes.xy;
  // farthest surface of the 2x2 full-res block: the march covers every pixel of the block; the
  // composite cuts each full-res pixel back to its own surface (front distance, near cut).
  float dmax = maxDepth2x2(u_depth, hp, ivec2(u_sizes.xy));
  float sceneT = sceneDistance(uv, dmax);
  vec3 ray = viewRay(uv);
  float tEnd = min(sceneT, u_weatherRect.w);
  float camY = u_camPos.y;
  g_base = u_clouds.x;
  float top = max(u_clouds.y, u_clouds.x + 50.0);
  float thick = top - g_base;
  g_invThick = 1.0 / thick;
  // the march covers the layer plus the hanging scraps below its base
  float marchBase = g_base - u_hang.x * thick;

  o_color = vec4(0.0);
  float endLog = log2(tEnd + 1.0);
  o_depth = vec4(endLog, endLog, 0.0, 1.0);

  // In-layer intervals of the curved shell: {h <= top} minus {h < base}.
  float qa = (1.0 - ray.y * ray.y) * (0.5 / EARTH_R);
  vec2 T = belowInterval(qa, ray.y, camY - top);
  vec2 S = belowInterval(qa, ray.y, camY - marchBase);
  vec2 segA = T;
  vec2 segB = vec2(1.0, 0.0);
  if (S.x <= S.y) { segA = vec2(T.x, S.x); segB = vec2(S.y, T.y); }
  // in-layer path beyond the marched range (towards the horizon), for the distant deck
  float farEnd = min(sceneT, u_weatherRect.w * 4.0);
  float beyond = 0.0;
  if (sceneT > u_weatherRect.w) {
    beyond += max(min(segA.y, farEnd) - max(segA.x, tEnd), 0.0);
    beyond += max(min(segB.y, farEnd) - max(segB.x, tEnd), 0.0);
  }
  segA = vec2(max(segA.x, 0.0), min(segA.y, tEnd));
  segB = vec2(max(segB.x, 0.0), min(segB.y, tEnd));
  if (segA.x >= segA.y) { segA = segB; segB = vec2(1.0, 0.0); }
  if ((segA.x >= segA.y && beyond <= 0.0) || u_weather.x <= 0.001) return;

  float jitter = blueNoise(u_blueNoise, hp, u_checker.w);
  float coarse = u_lod.z;
  float cosT = dot(ray, u_lightDir);
  // multiple-scattering octaves (Wrenninge): energy 0.5^i, extinction 0.5^i, anisotropy 0.5^i
  float ph0 = phaseDual(cosT, 1.0);
  float ph1 = phaseDual(cosT, 0.5);
  float ph2 = phaseDual(cosT, 0.25);
  // powder (dark fringes / creases) is a back-light-free effect: strongest with the sun behind the
  // viewer, still ~60 % in side light, gone towards the sun (where the silver lining takes over)
  float powderMix = smoothstep(-0.1, 0.95, cosT);
  float powderLen = 3.0 * u_tune2.y;
  // rain clouds are optically thicker
  float sigmaScale = u_tune.x * u_clouds.z * (1.0 + 0.5 * u_weather.z);
  vec3 skyL = u_skyTop * (1.0 / PI);              // radiance of the open sky above the layer
  // ground bounce: the albedo of vegetation is green, but what reaches the base is a mix of many
  // surfaces diffused through the cloud - mostly neutral. Keep 30 % of its chroma.
  vec3 gnd = u_ambientGround.rgb;
  vec3 gndL = mix(vec3(dot(gnd, vec3(0.2126, 0.7152, 0.0722))), gnd, 0.3) * (1.0 / PI);
  float sunI = u_tune.y * PI;
  // colour of the distant deck before aerial perspective: sky-lit, weakly sun-lit cloud
  vec3 lightMid = max(u_lightBase * exp(u_lightLogGrad * 0.5) - LIGHT_EPS, vec3(0.0));
  vec3 farCol = (skyL * 0.55 + gndL * 0.2 + u_baseGlow * (0.3 / PI)) * u_tune.z + lightMid * (sunI * 0.05 * (0.4 + 0.6 * max(u_lightDir.y, 0.0)));

  float segStart = segA.x;
  float segEnd = segA.y;
  bool onB = false;
  float t = segStart + stepLen(segStart) * jitter;
  float trans = 1.0;
  vec3 lum = vec3(0.0);
  float dAcc = 0.0;
  float wAcc = 0.0;
  float front = -1.0;
  float farDone = 0.0;
  bool fine = false;
  int zeros = 0;

  for (int i = 0; i < MAX_STEPS; i++) {
    if (segStart >= segEnd) break;
    if (t >= segEnd) {
      if (!onB && segB.x < segB.y) {
        onB = true;
        segStart = segB.x;
        segEnd = segB.y;
        t = segStart + stepLen(segStart) * jitter;
        fine = false;
        zeros = 0;
        continue;
      }
      break;
    }
    float dt = stepLen(t);
    vec3 p = ray * t;
    vec3 f = vec3(p.x, p.y + dot(p.xz, p.xz) * (0.5 / EARTH_R), p.z);
    float h = (f.y + camY - g_base) * g_invThick;
    // distant-deck medium (only near the end of the marched range)
    float fs = farSigma(f, h);
    // (farDone: never integrate a span twice when the empty-space skip steps back)
    float spanEnd = min(t + dt * (fine ? 1.0 : coarse), segEnd);
    float segF = spanEnd - max(t, farDone);
    if (fs > 0.0 && segF > 0.0) {
      farDone = spanEnd;
      vec3 col = (1.0 - trans) > 0.05 ? mix(farCol, lum / (1.0 - trans), 0.5) : farCol;
      float ext = exp(-fs * segF);
      lum += trans * (1.0 - ext) * col;
      float wgt = trans * (1.0 - ext);
      dAcc += t * wgt;
      wAcc += wgt;
      if (front < 0.0) front = t;
      trans *= ext;
      if (trans < 0.005) break;
    }
    vec2 w = weatherAt(f.xz);
    float lod = clamp(log2(max(dt * u_tune2.w, 1e-3)), 0.0, 5.0);
    if (!fine) {
      // empty-space skipping with the cheap ground-form density
      if (cloudDensity(f, h, w, 0, lod, 0.0, 0.0) > 0.0) {
        fine = true;
        zeros = 0;
        // step back, keeping the per-pixel jitter phase (snapping to segStart would line up all
        // pixels on the base plane and print a hard horizontal edge)
        float tb = t - dt * coarse;
        t = tb > segStart ? tb : segStart + dt * jitter;
        continue;
      }
      t += dt * coarse;
      continue;
    }
    // lateral pixel footprint decides the detail mip (step length is the wrong measure for it)
    float lodD = max(log2(max(t * u_lod.x, 1e-3) * u_lod.y), 0.0);
    float fineW = u_quality.w * (1.0 - smoothstep(u_quality.z * 0.6, u_quality.z, t));
    float dens = cloudDensity(f, h, w, t < u_tune2.x ? 1 : 0, lod, lodD, fineW);
    if (dens > 0.0) {
      zeros = 0;
      if (front < 0.0) front = max(t - dt * 0.5, segStart);
      float sig = dens * sigmaScale;
      bool near = t < u_tune2.x * 0.5;
      int nl = int((t < u_tune2.x * 2.0 ? u_quality.x : u_quality.y) + 0.5);
      float tauL = lightDepth(f, nl, near, lod) * sigmaScale;
      float hc = clamp(h, 0.0, 1.0);
      // octaves a = 0.45 (energy), b = 0.4 (extinction): cores darker than with the classic 0.5/0.5,
      // thin rims keep their single-scattering brightness
      float sun = exp(-tauL) * ph0 + 0.45 * exp(-0.4 * tauL) * ph1 + 0.2 * exp(-0.16 * tauL) * ph2;
      float powder = mix(1.0 - exp(-sig * powderLen), 1.0, powderMix);
      // light colour at this altitude: a low sun reaches the base through more air -> warmer underside
      vec3 lightCol = max(u_lightBase * exp(u_lightLogGrad * hc) - LIGHT_EPS, vec3(0.0));
      // ambient: open sky from above (occluded by the actual cloud column overhead near the camera,
      // by a height estimate far away), neutralised ground bounce from below
      float skyVis = t < u_tune2.x * 2.0 ? skyVisibility(f, h, w, lod, sigmaScale, thick)
                                         : mix(0.2, 1.0, pow(hc, 0.75));
      // town light from below (night): lights the underside and the scraps, absorbed within the
      // lowest part of the cloud (~1/6 of the layer); keeps its warm sodium/LED colour
      vec3 glow = u_baseGlow * ((1.0 / PI) * exp(-hc * 6.0));
      vec3 amb = (skyL * skyVis + gndL * mix(0.45, 0.08, hc) + glow) * u_tune.z;
      float dark = 1.0 - u_tune2.z * mix(1.0, 0.35, hc);
      vec3 src = (lightCol * sunI * (sun * powder) + amb) * (dark * sig);
      // integrate only the part of the step that lies in front of the scene / segment end:
      // a full step behind a near surface is what made bright specks on dark cockpit panels
      float seg = min(dt, segEnd - t);
      float ext = exp(-sig * seg);
      lum += trans * (src - src * ext) / sig;
      float wgt = trans * (1.0 - ext);
      dAcc += t * wgt;
      wAcc += wgt;
      trans *= ext;
      if (trans < 0.005) break;
    } else {
      zeros += 1;
      if (zeros > 8) fine = false;
    }
    t += dt;
  }

  // distant deck beyond the marched range, analytically (homogeneous medium)
  if (beyond > 0.0 && trans >= 0.005) {
    vec3 col = (1.0 - trans) > 0.05 ? mix(farCol, lum / (1.0 - trans), 0.5) : farCol;
    float ext = exp(-u_far.x * u_far.w * beyond);
    float wgt = trans * (1.0 - ext);
    lum += wgt * col;
    dAcc += (tEnd + 0.5 * min(beyond, 1.0 / max(u_far.x * u_far.w, 1e-6))) * wgt;
    wAcc += wgt;
    if (front < 0.0 && wgt > 1e-4) front = tEnd;
    trans *= ext;
  }

  float alpha = 1.0 - trans;
  if (trans < 0.005) { lum /= max(alpha, 1e-4); alpha = 1.0; }
  if (alpha < 1e-4) return;
  float cd = wAcc > 1e-6 ? dAcc / wAcc : tEnd;
  if (front < 0.0) front = cd;
  // aerial perspective is applied in the composite (consistent with the sky / terrain haze)
  o_color = sanitize(vec4(lum * u_colorScale, alpha));
  o_depth = vec4(log2(cd + 1.0), log2(front + 1.0), 0.0, 1.0);
}`;

// ------------------------------------------------------------------ temporal reconstruction (half res)
// Fresh checkerboard pixels blend into the reprojected history; the others take the reprojected
// history, clipped to the (variance-tightened) neighbourhood of the current low-res march. History is
// rejected on disocclusion (scene depth mismatch) and trusted less the faster the image moves.
export const RECON_FS = /* glsl */ `
#include <frame>
#include <cloudcommon>
in vec2 v_uv;
layout(location = 0) out vec4 o_color;
layout(location = 1) out vec4 o_depth; // x = log2(cloud mean dist + 1), y = log2(scene dist + 1), z = log2(cloud front dist + 1)
uniform sampler2D u_march;
uniform sampler2D u_marchDepth;
uniform sampler2D u_histColor;
uniform sampler2D u_histDepth;
uniform sampler2D u_depth;
uniform vec4 u_checker;  // N, offset x, offset y, history valid
uniform vec4 u_sizes;    // full w, h, half w, h
uniform vec4 u_lowSize;  // low w, h, 1/w, 1/h
uniform vec4 u_motion;   // xyz = wind displacement this frame (m), w = fresh blend weight
uniform float u_histScale; // colour pre-scale of this frame / of the history frame
void main() {
  ivec2 hp = ivec2(gl_FragCoord.xy);
  int N = int(u_checker.x + 0.5);
  ivec2 o = ivec2(int(u_checker.y + 0.5), int(u_checker.z + 0.5));
  ivec2 lowMax = ivec2(u_lowSize.xy) - 1;
  vec2 uv = (vec2(hp) * 2.0 + 1.0) / u_sizes.xy;
  float dmax = maxDepth2x2(u_depth, hp, ivec2(u_sizes.xy));
  float sceneT = sceneDistance(uv, dmax);
  float sceneLog = log2(sceneT + 1.0);

  bool fresh = (hp.x % N) == o.x && (hp.y % N) == o.y;
  vec2 lf = vec2(hp - o) / float(N);
  ivec2 lc = clamp(ivec2(floor(lf + 0.5)), ivec2(0), lowMax);

  // neighbourhood statistics of the current march (min/max box + mean/variance)
  vec4 mn = vec4(1e9);
  vec4 mx = vec4(-1e9);
  vec4 m1 = vec4(0.0);
  vec4 m2 = vec4(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec4 c = texelFetch(u_march, clamp(lc + ivec2(x, y), ivec2(0), lowMax), 0);
      mn = min(mn, c);
      mx = max(mx, c);
      m1 += c;
      m2 += c * c;
    }
  }
  m1 *= 1.0 / 9.0;
  vec4 sd = sqrt(max(m2 * (1.0 / 9.0) - m1 * m1, vec4(0.0)));

  vec4 cur;
  vec2 cdep;
  if (fresh) {
    cur = texelFetch(u_march, lc, 0);
    cdep = texelFetch(u_marchDepth, lc, 0).xy;
  } else {
    vec2 luv = (lf + 0.5) * u_lowSize.zw;
    cur = textureLod(u_march, luv, 0.0);
    cdep = textureLod(u_marchDepth, luv, 0.0).xy;
  }

  // reproject: camera motion (u_camDelta = prevCamPos - camPos) + cloud advection with the wind
  vec3 ray = viewRay(uv);
  float cloudT = unlog(cdep.x);
  vec3 prevRel = ray * cloudT - u_camDelta.xyz - u_motion.xyz;
  vec4 pc = u_prevViewProj * vec4(prevRel, 1.0);
  bool valid = u_checker.w > 0.5 && pc.w > 1e-4;
  vec4 hist = vec4(0.0);
  float speed = 0.0;
  if (valid) {
    vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
    speed = length((puv - uv) * u_sizes.zw); // half-res pixels per frame
    if (puv.x < 0.0 || puv.y < 0.0 || puv.x > 1.0 || puv.y > 1.0) {
      valid = false;
    } else {
      // disocclusion: history must have seen the same scene surface (depth in log2 metres)
      float hd = textureLod(u_histDepth, puv, 0.0).y;
      float expectPrev = log2(length(ray * sceneT - u_camDelta.xyz) + 1.0);
      if (abs(hd - expectPrev) > 0.2) valid = false;
      else { hist = sanitize(textureLod(u_histColor, puv, 0.0)); hist.rgb *= u_histScale; }
    }
  }

  // fast motion: tighter clip box and more weight on the current frame (no ghost trails)
  float motion = smoothstep(1.5, 16.0, speed);
  float gam = mix(2.5, 1.0, motion);
  vec4 lo = max(mn, m1 - sd * gam);
  vec4 hi = min(mx, m1 + sd * gam);
  vec4 res;
  if (!valid) {
    res = cur;
  } else if (fresh) {
    res = mix(clamp(hist, lo, hi), cur, mix(u_motion.w, 0.85, motion));
  } else {
    vec4 pad = (hi - lo) * (0.1 * (1.0 - motion));
    res = mix(clamp(hist, lo - pad, hi + pad), cur, motion * 0.6);
  }
  res = sanitize(max(res, vec4(0.0)));
  res.a = min(res.a, 1.0);
  o_color = res;
  o_depth = vec4(cdep.x, sceneLog, cdep.y, 1.0);
}`;

// ------------------------------------------------------------------ screen-space god rays (quarter res)
// Radial visibility integral towards the sun (light shafts through cloud gaps / around terrain), only
// where the region around the sun is PARTLY occluded (a fully visible sun already has its aureole in
// the sky model, a fully hidden one casts no shafts). 48 blue-noise jittered taps, then blended with
// the sun-motion-reprojected previous result, so no individual streaks or noise survive.
export const RAYS_FS = /* glsl */ `
#include <frame>
#include <cloudcommon>
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_depth;
uniform sampler2D u_cloud;
uniform sampler2D u_blueNoise;
uniform sampler2D u_rayHist;
uniform vec4 u_sun;       // xy = sun uv, z = weight, w = aspect (w/h)
uniform vec4 u_rayParams; // x = temporal blue-noise offset, y = weight of the new frame (1 = no history), zw = sun uv motion this frame

// visibility of the sun through pixel p; 'outside' = value for off-screen positions
float visAt(vec2 p, float outside) {
  if (p.x < 0.0 || p.y < 0.0 || p.x > 1.0 || p.y > 1.0) return outside;
  float sky = textureLod(u_depth, p, 0.0).r >= 0.99999 ? 1.0 : 0.0;
  return sky * (1.0 - textureLod(u_cloud, p, 0.0).a);
}

void main() {
  // partial occlusion of the region around the sun (same for every pixel; 17 taps)
  vec2 asp = vec2(1.0 / u_sun.w, 1.0);
  // off-screen parts count as open sky (unknown, must not fake a partial occlusion at the border)
  float m = visAt(u_sun.xy, 1.0);
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.7853982 + 0.3927;
    vec2 o = vec2(cos(a), sin(a)) * asp;
    m += visAt(u_sun.xy + o * 0.05, 1.0) + visAt(u_sun.xy + o * 0.12, 1.0);
  }
  m *= 1.0 / 17.0;
  float partial = clamp(4.0 * m * (1.0 - m), 0.0, 1.0);

  float r = 0.0;
  if (partial > 0.002) {
    const int TAPS = 48;
    vec2 stepv = (u_sun.xy - v_uv) * (0.9 / float(TAPS));
    float jit = blueNoise(u_blueNoise, ivec2(gl_FragCoord.xy), u_rayParams.x);
    vec2 p = v_uv + stepv * jit;
    float acc = 0.0;
    for (int i = 0; i < TAPS; i++) {
      vec2 dd = (p - u_sun.xy) * vec2(u_sun.w, 1.0);
      acc += visAt(p, 0.0) * exp(-dot(dd, dd) * 10.0);
      p += stepv;
    }
    r = min(acc / float(TAPS), 1.0) * u_sun.z * partial;
  }
  // temporal smoothing; the history is shifted with the sun (camera rotation)
  vec2 huv = v_uv - u_rayParams.zw;
  bool inside = huv.x >= 0.0 && huv.y >= 0.0 && huv.x <= 1.0 && huv.y <= 1.0;
  float hist = inside ? textureLod(u_rayHist, huv, 0.0).r : r;
  float res = mix(hist, r, inside ? u_rayParams.y : 1.0);
  res = (isnan(res) || isinf(res)) ? 0.0 : clamp(res, 0.0, 1.0);
  o_color = vec4(res, res, res, 1.0);
}`;

// ------------------------------------------------------------------ composite (full res, premultiplied over HDR)
export const COMPOSITE_FS = /* glsl */ `
#include <frame>
#include <noise>
#include <cloudcommon>
#ifndef USE_ATMO
#define USE_ATMO 0
#endif
#if USE_ATMO
#include <atmosphere>
#endif
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_cloud;
uniform sampler2D u_cloudDepth;
uniform sampler2D u_depth;
uniform sampler2D u_rays;
uniform float u_invColorScale; // 1 / radiance pre-scale of the cloud targets
uniform vec4 u_sizes;      // full w, h, half w, h
uniform vec4 u_flags;      // x = cumulus on, y = god-ray strength, z = cirrus amount, w = cirrus altitude (m)
uniform vec4 u_near;       // x/y = near cut start/end (m), z = min. surface distance for precip streaks (m), w = god-ray path scale (m)
uniform vec3 u_lightDir;
uniform vec3 u_lightColor;  // light at the camera (precipitation, god rays)
uniform vec3 u_cirrusLight; // direct light at the cirrus altitude
uniform vec3 u_skyTop;      // clear-sky irradiance above the cumulus layer (cirrus ambient)
uniform vec4 u_raysTexel;   // xy = 1 / god-ray texture size
uniform vec4 u_cirrusOff;  // xy = world xz offset of the cirrus field, zw = wind direction (cos, sin)
uniform vec4 u_cirrusCell; // xy = integer fibre-cell id of the field origin cell, zw = field offset inside that cell (m)
uniform vec4 u_cirrusParams; // x = field mask threshold (fbm quantile), y = veil opacity, z = fibre contrast, w = far-field mean mask
uniform vec4 u_precip;     // x = intensity, y = snow 0..1, z = shutter (s), w = pixel angle (rad)
uniform vec4 u_rainVel;    // xyz = unit velocity of precipitation relative to the camera (world), w = speed (m/s)
uniform vec4 u_rainA;      // xyz = basis vector perpendicular to u_rainVel
uniform vec4 u_rainB;      // xyz = second basis vector
uniform vec4 u_rainPhase;  // per-layer phase (wrapped)

// Aerial perspective on premultiplied cloud colour at distance distM. With the lighting stage this is
// exactly the haze the sky and the terrain get (no seam at the horizon); otherwise a self-contained
// approximation towards the ambient sky colour.
vec4 applyAerial(vec4 c, vec3 ray, float distM) {
#if USE_ATMO
  vec3 ins;
  vec3 tr;
  atmoAerialPerspective(v_uv, distM, ins, tr);
  return vec4(c.rgb * tr + ins * c.a, c.a);
#else
  float cAlt = u_camPos.y + ray.y * distM + distM * distM * (0.5 / EARTH_R);
  float midAlt = 0.5 * (u_camPos.y + cAlt);
  float hz = max(exp(-max(midAlt - 500.0, 0.0) / 3000.0), 0.15);
  float fogT = exp(-distM * 3.0 / max(u_weather.y, 500.0) * hz);
  vec3 haze = u_ambientSky.rgb * (1.0 / PI);
  return vec4(c.rgb * fogT + haze * (c.a * (1.0 - fogT)), c.a);
#endif
}

// ---- cirrus (fibratus / uncinus)
// Few, clearly bounded fields (fraction of the sky set by the weather through the mask threshold),
// inside a field a soft veil with only a hint of fibres. The fibre field is built from 5 km cells,
// each with its own direction (upper wind +-20 deg) and a noise meander (no closed-form bend: an
// earlier v += k*u^2 drew nested parabolas = concentric rings). Fibres are 3 octaves of stretched
// value noise whose widths differ (420 / 170 / 70 m) and whose spacing is itself warped, so there is no
// regular line raster; each octave is faded out before it gets thinner than ~3 px (footprint AA).
const float CI_CELL = 5000.0;

// lp: position relative to the cell centre (m), id: global integer cell id (hash seed);
// la / lc: full-res pixel footprint (m) along / across the horizontal view direction dirH on the shell.
// Returns a soft fibre value with mean ~0.5 (0.5 = no visible fibre structure).
float cirrusFibreCell(vec2 lp, vec2 id, vec2 wd, vec2 dirH, float la, float lc) {
  vec2 hsh = hash22(id + 17.31);
  float ang = atan(wd.y, wd.x) + (hsh.x - 0.5) * 0.7;
  vec2 ax = vec2(cos(ang), sin(ang));
  vec2 ay = vec2(-ax.y, ax.x);
  float u = dot(lp, ax);
  float v0 = dot(lp, ay);
  // meander / hooks without any centre: lateral displacement by low-frequency value noise
  float mw = vnoise(vec2(u, v0) * (1.0 / 3500.0) + hsh * 19.0 + 3.3) - 0.5;
  float v = v0 + mw * mix(400.0, 900.0, hsh.y);
  vec2 crossH = vec2(-dirH.y, dirH.x);
  float fAlong = max(abs(dot(dirH, ax)) * la + abs(dot(crossH, ax)) * lc, 1e-3);
  float fAcross = max(abs(dot(dirH, ay)) * la + abs(dot(crossH, ay)) * lc, 1e-3);
  float acc = 0.0;
  float W = 420.0;
  float amp = 0.5;
  for (int o = 0; o < 3; o++) {
    float fo = float(o);
    float L = W * (5.0 + 2.0 * fo);
    // spacing warp: shifts the fibres sideways by up to ~0.8 width, varying along and across
    float sw = vnoise(vec2(u / (L * 1.7), v / (W * 4.0)) + hsh * (13.0 + fo * 5.0)) - 0.5;
    float n = vnoise(vec2(u / L, (v + sw * W * 1.6) / W) + hsh * (41.0 + fo * 7.0) + fo * 3.7);
    // footprint AA: full detail above 5 px, gone below 3 px (width and length)
    float aa = smoothstep(3.0, 5.0, W / fAcross) * smoothstep(3.0, 5.0, L / fAlong);
    acc += (n - 0.5) * amp * aa;
    W *= 0.41;
    amp *= 0.6;
  }
  // fibres fade out along their length (fall streaks / tails): segment envelope
  float seg = smoothstep(0.25, 0.75, vnoise(vec2(u / 3200.0, v / 1500.0) + hsh * 5.0 + 1.7));
  return 0.5 + acc * mix(0.5, 1.0, seg) * 1.6;
}

vec4 cirrusLayer(vec3 ray, float sceneT, out float tc) {
  tc = -1.0;
  float amt = u_flags.z;
  if (amt <= 0.001) return vec4(0.0);
  float qa = (1.0 - ray.y * ray.y) * (0.5 / EARTH_R);
  vec2 r = belowInterval(qa, ray.y, u_camPos.y - u_flags.w);
  float t = u_camPos.y < u_flags.w ? r.y : r.x;
  if (!(t > 0.0) || t > 400000.0 || t > sceneT) return vec4(0.0);
  // thin out towards the horizon: below ~5 deg the layer is a hazy veil, never resolved fibres
  float elev = abs(ray.y) + t * (0.5 / EARTH_R);
  float horizon = smoothstep(0.015, 0.1, elev);
  if (horizon <= 0.0) return vec4(0.0);
  tc = t;
  vec2 xz = ray.xz * t + u_cirrusOff.xy;
  vec2 wd = u_cirrusOff.zw;
  vec2 wp = vec2(-wd.y, wd.x);
  // pixel footprint on the curved shell (anti-aliasing)
  float pa = u_precip.w;
  float sinI = clamp(abs(ray.y) + t * (1.0 / EARTH_R), 0.01, 1.0);
  vec2 dirH = length(ray.xz) > 1e-5 ? normalize(ray.xz) : vec2(1.0, 0.0);
  vec2 crossH = vec2(-dirH.y, dirH.x);
  float la = t * pa / sinI;
  float lc = t * pa;

  // fields: domain-warped fbm (mildly stretched along the wind), thresholded at the quantile that
  // gives the weather's sky fraction (u_cirrusParams.x, calibrated on the CPU)
  vec2 qm = vec2(dot(xz, wd), dot(xz, wp)) * vec2(1.0 / 26000.0, 1.0 / 17000.0);
  float fx = abs(dot(dirH, wd)) * la + abs(dot(crossH, wd)) * lc;
  float fy = abs(dot(dirH, wp)) * la + abs(dot(crossH, wp)) * lc;
  float footM = max(fx / 26000.0, fy / 17000.0);
  vec2 warp = vec2(fbm(qm * 1.3 + 3.1), fbm(qm * 1.3 + 8.7)) - 0.5;
  float m = fbm(qm + warp * 1.4);
  float thr = u_cirrusParams.x;
  // far away (footprint > field detail) the mask tends to its mean = the covered fraction
  float aaM = 1.0 - smoothstep(0.1, 0.5, footM);
  if (aaM >= 1.0 && m < thr - 0.08) return vec4(0.0);

  // fibre field: 2x2 cells, narrow blend zones. Camera-relative and exact: u_cirrusCell.xy is the
  // integer id of a cell near the camera, u_cirrusCell.zw the camera-side offset inside it (< 1 cell),
  // so no large world coordinate ever enters the fine fibre noise (float32-safe anywhere).
  vec2 xl = ray.xz * t + u_cirrusCell.zw;
  vec2 g = xl / CI_CELL - 0.5;
  vec2 i0 = floor(g);
  vec2 fr = smoothstep(0.25, 0.75, g - i0);
  vec2 c0 = (i0 + 0.5) * CI_CELL;
  vec2 id0 = i0 + u_cirrusCell.xy;
  float f00 = cirrusFibreCell(xl - c0, id0, wd, dirH, la, lc);
  float f10 = cirrusFibreCell(xl - c0 - vec2(CI_CELL, 0.0), id0 + vec2(1.0, 0.0), wd, dirH, la, lc);
  float f01 = cirrusFibreCell(xl - c0 - vec2(0.0, CI_CELL), id0 + vec2(0.0, 1.0), wd, dirH, la, lc);
  float f11 = cirrusFibreCell(xl - c0 - vec2(CI_CELL), id0 + vec2(1.0, 1.0), wd, dirH, la, lc);
  float fib = mix(mix(f00, f10, fr.x), mix(f01, f11, fr.x), fr.y);

  // field edge frayed by the fibres; interior: soft veil, thickness varying over the field
  float edge = smoothstep(thr - 0.02, thr + 0.09, m + (fib - 0.5) * 0.12);
  float mask = mix(u_cirrusParams.w, edge, aaM);
  if (mask <= 0.0) return vec4(0.0);
  float thickV = mix(0.5, smoothstep(0.0, 0.25, m - thr + 0.05) * (0.55 + 0.45 * fbm(qm * 3.3 + 17.0)), aaM);
  float veil = clamp(1.0 + (fib - 0.5) * 2.0 * u_cirrusParams.z, 0.0, 1.5);
  float a = mask * thickV * veil * u_cirrusParams.y * horizon;
  if (a <= 0.001) return vec4(0.0);
  float cosT = dot(ray, u_lightDir);
  vec3 col = u_cirrusLight * ((hg(cosT, 0.7) * 0.6 + 0.4 / (4.0 * PI)) * PI * 1.1) + u_skyTop * (0.8 / PI);
  return applyAerial(vec4(col * a, a), ray, t);
}

// Screen-space precipitation streaks on a shell of radius rho around the camera. Streaks follow
// great circles through the direction of motion; w = ln(tan(theta/2)) makes all drops move at |v|/rho.
vec4 precipLayer(vec3 rd, float rho, float phase, float seed, float sceneT) {
  // never in front of near geometry (cockpit interior, cabin walls): streaks only where the
  // surface behind the shell is clearly outside the aircraft
  if (sceneT < max(rho * 1.5, u_near.z)) return vec4(0.0);
  vec3 u = u_rainVel.xyz;
  float cosT = clamp(dot(rd, u), -0.9995, 0.9995);
  float sinT = sqrt(1.0 - cosT * cosT);
  const float COLS = 720.0;
  const float SP = 0.35;
  float pix = u_precip.w;
  float colAngle = (6.2831853 / COLS) * sinT;
  float aaFade = smoothstep(1.5, 4.0, colAngle / pix);
  if (aaFade <= 0.0) return vec4(0.0);
  vec3 perp = rd - u * cosT;
  float px = dot(perp, u_rainA.xyz);
  float py = dot(perp, u_rainB.xyz);
  float phi = (abs(px) + abs(py)) > 1e-7 ? atan(py, px) : 0.0;
  float w = log(sinT / (1.0 + cosT));
  float cphi = (phi * (1.0 / 6.2831853) + 0.5) * COLS + seed * 0.37;
  float ci = floor(cphi);
  float cf = cphi - ci - 0.5;
  float hcol = hash12(vec2(ci, seed * 7.1));
  float ww = (w + phase) / SP + hcol * 17.0;
  float wi = floor(ww);
  float wf = ww - wi;
  float hd = hash12(vec2(ci + seed * 3.7, mod(wi, 256.0)));
  float dens = mix(0.12, 0.55, u_precip.x);
  if (hd > dens) return vec4(0.0);
  float pos = 0.1 + 0.3 * fract(hd * 13.1);
  float dropAng = mix(0.003, 0.012, u_precip.y) / rho;
  float dropW = dropAng / max(sinT, 0.05) / SP;
  float lenW = min(u_rainVel.w * u_precip.z / rho / SP + dropW, 0.85);
  float along = wf - pos;
  float inStreak = smoothstep(0.0, 0.015, along) * (1.0 - smoothstep(lenW - 0.015, lenW, along));
  float width = max(dropAng, pix * 1.2);
  float across = abs(cf) * colAngle;
  float prof = 1.0 - smoothstep(width * 0.5, width * 0.5 + pix, across);
  float energy = clamp(dropAng / width, 0.2, 1.0) * clamp(dropW / max(lenW, 1e-3), 0.25, 1.0);
  float a = inStreak * prof * energy * aaFade * mix(0.3, 0.85, u_precip.y);
  vec3 rain = u_ambientSky.rgb * (1.3 / PI) + u_lightColor * 0.02;
  vec3 snow = u_ambientSky.rgb * (1.0 / PI) + u_lightColor * (max(u_lightDir.y, 0.0) * 0.8 / PI);
  return vec4(mix(rain, snow, u_precip.y) * a, a);
}

void main() {
  ivec2 fp = ivec2(gl_FragCoord.xy);
  float d = texelFetch(u_depth, fp, 0).r;
  bool sky = d >= 0.99999;
  float sceneT = sceneDistance(v_uv, d);
  float sLog = log2(sceneT + 1.0);
  vec3 ray = viewRay(v_uv);

  vec4 cum = vec4(0.0);
  float cumT = 1e9;
  if (u_flags.x > 0.5) {
    // depth-aware (bilateral) upsample from half res. Each tap was marched to the farthest surface of
    // its 2x2 block, so before it may contribute it is cut back to THIS pixel's surface: only the part
    // of its cloud between the front distance and the pixel's surface counts (depth rejection).
    vec2 hpos = (vec2(fp) + 0.5) * 0.5 - 0.5;
    ivec2 h0 = ivec2(floor(hpos));
    vec2 fr = hpos - vec2(h0);
    ivec2 hmax = ivec2(u_sizes.zw) - 1;
    vec4 acc = vec4(0.0);
    float lacc = 0.0;
    float wsum = 0.0;
    vec4 best = vec4(0.0);
    float bestLog = 0.0;
    float bestDiff = 1e9;
    for (int j = 0; j < 4; j++) {
      ivec2 o = ivec2(j & 1, j >> 1);
      ivec2 q = clamp(h0 + o, ivec2(0), hmax);
      float bw = (o.x == 1 ? fr.x : 1.0 - fr.x) * (o.y == 1 ? fr.y : 1.0 - fr.y);
      vec3 dd = texelFetch(u_cloudDepth, q, 0).xyz; // mean cloud, scene, front cloud (log2 m)
      vec4 c = texelFetch(u_cloud, q, 0);
      if (!sky) {
        float frontT = unlog(dd.z);
        float meanT = unlog(dd.x);
        // ~ 1 - exp(-sigma L) with L = sceneT - front, using (mean - front) ~ 1/sigma
        c *= clamp((sceneT - frontT) / max(2.0 * (meanT - frontT), 1.0), 0.0, 1.0);
      }
      float diff = abs(dd.y - sLog);
      float wgt = bw * exp2(-diff * 10.0);
      acc += c * wgt;
      lacc += dd.x * wgt;
      wsum += wgt;
      if (diff < bestDiff) { bestDiff = diff; best = c; bestLog = dd.x; }
    }
    float cl = bestLog;
    if (wsum > 1e-3) { cum = acc / wsum; cl = lacc / wsum; } else { cum = best; }
    // near geometry (cockpit, own airframe within a few metres) never receives cloud
    if (!sky) cum *= smoothstep(u_near.x, u_near.y, sceneT);
    cumT = unlog(cl);
    cum.rgb *= u_invColorScale;
    cum = sanitize(applyAerial(cum, ray, cumT));
  }

  float tc;
  vec4 cir = cirrusLayer(ray, sceneT, tc);
  vec4 res = (tc > 0.0 && tc < cumT) ? cir + cum * (1.0 - cir.a) : cum + cir * (1.0 - cum.a);

  if (u_flags.y > 0.0) {
    // in-scatter grows with the air path in front of the surface: nothing on near geometry
    float path = sky ? 1.0 : 1.0 - exp(-sceneT / u_near.w);
    // 4-tap tent over the quarter-res result (no blocky / grainy shafts)
    vec2 o = u_raysTexel.xy * 0.75;
    float r = 0.25 * (textureLod(u_rays, v_uv + vec2(o.x, o.y), 0.0).r + textureLod(u_rays, v_uv + vec2(-o.x, o.y), 0.0).r
                    + textureLod(u_rays, v_uv + vec2(o.x, -o.y), 0.0).r + textureLod(u_rays, v_uv - o, 0.0).r);
    res.rgb += u_lightColor * (r * u_flags.y * path);
  }

  if (u_precip.x > 0.001) {
    vec4 p0 = precipLayer(ray, 2.0, u_rainPhase.x, 1.0, sceneT);
    vec4 p1 = precipLayer(ray, 4.5, u_rainPhase.y, 2.0, sceneT);
    vec4 p2 = precipLayer(ray, 10.0, u_rainPhase.z, 3.0, sceneT);
    vec4 pr = p0 + p1 * (1.0 - p0.a);
    pr = pr + p2 * (1.0 - pr.a);
    pr *= clamp(u_precip.x * 1.5, 0.0, 1.0);
    res = pr + res * (1.0 - pr.a);
  }
  res = sanitize(res);
  res.a = clamp(res.a, 0.0, 1.0);
  o_color = res;
}`;
