// GLSL chunks exported by the lighting stage. Registered at module load.
//
//   #include <atmosphere>   transmittance / sky-view / aerial-perspective lookups (forward shaders too)
//   #include <shadows>      cascaded sun/moon shadow sampling
//   #include <cloudshadow>  cheap procedural cloud-shadow coverage: float cloudShadow(vec3 worldPos)
//
// Forward (transparent-pass) shaders: include the chunk(s), then after program.use() call
// `bindLightingUniforms(program, firstFreeUnit)` (src/render/lighting/index.ts), which binds the
// LUT/shadow textures to consecutive units and sets all uniforms below. If you include
// <atmosphere> or <shadows> you MUST call it (unbound samplers default to unit 0 and different
// sampler types on one unit are a draw error).
import { registerChunk } from '../../core/gl';
// Registers <cloudcoverage> (the cloud stage's weather field) used by <cloudshadow>.
import '../clouds/coverage';
import { SHADOW_BIAS } from './cascades';
import { ATM_RG, ATM_RT, GROUND_ALBEDO, MIE_G, OZONE_ABS, OZONE_CENTER, OZONE_HALF_WIDTH, RAYLEIGH_H, RAYLEIGH_SCAT } from './atmosphereModel';

const f = (x: number) => {
  const s = String(x);
  return /[.eE]/.test(s) ? s : s + '.0';
};
const v3 = (a: readonly number[]) => `vec3(${f(a[0])}, ${f(a[1])}, ${f(a[2])})`;

/** Atmosphere lookups. Requires bindLightingUniforms(). */
export const ATMOSPHERE_CHUNK = /* glsl */ `
#ifndef ATMOSPHERE_CHUNK
#define ATMOSPHERE_CHUNK
#include <frame>
// Planet / atmosphere radii in km (planet radius == EARTH_R of <frame>, so the geometric
// horizon of curved terrain and the atmosphere horizon coincide).
#define ATM_RG ${f(ATM_RG)}
#define ATM_RT ${f(ATM_RT)}
uniform sampler2D u_transmittanceLut;   // 256x64: transmittance to the atmosphere top (Bruneton mapping)
uniform sampler2D u_skyViewLut;         // sky radiance around the camera (absolute, incl. sun+moon), mipmapped
uniform highp sampler3D u_apInscatterLut; // aerial perspective froxels: in-scattered radiance
uniform highp sampler3D u_apTransmitLut;  // aerial perspective froxels: transmittance
uniform vec4 u_atmo;       // x camera radius (km), y AP max distance (km), z AP slice count, w sky LUT max mip
uniform vec4 u_atmoSkyRef; // xy horizontal sun azimuth reference (world x,z), z beta (below-horizon range), w zenith->horizon angle
uniform vec4 u_atmoSunE;   // rgb sun illuminance at the top of the atmosphere
uniform vec4 u_atmoMoonE;  // rgb moon illuminance at the top of the atmosphere (phase applied)

const vec2 ATM_TLUT_SIZE = vec2(256.0, 64.0);

vec2 atmoTransmittanceUv(float r, float mu) {
  float H = sqrt(ATM_RT * ATM_RT - ATM_RG * ATM_RG);
  float rho = sqrt(max(0.0, r * r - ATM_RG * ATM_RG));
  float disc = r * r * (mu * mu - 1.0) + ATM_RT * ATM_RT;
  float d = max(0.0, -r * mu + sqrt(max(disc, 0.0)));
  float dMin = ATM_RT - r;
  float dMax = rho + H;
  float xMu = clamp((d - dMin) / max(dMax - dMin, 1e-6), 0.0, 1.0);
  float xR = clamp(rho / H, 0.0, 1.0);
  return (vec2(xMu, xR) * (ATM_TLUT_SIZE - 1.0) + 0.5) / ATM_TLUT_SIZE;
}
// Transmittance from radius r (km) along zenith cosine mu to the top of the atmosphere
// (no planet occlusion – see atmoPlanetShadow).
vec3 atmoTransmittance(float r, float mu) {
  return textureLod(u_transmittanceLut, atmoTransmittanceUv(r, mu), 0.0).rgb;
}
// Smooth (sun-disc sized) visibility of direction mu from radius r against the planet.
float atmoPlanetShadow(float r, float mu) {
  float q = ATM_RG / r;
  float muH = -sqrt(max(0.0, 1.0 - q * q));
  return smoothstep(-0.0055, 0.0055, mu - muH);
}
// Planet-centred position (km) of a CURVED rel-space point (as rendered, after applyCurvature).
vec3 atmoPlanetPos(vec3 relCurved) {
  return vec3(relCurved.x * 0.001, u_atmo.x + relCurved.y * 0.001, relCurved.z * 0.001);
}
// Transmittance from a CURVED rel-space point towards light direction L (incl. planet shadow).
vec3 atmoTransmittanceToLight(vec3 relCurved, vec3 L) {
  vec3 P = atmoPlanetPos(relCurved);
  float r = length(P);
  float mu = dot(P, L) / r;
  return atmoTransmittance(r, mu) * atmoPlanetShadow(r, mu);
}
// Direct sun / moon irradiance (rgb) arriving at a CURVED rel-space point (unshadowed by terrain/clouds).
vec3 atmoSunIrradiance(vec3 relCurved) { return u_atmoSunE.rgb * atmoTransmittanceToLight(relCurved, u_sunDir.xyz); }
vec3 atmoMoonIrradiance(vec3 relCurved) { return u_atmoMoonE.rgb * atmoTransmittanceToLight(relCurved, u_moonDir.xyz); }

// Sky-view LUT parametrisation (Hillaire 2020; latitude non-linear around the horizon,
// longitude = full 2*PI azimuth relative to the sun).
vec2 atmoSkyViewUv(vec3 dir) {
  float zha = u_atmoSkyRef.w, beta = u_atmoSkyRef.z;
  float vza = acos(clamp(dir.y, -1.0, 1.0));
  float v;
  if (vza < zha) {
    float c = vza / zha;
    v = (1.0 - sqrt(max(1.0 - c, 0.0))) * 0.5;
  } else {
    float c = (vza - zha) / beta;
    v = sqrt(clamp(c, 0.0, 1.0)) * 0.5 + 0.5;
  }
  vec2 hz = dir.xz;
  vec2 ref = u_atmoSkyRef.xy;
  vec2 perp = vec2(-ref.y, ref.x);
  float az = dot(hz, hz) > 1e-12 ? atan(dot(hz, perp), dot(hz, ref)) : 0.0;
  float u = az * (0.5 / PI) + 0.5;
  float H = float(textureSize(u_skyViewLut, 0).y);
  return vec2(u, (v * (H - 1.0) + 0.5) / H);
}
// Sky radiance seen from the camera along a world direction. Below the horizon this
// contains a hazy-ground fallback (lit ground + in-scattering).
vec3 atmoSkyRadiance(vec3 dir) { return textureLod(u_skyViewLut, atmoSkyViewUv(dir), 0.0).rgb; }
// Blurred sky radiance (lod 0..u_atmo.w), e.g. lod = roughness * u_atmo.w for glossy reflections.
vec3 atmoSkyRadianceLod(vec3 dir, float lod) { return textureLod(u_skyViewLut, atmoSkyViewUv(dir), clamp(lod, 0.0, u_atmo.w)).rgb; }

// Aerial perspective between the camera and a point at distance distM (m) seen through
// screen uv (0..1, use gl_FragCoord.xy * u_viewport.zw in forward shaders).
void atmoAerialPerspective(vec2 screenUv, float distM, out vec3 inscatter, out vec3 transmittance) {
  float w = sqrt(max(distM, 0.0) * 0.001 / u_atmo.y);
  float slice = w * u_atmo.z;
  vec3 c = vec3(screenUv, clamp(w, 0.0, 1.0));
  inscatter = textureLod(u_apInscatterLut, c, 0.0).rgb;
  transmittance = textureLod(u_apTransmitLut, c, 0.0).rgb;
  float fade = clamp(slice * 2.0, 0.0, 1.0); // first slice centre sits at 0.5 – fade to "no atmosphere" at the camera
  inscatter *= fade;
  transmittance = mix(vec3(1.0), transmittance, fade);
}
vec3 atmoApplyAerial(vec3 color, vec2 screenUv, float distM) {
  vec3 ins, tr;
  atmoAerialPerspective(screenUv, distM, ins, tr);
  return color * tr + ins;
}
#endif
`;

/** Cascaded shadow sampling. Requires bindLightingUniforms(). */
export const SHADOWS_CHUNK = /* glsl */ `
#ifndef SHADOWS_CHUNK
#define SHADOWS_CHUNK
#include <frame>
uniform highp sampler2DArrayShadow u_shadowMap; // 4 layers, compare LEQUAL, linear (2x2 PCF)
uniform mat4 u_shadowMat[4];    // rel (NO curvature) -> shadow clip, per cascade
uniform vec4 u_shadowParams[4]; // x texel size (m), y depth range (m), z 1/map size, w 1 = valid
uniform vec4 u_shadowLight;     // xyz unit direction towards the shadowing light, w 0 none / 1 sun / 2 moon

const vec2 SHADOW_POISSON[12] = vec2[12](
  vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),
  vec2(0.962, -0.195), vec2(0.473, -0.480), vec2(0.519, 0.767), vec2(0.185, -0.893),
  vec2(0.507, 0.064), vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));

// Curved (as rendered) rel position -> flat rel position used by the shadow matrices.
vec3 shadowUncurve(vec3 relCurved) {
  relCurved.y += dot(relCurved.xz, relCurved.xz) * (0.5 / EARTH_R);
  return relCurved;
}

// Receiver bias (constants shared with the CPU mirror shadowLookup() in cascades.ts, unit-tested
// against a CPU shadow pass in __tests__/shadowBias.test.ts). Everything scales with the cascade's
// texel size, so the 0.1 m near cascade and the 100 m far cascade get the same bias in texels:
//  - normal offset along the GEOMETRIC normal, texel*(SH_NO_BASE + SH_NO_SLOPE*sin(t)): for a plane
//    it buys offset/cos(t) of depth margin while barely moving real (distant) occluders;
//  - constant + slope-scaled depth bias, texel*(SH_DB_BASE + SH_DB_SLOPE*tan(t)): covers the 2x2
//    bilinear compare footprint;
//  - receiver-plane depth: every PCF tap compares against the receiver plane extrapolated to the
//    tap, so the PCF radius adds no self-shadowing on slopes.
// t = angle between the geometric normal and the light, tan(t) clamped to SH_MAX_TAN.
#define SH_NO_BASE ${f(SHADOW_BIAS.normalBase)}
#define SH_NO_SLOPE ${f(SHADOW_BIAS.normalSlope)}
#define SH_DB_BASE ${f(SHADOW_BIAS.depthBase)}
#define SH_DB_SLOPE ${f(SHADOW_BIAS.depthSlope)}
#define SH_MAX_TAN ${f(SHADOW_BIAS.maxTan)}
#define SH_PCF_RADIUS ${f(SHADOW_BIAS.pcfRadius)}

// Light-space coordinates (xy 0..1, z depth 0..1) of a flat rel position in cascade i with the
// receiver bias applied; dzduv = receiver-plane depth gradient d(depth)/d(uv). n: unit geometric
// normal, ndl = clamp(dot(n, L), 0, 1).
vec3 shadowCoord(int i, vec3 relFlat, vec3 n, float ndl, out vec2 dzduv) {
  vec4 p = u_shadowParams[i];
  float sinT = sqrt(max(1.0 - ndl * ndl, 0.0));
  float nlc = max(ndl, inversesqrt(1.0 + SH_MAX_TAN * SH_MAX_TAN));
  float tanT = min(sinT / nlc, SH_MAX_TAN);
  vec3 off = n * (p.x * (SH_NO_BASE + SH_NO_SLOPE * sinT));
  vec3 lp = (u_shadowMat[i] * vec4(relFlat + off, 1.0)).xyz * 0.5 + 0.5;
  lp.z -= p.x * (SH_DB_BASE + SH_DB_SLOPE * tanT) / p.y;
  // (M * (n, 0)).xy = (n.right, n.up) / R;  R = half extent = 0.5 * texel * size
  float R = 0.5 * p.x / p.z;
  vec2 nru = (u_shadowMat[i] * vec4(n, 0.0)).xy * R;
  dzduv = nru * (2.0 * R / (p.y * nlc));
  return lp;
}

float shadowPCF(int i, vec3 lp, vec2 dzduv, float rot, int taps) {
  float r = SH_PCF_RADIUS * u_shadowParams[i].z;
  float s = sin(rot), c = cos(rot);
  mat2 R = mat2(c, s, -s, c);
  float sum = 0.0;
  for (int k = 0; k < 12; k++) {
    if (k >= taps) break;
    vec2 o = R * SHADOW_POISSON[k] * r;
    sum += texture(u_shadowMap, vec4(lp.xy + o, float(i), lp.z + dot(dzduv, o)));
  }
  return sum / float(taps);
}

// Edge distance in light space of cascade i (0 at centre, 1 at border), large when outside.
float shadowEdge(vec3 lp) {
  vec2 e = abs(lp.xy * 2.0 - 1.0);
  return max(max(e.x, e.y), lp.z > 1.0 ? 2.0 : 0.0);
}

// Full quality shadow (1 = lit) for a CURVED rel position with world normal n. Pass the GEOMETRIC
// (face / vertex) normal, not a detail-mapped shading normal: the receiver bias is derived from it.
// noise: 0..1 per-pixel value used to rotate the Poisson disc. taps: 1..12.
float sampleShadowTaps(vec3 relCurved, vec3 n, float noise, int taps) {
  if (u_shadowLight.w < 0.5) return 1.0;
  vec3 relFlat = shadowUncurve(relCurved);
  float ndl = clamp(dot(n, u_shadowLight.xyz), 0.0, 1.0);
  float rot = noise * 6.2831853;
  for (int i = 0; i < 4; i++) {
    if (u_shadowParams[i].w < 0.5) continue;
    vec2 g;
    vec3 lp = shadowCoord(i, relFlat, n, ndl, g);
    float e = shadowEdge(lp);
    if (e > 0.98) continue;
    float s = shadowPCF(i, lp, g, rot, taps);
    float blend = smoothstep(0.8, 0.98, e);
    if (blend > 0.0) {
      float s2 = 1.0;
      int j = min(i + 1, 3);
      if (i < 3 && u_shadowParams[j].w > 0.5) {
        vec2 g2;
        vec3 lp2 = shadowCoord(j, relFlat, n, ndl, g2);
        if (shadowEdge(lp2) < 0.98) s2 = shadowPCF(j, lp2, g2, rot, taps / 2 + 1);
      }
      s = mix(s, s2, blend);
    }
    return s;
  }
  return 1.0;
}
float sampleShadow(vec3 relCurved, vec3 n, float noise) { return sampleShadowTaps(relCurved, n, noise, 12); }
// Cheap version for forward shaders (4 taps, no cascade blending artefacts worth caring about).
float sampleShadowFast(vec3 relCurved, vec3 n) { return sampleShadowTaps(relCurved, n, 0.0, 4); }
#endif
`;

/**
 * Cloud shadow (cheap, analytic – for forward shaders). Uses the SAME large-scale weather field
 * as the volumetric cloud stage (`<cloudcoverage>` from src/render/clouds/coverage.ts: identical
 * noise, wind drift, coverage and density), sampled where the light ray crosses the layer.
 *   float cloudCoverageAt(vec2 worldXZ)            // 0..1 (from <cloudcoverage>)
 *   float cloudShadowDir(vec3 worldPos, vec3 L)    // 0..1 direct-light transmittance through clouds
 *   float cloudShadow(vec3 worldPos)               // = cloudShadowDir(worldPos, u_sunDir.xyz)
 * worldPos = u_camPos.xyz + relFlat (metres, world space). Only depends on the Frame UBO.
 * The deferred lighting pass uses the exact volumetric version in <cloudshadow_vol>.
 */
export const CLOUDSHADOW_CHUNK = /* glsl */ `
#ifndef CLOUDSHADOW_CHUNK
#define CLOUDSHADOW_CHUNK
#include <frame>
#include <noise>
#include <cloudcoverage>
// Vertical density profile by cloud type – copy of heightProfile() in the cloud stage.
float csHeightProfile(float h, float type) {
  float strat = smoothstep(0.0, 0.08, h) * (1.0 - smoothstep(0.18, 0.38, h));
  float sc = smoothstep(0.0, 0.12, h) * (1.0 - smoothstep(0.45, 0.75, h));
  float cu = smoothstep(0.0, 0.1, h) * (1.0 - smoothstep(0.55, 1.0, h));
  return type < 0.5 ? mix(strat, sc, type * 2.0) : mix(sc, cu, type * 2.0 - 1.0);
}
float cloudShadowDir(vec3 worldPos, vec3 L) {
  float base = u_clouds.x, top = max(u_clouds.y, u_clouds.x + 50.0);
  float cirrus = 1.0 - 0.18 * u_clouds.w;
  if (worldPos.y >= top) return 1.0;
  if (L.y <= 0.0 || u_weather.x <= 0.001) return cirrus;
  float Ly = max(L.y, 0.06);
  float mid = mix(base, top, 0.3);
  float h = max(mid - worldPos.y, 0.0);
  vec2 xz = worldPos.xz + L.xz / Ly * h;
  vec2 w = cloudWeatherAt(xz);
  float c = clamp(w.x * u_clouds.z, 0.0, 1.0);
  // optical thickness ~ coverage^2 (density remap) x layer thickness along the slant path
  float pathKm = (top - base) * mix(0.25, 0.6, w.y) / Ly * 0.001;
  float tau = c * c * pathKm * 40.0 * max(u_clouds.z, 0.05);
  float s = 0.75 * exp(-tau) + 0.25 * exp(-0.15 * tau);
  s = mix(1.0, s, smoothstep(0.0, 0.05, c));
  // inside the layer: partial
  s = mix(1.0, s, clamp((top - worldPos.y) / max(top - mid, 1.0), 0.0, 1.0));
  return s * cirrus;
}
float cloudShadow(vec3 worldPos) { return cloudShadowDir(worldPos, u_sunDir.xyz); }
#endif
`;

/**
 * Exact volumetric cloud shadow for the deferred lighting pass: integrates the cloud stage's
 * density function (same Perlin-Worley shape noise – regenerated by the lighting stage with the
 * cloud stage's generator –, same weather field, same wind offset, base/top and height profile,
 * mean detail erosion) along the light ray through the layer. Needs u_cloudShape/u_cloudVol*
 * (set by AtmosphericLighting.render(); NOT part of bindLightingUniforms()).
 */
export const CLOUD_VOLSHADOW_CHUNK = /* glsl */ `
#ifndef CLOUD_VOLSHADOW_CHUNK
#define CLOUD_VOLSHADOW_CHUNK
#include <cloudshadow>
uniform highp sampler3D u_cloudShape; // RGBA8 Perlin-Worley base shape (cloud stage generator, mode 0)
uniform vec4 u_cloudVol;  // xyz shape origin = fract((camPos - wind * time) / shapeTile), w = 1 / shapeTile (1/m)
uniform vec4 u_cloudVol2; // x extinction (1/m at density 1), y 1 = cloud stage active, z mean detail erosion, w weather-map half extent (m)
#define CV_STEPS 10
#define CV_MAX_PATH 24000.0
#define CV_LOD 1.0
// cloudDensity() of the cloud stage without the detail texture (mean erosion instead).
float cvDensity(vec3 f, float h, vec2 w) {
  if (h <= 0.0 || h >= 1.0) return 0.0;
  float prof = csHeightProfile(h, w.y);
  float cov = w.x;
  if (cov * prof < 0.003) return 0.0;
  vec4 s = textureLod(u_cloudShape, f * u_cloudVol.w + u_cloudVol.xyz, CV_LOD);
  float lowFbm = s.g * 0.625 + s.b * 0.25 + s.a * 0.125;
  float b = (s.r - (lowFbm - 1.0)) / (2.0 - lowFbm);
  b = clamp((b - 0.55) * 2.2, 0.0, 1.0) * prof;
  float c = clamp((b - (1.0 - cov)) / cov, 0.0, 1.0) * cov;
  float e = u_cloudVol2.z;
  return max((c - e) / (1.0 - e), 0.0);
}
// Weather (coverage, type) at a rel-space xz with the cloud stage's weather-map edge fade.
vec2 cvWeather(vec2 relXZ) {
  vec2 w = cloudWeatherAt(u_camPos.xz + relXZ);
  float W = u_cloudVol2.w;
  float edge = (W - max(abs(relXZ.x), abs(relXZ.y))) / (2.0 * W);
  w.x *= clamp(edge * 25.0, 0.0, 1.0);
  return w;
}
// Direct-light transmittance (0..1) through the cumulus layer + cirrus for a flat rel position.
float cloudShadowVolume(vec3 relFlat, vec3 L) {
  if (u_cloudVol2.y < 0.5) return 1.0;
  float base = u_clouds.x, top = max(u_clouds.y, u_clouds.x + 50.0);
  float cirrus = 1.0 - 0.18 * u_clouds.w;
  float y = u_camPos.y + relFlat.y;
  if (y >= top) return 1.0;
  if (L.y <= 0.0) return cirrus;
  if (u_cloudVol2.y < 0.9 || u_weather.x <= 0.001 || u_clouds.z <= 0.0) return cirrus; // no cumulus rendered
  vec3 Ld = L;
  if (Ld.y < 0.02) Ld = normalize(vec3(Ld.x, 0.02, Ld.z));
  float t0 = max(base - y, 0.0) / Ld.y;
  float t1 = min((top - y) / Ld.y, t0 + CV_MAX_PATH);
  float len = t1 - t0;
  // the weather field varies on a 16 km scale: entry/exit samples, linearly interpolated
  vec2 w0 = cvWeather(relFlat.xz + Ld.xz * t0);
  vec2 w1 = cvWeather(relFlat.xz + Ld.xz * t1);
  if (max(w0.x, w1.x) < 0.003) return cirrus;
  float invThick = 1.0 / (top - base);
  float acc = 0.0;
  for (int i = 0; i < CV_STEPS; i++) {
    float fi = (float(i) + 0.5) / float(CV_STEPS);
    float t = t0 + len * fi;
    vec3 f = relFlat + Ld * t;
    float h = (y + Ld.y * t - base) * invThick;
    acc += cvDensity(f, h, mix(w0, w1, fi));
  }
  float tau = acc * (len / float(CV_STEPS)) * u_cloudVol2.x * u_clouds.z;
  // strongly forward-scattering medium: part of the light keeps travelling forward (MS tail)
  float T = 0.75 * exp(-tau) + 0.25 * exp(-0.15 * tau);
  return T * cirrus;
}
#endif
`;

/** Internal: participating medium for the LUT shaders (needs u_atmoMedium). */
export const ATMO_MEDIUM_CHUNK = /* glsl */ `
#ifndef ATMO_MEDIUM_CHUNK
#define ATMO_MEDIUM_CHUNK
#include <atmosphere>
uniform vec4 u_atmoMedium; // x Mie scattering (1/km, sea level), y Mie extinction, z 1/Mie scale height (1/km), w Mie g
const vec3 ATM_RAY_SCAT = ${v3(RAYLEIGH_SCAT)};
const vec3 ATM_OZONE_ABS = ${v3(OZONE_ABS)};
const vec3 ATM_GROUND_ALBEDO = ${v3(GROUND_ALBEDO)};
void atmoMedium(float hKm, out vec3 scatR, out vec3 scatM, out vec3 ext) {
  hKm = max(hKm, 0.0);
  float dR = exp(-hKm * ${f(1 / RAYLEIGH_H)});
  float dM = exp(-hKm * u_atmoMedium.z);
  float dO = max(0.0, 1.0 - abs(hKm - ${f(OZONE_CENTER)}) * ${f(1 / OZONE_HALF_WIDTH)});
  scatR = ATM_RAY_SCAT * dR;
  scatM = vec3(u_atmoMedium.x * dM);
  ext = scatR + vec3(u_atmoMedium.y * dM) + ATM_OZONE_ABS * dO;
}
float atmoDistToTop(float r, float mu) {
  float disc = r * r * (mu * mu - 1.0) + ATM_RT * ATM_RT;
  return max(0.0, -r * mu + sqrt(max(disc, 0.0)));
}
// Distance to the ground or -1 when the ray misses the planet.
float atmoDistToGround(float r, float mu) {
  float disc = r * r * (mu * mu - 1.0) + ATM_RG * ATM_RG;
  if (mu >= 0.0 || disc < 0.0) return -1.0;
  return max(0.0, -r * mu - sqrt(disc));
}
float atmoPhaseRayleigh(float c) { return 0.0596831 * (1.0 + c * c); }
float atmoPhaseMie(float c) {
  float g = u_atmoMedium.w, g2 = g * g;
  return 0.1193662 * ((1.0 - g2) * (1.0 + c * c)) / ((2.0 + g2) * pow(max(1.0 + g2 - 2.0 * g * c, 1e-5), 1.5));
}
#endif
`;

export const ATMO_MIE_G = MIE_G;

/** Internal: multiple-scattering LUT lookup (needs u_msLut). */
export const ATMO_MS_CHUNK = /* glsl */ `
#ifndef ATMO_MS_CHUNK
#define ATMO_MS_CHUNK
#include <atmo_medium>
uniform sampler2D u_msLut; // 32x32 Psi_ms(r, mu_s), per unit illuminance
vec3 atmoMultiScatter(float r, float muS) {
  vec2 uv = vec2(muS * 0.5 + 0.5, (r - ATM_RG) / (ATM_RT - ATM_RG));
  uv = clamp(uv, 0.0, 1.0);
  uv = (uv * 31.0 + 0.5) / 32.0;
  return textureLod(u_msLut, uv, 0.0).rgb;
}
// In-scattering of a ray from planet-centred origin O (km) along unit dir for length tMax (km),
// lit by sun + moon. Returns radiance; transmittance in T. Quadratic step distribution.
vec3 atmoIntegrate(vec3 O, vec3 dir, float tMax, int steps, out vec3 T) {
  vec3 L = vec3(0.0);
  T = vec3(1.0);
  float cosS = dot(dir, u_sunDir.xyz), cosM = dot(dir, u_moonDir.xyz);
  float pRs = atmoPhaseRayleigh(cosS), pMs = atmoPhaseMie(cosS);
  float pRm = atmoPhaseRayleigh(cosM), pMm = atmoPhaseMie(cosM);
  bool moon = dot(u_atmoMoonE.rgb, vec3(1.0)) > 1e-7;
  float fs = float(steps);
  for (int i = 0; i < 64; i++) {
    if (i >= steps) break;
    float s0 = float(i) / fs, s1 = float(i + 1) / fs, sm = 0.5 * (s0 + s1);
    float t = tMax * sm * sm, dt = tMax * (s1 * s1 - s0 * s0);
    vec3 P = O + dir * t;
    float r = length(P);
    vec3 up = P / r;
    vec3 sR, sM, ext;
    atmoMedium(r - ATM_RG, sR, sM, ext);
    float muS = dot(up, u_sunDir.xyz);
    vec3 Ts = atmoTransmittance(r, muS) * atmoPlanetShadow(r, muS);
    vec3 S = u_atmoSunE.rgb * (Ts * (sR * pRs + sM * pMs) + atmoMultiScatter(r, muS) * (sR + sM));
    if (moon) {
      float muM = dot(up, u_moonDir.xyz);
      vec3 Tm = atmoTransmittance(r, muM) * atmoPlanetShadow(r, muM);
      S += u_atmoMoonE.rgb * (Tm * (sR * pRm + sM * pMm) + atmoMultiScatter(r, muM) * (sR + sM));
    }
    vec3 Tstep = exp(-ext * dt);
    L += T * (S - S * Tstep) / max(ext, vec3(1e-8));
    T *= Tstep;
  }
  return L;
}
#endif
`;

/** Internal helpers shared by lighting programs. */
export const LIGHTING_UTIL_CHUNK = /* glsl */ `
#ifndef LIGHTING_UTIL_CHUNK
#define LIGHTING_UTIL_CHUNK
#ifndef MAT_WATER
#define MAT_DEFAULT 0.0
#define MAT_WATER 1.0
#define MAT_FOLIAGE 2.0
#define MAT_SNOW 3.0
#define MAT_AIRCRAFT 4.0
#define MAT_GLASS 5.0
#define MAT_UNLIT 6.0
#endif
float lumin(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
#endif
`;

registerChunk('atmosphere', ATMOSPHERE_CHUNK);
registerChunk('shadows', SHADOWS_CHUNK);
registerChunk('cloudshadow', CLOUDSHADOW_CHUNK);
registerChunk('cloudshadow_vol', CLOUD_VOLSHADOW_CHUNK);
registerChunk('atmo_medium', ATMO_MEDIUM_CHUNK);
registerChunk('atmo_ms', ATMO_MS_CHUNK);
registerChunk('lighting_util', LIGHTING_UTIL_CHUNK);
