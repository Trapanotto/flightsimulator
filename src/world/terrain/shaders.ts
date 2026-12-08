// GLSL ES 3.00 sources for the terrain (G-buffer, shadow) and the imagery reprojection pass.
// `Program` prepends #version/precision. Sampler units: 0 imagery, 1 rock detail, 2 ground detail, 3 water mask.

export const TERRAIN_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 a_pos;     // tile-local position (m)
layout(location = 1) in vec4 a_normal;  // snorm8: world normal xyz, w = 1 on skirt vertices
layout(location = 2) in vec2 a_uv;      // unorm16: tile u (west->east), v (south->north)
uniform vec3 u_tileOffset;   // tile origin - camera position (computed in doubles)
uniform float u_originY;     // tile origin world Y (m AMSL)
uniform vec4 u_imgXform;     // tile uv -> imagery texture uv: xy scale, zw offset
out vec3 v_rel;
out vec3 v_normal;
out vec2 v_uv;
out vec2 v_imgUv;
out float v_height;
out float v_skirt;
out float v_logz;
void main() {
  vec3 rel = a_pos + u_tileOffset;
  v_rel = rel;
  v_normal = a_normal.xyz;
  v_skirt = a_normal.w;
  v_uv = a_uv;
  v_imgUv = a_uv * u_imgXform.xy + u_imgXform.zw;
  v_height = a_pos.y + u_originY;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}
`;

export const TERRAIN_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_rel;
in vec3 v_normal;
in vec2 v_uv;
in vec2 v_imgUv;
in float v_height;
in float v_skirt;
in float v_logz;

uniform sampler2D u_imagery;   // unit 0: composed orthophoto, SRGB8_ALPHA8 (sampling returns linear), a = coverage
uniform sampler2D u_rock;      // unit 1: rg = height gradient, b = height, a = crack mask (periodic, 256 px)
uniform sampler2D u_ground;    // unit 2: rg = height gradient, b = height, a = fine albedo noise (periodic, 256 px)
uniform sampler2D u_waterMask; // unit 3: r = water coverage, g = known, b = shore distance (sqrt-encoded, 0..160 m)
uniform float u_hasImagery;
uniform float u_hasWaterMask;  // 0 no mask, 1 texture, 2 known all dry, 3 known all water (far from shore)
uniform vec4 u_waterXform;     // tile uv -> mask uv
uniform vec3 u_noiseOffset;    // camera position - snapped noise origin (periodic detail space, period 1024 m)
uniform vec4 u_params;         // x detail strength, y de-shadow amount, z albedo scale, w photo water fallback 0..1
uniform float u_detailRange;   // m, distance where mid-scale close-range detail has faded out
uniform float u_debugView;     // TerrainSystem.debugView: 0 off, 1 steep/rock/scree weights, 2 no detail normals, 3 photo only
// seaplane wake / spray (all rel space; see TerrainSystem.updateWake)
uniform vec4 u_wake;           // xy = aircraft rel xz, z = ground speed (m/s), w = spray intensity 0..1 (on water)
uniform vec4 u_wakeDir;        // xy = unit direction of motion (xz), z = float immersion 0..1, w = 1 while on the water
uniform vec4 u_trail[12];      // newest first: xy = rel xz of a past position, z = age (s), w = speed then; w < 0 = unused
#ifdef QUAD_MASK
uniform int u_quadMask;        // bit (qx + 2*qy) set = draw that quadrant
#endif

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// Triplanar sample of a periodic detail texture with explicit gradients (safe inside branches).
// Returns xyz = world-space gradient perturbation, w = height; crack = alpha channel blend.
vec4 triDetail(sampler2D tex, vec3 p, vec3 dpx, vec3 dpy, vec3 w, float scale, out float extra) {
  vec4 acc = vec4(0.0);
  extra = 0.0;
  if (w.x > 0.01) {
    vec4 t = textureGrad(tex, p.zy * scale, dpx.zy * scale, dpy.zy * scale);
    vec2 g = t.rg * 2.0 - 1.0;
    acc += w.x * vec4(0.0, g.y, g.x, t.b);
    extra += w.x * t.a;
  }
  if (w.y > 0.01) {
    vec4 t = textureGrad(tex, p.xz * scale, dpx.xz * scale, dpy.xz * scale);
    vec2 g = t.rg * 2.0 - 1.0;
    acc += w.y * vec4(g.x, 0.0, g.y, t.b);
    extra += w.y * t.a;
  }
  if (w.z > 0.01) {
    vec4 t = textureGrad(tex, p.xy * scale, dpx.xy * scale, dpy.xy * scale);
    vec2 g = t.rg * 2.0 - 1.0;
    acc += w.z * vec4(g.x, g.y, 0.0, t.b);
    extra += w.z * t.a;
  }
  float ws = max(w.x * step(0.01, w.x) + w.y * step(0.01, w.y) + w.z * step(0.01, w.z), 1e-4);
  extra /= ws;
  return vec4(acc.xyz, acc.w / ws);
}

// Seaplane wake at rel position p (xz). Two narrow float tracks (half spacing 1.25 m, < 1 m wide at the floats)
// that widen, thin out, merge and decay exponentially within a few seconds; the foam is patchy (turbulence noise
// thresholded by the local coverage -> soft, broken edges, no uniform sheet). Intensity ~ speed^2 (gentle while
// taxiing, strong on the step). Kelvin divergent waves along the 19.47 deg arms only perturb the surface normal
// (wg = height gradient d/dx, d/dz); white water / spray at the floats mainly in the hump transition.
// nz: two independent 0..1 noise values (fine scales).
// Track foam at the track centre (mirrored in terrainSystem.ts wakeFoamCentre, unit-tested): intensity ~ v^2
// (saturates at ~20 m/s), exponential decay over 1.2..2.8 s, Gaussian width 0.35 m + 0.6 m/s (density ~ 1 / width).
// 20 m/s: ~0.9 at 5 m, ~0.37 at 20 m, ~0.1 at 50 m behind the floats.
float wakeIntensity(float sp) { return smoothstep(1.0, 3.0, sp) * min(sp * sp * (1.25 / 484.0), 1.0); }
float wakeFoamAt(vec2 p, vec2 nz, out vec2 wg) {
  wg = vec2(0.0);
  float cov = 0.0;
  vec2 a = u_wake.xy;
  float ageA = 0.0, spA = u_wake.z, alongA = 0.0;
  for (int i = 0; i < 12; i++) {
    vec4 tr = u_trail[i];
    if (tr.w < 0.0) break;
    // airborne for more than a moment: no segment from the craft (short hops on the step keep it)
    if (i == 0 && u_wakeDir.w < 0.5 && tr.z > 1.0) { a = tr.xy; ageA = tr.z; spA = tr.w; continue; }
    vec2 ab = tr.xy - a;
    float L2 = max(dot(ab, ab), 1e-4);
    float segLen = sqrt(L2);
    float t = clamp(dot(p - a, ab) / L2, 0.0, 1.0);
    vec2 dirS = ab / segLen;
    vec2 side = vec2(-dirS.y, dirS.x);
    float sd = dot(p - (a + ab * t), side);
    // distance beyond the segment's ends: nothing extends past the craft or the oldest sample (without this the
    // lateral-only distance drew the tracks as endless straight lines ahead of the aircraft)
    float e = dot(p - a, dirS);
    float ext = max(-e, 0.0) + max(e - segLen, 0.0);
    float age = mix(ageA, tr.z, t);
    float sp = mix(spA, tr.w, t);
    float along = alongA + segLen * t;            // distance behind the craft along the track
    float I = wakeIntensity(sp);
    float decay = exp(-age / (1.2 + 1.6 * I));
    // float tracks: Gaussian bands widening with age (foam spreads -> thins out) that merge behind the craft
    float hw = 0.35 + 0.6 * age;
    float x1 = (sd - 1.25) / hw, x2 = (sd + 1.25) / hw, xe = ext / hw;
    float prof = max(exp(-x1 * x1), exp(-x2 * x2)) * exp(-xe * xe) * min(1.0, 0.5 / hw);
    cov = max(cov, I * decay * prof);
    // Kelvin divergent waves: a few crests along each arm (lateral offset 0.354 per metre behind the bow)
    float arm = abs(sd) - 0.354 * along;
    float armW = 0.8 + 0.05 * along;
    float band = exp(-(arm * arm + ext * ext) / (armW * armW)) * smoothstep(0.5, 3.0, along);
    float amp = 0.16 * I * exp(-age / 7.0) * band;
    wg += side * (sign(sd) * amp * sin(arm * (6.2831853 / (1.2 + 0.09 * sp))));
    cov = max(cov, 0.3 * I * I * band * decay);    // a little white on the arm crests on the step
    a = tr.xy; ageA = tr.z; spA = tr.w; alongA += segLen;
    if (ageA > 14.0) break;
  }
  if (u_wakeDir.w > 0.5) {
    // white water where the floats cut the surface; strongest in the transition to the step (hump)
    vec2 rp = p - u_wake.xy;
    vec2 dir = u_wakeDir.xy;
    float fw = dot(rp, dir), sd = dot(rp, vec2(-dir.y, dir.x));
    float sp = u_wake.z;
    float I = wakeIntensity(sp);
    float hump = smoothstep(6.0, 11.0, sp) * (1.0 - 0.6 * smoothstep(16.0, 26.0, sp)) * u_wake.w;
    float behind = max(-fw, 0.0);
    float hw = 0.35 + 0.1 * behind;
    float x1 = (sd - 1.25) / hw, x2 = (sd + 1.25) / hw;
    float lat = max(exp(-x1 * x1), exp(-x2 * x2));
    float lon = (1.0 - smoothstep(1.5, 3.0, fw)) * exp(-behind / (3.0 + 0.3 * sp));
    cov = max(cov, (0.5 * I + 0.5 * hump * I + 0.15 * hump) * lat * lon);
  }
  float l = length(wg);
  if (l > 0.3) wg *= 0.3 / l;
  // mottled, not thresholded away: mean-preserving modulation (turbulence mean ~0.5), saturating to white where
  // the coverage is high, broken into patches where it is low
  float turb = nz.x * 0.6 + nz.y * 0.4;
  float m = clamp(0.3 + 1.4 * turb, 0.2, 1.8);
  return clamp(cov * mix(m, 1.0, cov * cov), 0.0, 1.0);
}

// Planar (top-down) sample of the ground texture with explicit gradients.
vec4 groundDetail(vec3 p, vec3 dpx, vec3 dpy, float scale) {
  return textureGrad(u_ground, p.xz * scale, dpx.xz * scale, dpy.xz * scale);
}

void main() {
#ifdef QUAD_MASK
  int q = (v_uv.x >= 0.5 ? 1 : 0) + (v_uv.y >= 0.5 ? 2 : 0);
  if (((u_quadMask >> q) & 1) == 0) discard;
#endif
  float dist = length(v_rel);
  vec3 P = v_rel + u_noiseOffset;            // periodic detail space (stable, small numbers)
  vec3 W = v_rel + u_camPos.xyz;             // world space (float; fine for >= 10 m features)
  vec3 Ng = normalize(v_normal);
  // all screen-space derivatives in uniform control flow
  vec3 dPx = dFdx(P), dPy = dFdy(P);
  vec3 Nf = cross(dFdx(v_rel), dFdy(v_rel)); // exact face normal (quantized-mesh lakes are perfectly flat)
  float nfl = length(Nf);
  Nf = nfl > 1e-20 ? Nf / nfl : Ng;
  if (dot(Nf, Ng) < 0.0) Nf = -Nf;

  // ---------------------------------------------------------------- orthophoto
  vec4 img = texture(u_imagery, v_imgUv);
  vec2 its = 0.7 / vec2(textureSize(u_imagery, 0));
  vec4 imgSoft = 0.5 * (texture(u_imagery, v_imgUv + its) + texture(u_imagery, v_imgUv + vec2(its.x, -its.y))); // ~1 texel low-pass
  vec4 imgMean = texture(u_imagery, v_imgUv, 4.0);    // local mean over ~16 texels
  // strongly low-passed photo with an explicit LOD (bias alone does not blur magnified texels close by)
  vec2 tsz = vec2(textureSize(u_imagery, 0));
  vec2 jx = dFdx(v_imgUv) * tsz, jy = dFdy(v_imgUv) * tsz;
  float lod0 = max(0.0, 0.5 * log2(max(max(dot(jx, jx), dot(jy, jy)), 1e-8)));
  vec4 imgWide = textureLod(u_imagery, v_imgUv, lod0 + 5.0);
  // near tile-average colour: the base tone of steep walls (the orthophoto is smeared along the fall line there,
  // any texel-scale structure of it turns into vertical "organ pipe" streaks)
  vec4 imgTone = textureLod(u_imagery, v_imgUv, lod0 + 8.0);
  vec4 wm = texture(u_waterMask, v_uv * u_waterXform.xy + u_waterXform.zw);
  float cover = clamp(img.a * u_hasImagery, 0.0, 1.0);
  vec3 photo = img.rgb / max(img.a, 1e-3);
  vec3 soft = imgSoft.rgb / max(imgSoft.a, 1e-3);
  vec3 mean = imgMean.rgb / max(imgMean.a, 1e-3);
  // close / mid range: gentle unsharp mask (crisper field edges, roofs, rock bands)
  float sharpen = 0.4 * (1.0 - smoothstep(150.0, 900.0, dist)) * u_params.x;
  photo = max(photo + (photo - soft) * sharpen, vec3(0.0));
  float L = luma(photo);
  float Lm = luma(mean);

  // gentle baked-shadow reduction: lift pixels that are much darker than their surroundings and
  // neutralise the bluish sky-light tint inside those shadows
  float shadowness = clamp((Lm - L) / max(Lm, 1e-4), 0.0, 1.0);
  float lift = u_params.y * smoothstep(0.2, 0.75, shadowness);
  vec3 lifted = photo * clamp(Lm / max(L, 1e-4), 1.0, 3.0);
  lifted = mix(lifted, luma(lifted) * mean / max(Lm, 1e-4), 0.5);
  photo = mix(photo, lifted, lift);
  L = luma(photo);

  // ---------------------------------------------------------------- classification
  float slope = 1.0 - Ng.y;                      // 0 flat, 0.134 = 30 deg, 0.18 = 35 deg, 0.29 = 45 deg, 0.5 = 60 deg
  vec3 ps = sqrt(max(photo, vec3(0.0)));         // ~perceptual
  float mx = max(ps.r, max(ps.g, ps.b));
  float mn = min(ps.r, min(ps.g, ps.b));
  float sat = (mx - mn) / max(mx, 1e-3);
  vec3 pm = sqrt(max(mean, vec3(0.0)));
  float green = smoothstep(0.0, 0.07, ps.g - 0.5 * (ps.r + ps.b)) * cover;
  float greenMean = smoothstep(0.0, 0.06, pm.g - 0.5 * (pm.r + pm.b)) * cover;
  float grey = (1.0 - smoothstep(0.06, 0.22, sat)) * cover;
  float alpine = smoothstep(1500.0, 2400.0, v_height);
  float rock = clamp(smoothstep(0.2, 0.45, slope)
                   + grey * (1.0 - green) * (smoothstep(0.06, 0.25, slope) * 0.6 + alpine * 0.5)
                   + (1.0 - cover) * smoothstep(0.15, 0.35, slope), 0.0, 1.0);
  rock *= 1.0 - green * 0.85;
  // white/grey photo pixels high up = glacier, firn or old snow already in the orthophoto
  float photoSnow = smoothstep(0.66, 0.8, mx) * (1.0 - smoothstep(0.12, 0.3, sat)) * smoothstep(1400.0, 2100.0, v_height) * cover;
  float ice = photoSnow * smoothstep(0.0, 0.05, ps.b - ps.r);   // bluish glacier ice
  // forest canopy / forest floor: dark, green, textured
  float forest = greenMean * (1.0 - smoothstep(0.035, 0.075, Lm)) * (1.0 - rock);

  // Placeholder where no photo exists (yet, or ever): a plausible earth tone, never dark/blue (a dark albedo under
  // blue sky light and haze reads as sea). Meadow with forest patches in the lowlands, alpine pasture higher up,
  // scree/rock on steep or high ground, snow far up; two octaves of macro noise break up the flat tone.
  float fbN = vnoise(W.xz * 0.0011) * 0.6 + vnoise(W.xz * 0.0047) * 0.4;
  vec3 meadow = mix(vec3(0.085, 0.115, 0.045), vec3(0.115, 0.13, 0.062), fbN);
  vec3 fallback = mix(meadow, vec3(0.05, 0.07, 0.036), smoothstep(0.56, 0.7, fbN) * (1.0 - alpine));
  fallback = mix(fallback, vec3(0.13, 0.13, 0.08), alpine);
  vec3 rockFb = mix(vec3(0.19, 0.18, 0.16), vec3(0.26, 0.25, 0.23), fbN);
  fallback = mix(fallback, rockFb, max(smoothstep(0.2, 0.42, slope), smoothstep(2300.0, 2800.0, v_height)));
  fallback = mix(fallback, vec3(0.68, 0.7, 0.74), smoothstep(3000.0, 3400.0, v_height) * (1.0 - smoothstep(0.35, 0.6, slope)));
  vec3 albedo = mix(fallback, photo, cover) * u_params.z;
  vec3 meanAlb = mix(fallback, mean, cover) * u_params.z;

  // ---------------------------------------------------------------- steep slopes: no stretched photo "curtains"
  // The orthophoto is a vertical projection: on a slope one texel is stretched by 1/cos(slope) along the fall
  // line (and the source photo is usually smeared there as well). Replace the photo in proportion to that
  // stretch by triplanar procedural rock / scree structure (3 scales, mipmapped -> valid at mid distance too)
  // on top of a strongly low-passed photo colour.
  float stretch = 1.0 / max(Ng.y, 0.05);
  // on real walls (> ~55 deg) the photo's white is smeared snow from the ledges above: as ice/firn it would paint
  // vertical white curtains (and keep the photo through 'steep'); the ledge snow below takes over there
  photoSnow *= 1.0 - 0.85 * smoothstep(1.7, 2.6, stretch);
  // ~25 .. 50 deg (mesh normals are smoothed: real walls are steeper than their interpolated normal)
  float steep = smoothstep(1.1, 1.55, stretch) * (1.0 - photoSnow * 0.6);
  float fade = (1.0 - smoothstep(u_detailRange * 0.35, u_detailRange, dist)) * u_params.x;      // mid scale
  float fadeFar = (1.0 - smoothstep(u_detailRange, u_detailRange * 3.5, dist)) * u_params.x;    // large scale
  float nearF = (1.0 - smoothstep(110.0, 320.0, dist)) * u_params.x;                            // fine scale
  vec3 tw = pow(abs(Ng), vec3(4.0));
  tw /= (tw.x + tw.y + tw.z);
  vec3 N = Ng;
  float hDet = 0.5;
  float cavity = 1.0;
  float rockish = clamp(max(rock, steep * (1.0 - greenMean * 0.8)), 0.0, 1.0);
  vec3 rGrad = vec3(0.0);
  float hr = 0.5, crackR = 1.0;
  float scree = 0.0;   // talus weight (set in the detail block)
  float ledge = 0.0;   // snow-holding ledges / bands on steep rock (strata + ledge detail)
  if (rockish > 0.01 && fadeFar > 0.001) {
    float c0 = 1.0, c1 = 1.0, c2 = 1.0, c3 = 1.0;
    // four octaves of layered rock (bedding + joints, see detailTextures.ts); the 128 m and 32 m octaves are
    // offset against each other and their mix drifts with world-space macro noise -> no visible tiling
    vec4 r1 = triDetail(u_rock, P, dPx, dPy, tw, 1.0 / 256.0, c1);                          // buttresses, bands
    vec4 r0 = triDetail(u_rock, P + vec3(53.0, 0.0, 91.0), dPx, dPy, tw, 1.0 / 128.0, c0);  // ledges
    vec4 r2 = triDetail(u_rock, P + vec3(17.0, 0.0, 29.0), dPx, dPy, tw, 1.0 / 32.0, c2);   // blocks, benches
    vec4 r3 = vec4(0.0, 0.0, 0.0, 0.5);
    if (nearF > 0.001) r3 = triDetail(u_rock, P, dPx, dPy, tw, 1.0 / 4.0, c3);   // grain, small cracks
    float mv = vnoise(W.xz * 0.0043 + vec2(W.y * 0.0021, 0.0));
    float k0 = mix(0.25, 0.55, mv), k2 = mix(0.55, 0.3, mv);
    // the large octaves stay strong close by: they hide the flat facets of the terrain mesh
    rGrad = r1.xyz * 0.45 * fadeFar + r0.xyz * k0 * fadeFar + r2.xyz * k2 * max(fade, fadeFar * 0.5 * steep) + r3.xyz * 0.35 * nearF;
    hr = 0.5 + (r1.w - 0.5) * 0.4 * fadeFar + (r0.w - 0.5) * 0.3 * fadeFar + (r2.w - 0.5) * 0.3 * fadeFar + (r3.w - 0.5) * 0.25 * nearF;
    crackR = mix(1.0, min(c0, c2), fadeFar) * mix(1.0, c3, nearF);
  }
  if (steep > 0.001) {
    // rock / scree colour from the photo's mean, slightly desaturated towards Alpine limestone/gneiss grey
    vec3 wide = imgWide.rgb / max(imgWide.a, 1e-3);
    vec3 tone = imgTone.rgb / max(imgTone.a, 1e-3);
    vec3 base = mix(fallback, mix(mean, mix(wide, tone, smoothstep(0.3, 1.0, steep)), steep), cover) * u_params.z;
    vec3 rockCol = mix(base, vec3(luma(base)) * vec3(1.03, 1.0, 0.95), 0.3 * (1.0 - greenMean));
    // horizontal strata (W.y is small, W.xz only at a coarse frequency -> float precision is fine)
    float strata = vnoise(vec2(W.y * 0.17 + vnoise(W.xz * 0.004) * 3.0, (W.x - W.z) * 0.0011));
    float g2a = groundDetail(P, dPx, dPy, 1.0 / 16.0).a;
    float varR = (hr - 0.5) * 1.1 + (strata - 0.5) * 0.3 * fadeFar;
    float varG = (g2a - 0.5) * 0.5 * fadeFar;
    vec3 steepAlb = rockCol * (1.0 + mix(varG, varR, rockish)) * mix(1.0, 0.78 + 0.22 * crackR, rockish);
    // keep a little of the photo (real gullies, snow patches); only very far away (cliffs a few pixels tall)
    // the photo itself is fine again
    float farKeep = smoothstep(10000.0, 20000.0, dist);
    float steepW = steep * mix(mix(0.85, 1.0, rockish), 0.5, farKeep);
    // bands: strata maxima that coincide with ledge relief in the rock detail
    ledge = smoothstep(0.56, 0.72, strata) * smoothstep(0.45, 0.62, hr) * steep;
    albedo = mix(albedo, steepAlb, steepW * cover + steep * (1.0 - cover));
  }

  // ---------------------------------------------------------------- close-range detail (normals + micro albedo)
  if (fadeFar > 0.001) {
    vec3 gGrad = vec3(0.0);
    float hg = 0.5, ga = 0.5;
    if (fade > 0.001) {
      vec4 g1 = groundDetail(P, dPx, dPy, 1.0 / 32.0);
      vec4 g2 = groundDetail(P, dPx, dPy, 1.0 / 4.0);
      vec4 g3 = vec4(0.5);
      if (nearF > 0.001) g3 = groundDetail(P, dPx, dPy, 1.0);
      gGrad = vec3(g1.r * 2.0 - 1.0, 0.0, g1.g * 2.0 - 1.0) * 0.45 * fade
            + vec3(g2.r * 2.0 - 1.0, 0.0, g2.g * 2.0 - 1.0) * 0.35 * fade
            + vec3(g3.r * 2.0 - 1.0, 0.0, g3.g * 2.0 - 1.0) * 0.3 * nearF;
      hg = 0.5 + (g1.b - 0.5) * 0.5 * fade + (g2.b - 0.5) * 0.3 * fade + (g3.b - 0.5) * 0.2 * nearF;
      ga = mix(0.5, g2.a, fade) * 0.6 + mix(0.5, g3.a, nearF) * 0.4;
    }
    // grass is soft, scree/rock is rough; flat ground in the photo that is bright grey = gravel
    float groundStrength = mix(0.22, 0.4, grey * (1.0 - green)) * mix(1.0, 1.5, forest);
    vec3 grad = mix(gGrad * groundStrength, rGrad * 0.8, rockish);
    // scree / talus at the foot of walls: 30..38 deg, grey or photo-less, not grassy, high up or next to rock.
    // Blocky debris (stone-scale bumps, darker gaps) instead of the smeared photo; colour = low-passed photo.
    scree = smoothstep(0.1, 0.14, slope) * (1.0 - smoothstep(0.21, 0.27, slope)) * (1.0 - green)
                * max(grey, 1.0 - cover) * max(alpine, smoothstep(0.25, 0.55, rock)) * (1.0 - photoSnow) * (1.0 - steep);
    float screeAO = 1.0;
    if (scree > 0.01 && fade > 0.001) {
      vec4 sA = groundDetail(P + vec3(7.0, 0.0, 3.0), dPx, dPy, 1.0 / 2.0);    // blocks ~0.5 - 1 m
      vec4 sB = groundDetail(P, dPx, dPy, 1.0 / 8.0);                          // lobes, gullies
      vec3 sGrad = vec3(sA.r * 2.0 - 1.0, 0.0, sA.g * 2.0 - 1.0) * 0.6 * fade + vec3(sB.r * 2.0 - 1.0, 0.0, sB.g * 2.0 - 1.0) * 0.35 * fade;
      grad = mix(grad, sGrad, scree);
      vec3 sCol = mix(mean, vec3(luma(mean)) * vec3(1.02, 1.0, 0.96), 0.35) * u_params.z;
      sCol = mix(sCol, fallback, 1.0 - cover);
      sCol *= 0.8 + 0.45 * (sA.b - 0.5) * fade + 0.25 * (sB.b - 0.5);
      albedo = mix(albedo, sCol, scree * 0.8);
      screeAO = mix(1.0, mix(0.7, 1.05, sA.b), scree * fade);
    }
    N = normalize(Ng - grad);
    hDet = mix(hg, hr, rockish);
    // micro albedo with zero mean -> the orthophoto's mean colour is preserved
    float m = (hDet - 0.5) * mix(0.3, 0.55, rockish) + (ga - 0.5) * 0.3 * (1.0 - rockish) * green;
    albedo *= 1.0 + m;
    // grass: dry/fresh blade-tip hue jitter; forest floor: needle/leaf litter and moss patches instead of a flat tone
    float jitter = (ga - 0.5) * nearF;
    vec3 grassHue = mix(vec3(1.0), jitter > 0.0 ? vec3(1.1, 1.06, 0.78) : vec3(0.9, 1.03, 0.92), abs(jitter) * 1.6);
    albedo *= mix(vec3(1.0), grassHue, green * (1.0 - forest) * (1.0 - rockish));
    float litter = smoothstep(0.42, 0.68, hg + (ga - 0.5) * 0.6);
    vec3 floorTint = mix(vec3(0.82, 1.08, 0.72), vec3(1.45, 1.08, 0.66), litter);   // moss <-> litter
    albedo *= mix(vec3(1.0), floorTint, forest * fade * 0.75);
    cavity = mix(1.0, mix(0.72, 1.05, hDet), max(fade, nearF) * mix(0.5, 1.0, rockish)) * screeAO;

    // ---- on-foot range (< 50 m): high-frequency micro structure per surface class, with normals
    float microF = (1.0 - smoothstep(12.0, 50.0, dist)) * u_params.x;
    if (microF > 0.001) {
      vec4 m1 = groundDetail(P, dPx, dPy, 4.0);     // 25 cm period: clumps, clods
      vec4 m2 = groundDetail(P, dPx, dPy, 16.0);    // 6 cm period: blades, crumbs, grit
      vec4 pb = groundDetail(P + vec3(3.0, 0.0, 5.0), dPx, dPy, 3.0);   // pebbles / grit (tuft cells, ~3 cm)
      float rcM = 1.0;
      vec4 rm = vec4(0.0, 0.0, 0.0, 0.5);
      if (rockish > 0.01) rm = triDetail(u_rock, P, dPx, dPy, tw, 1.0, rcM);   // rock grain, 1 m period
      float rk = rockish;
      float forestW = forest * (1.0 - rk);
      float grassW = green * (1.0 - forest) * (1.0 - rk);
      float gravelW = grey * (1.0 - green) * (1.0 - rk);
      float earthW = clamp(1.0 - grassW - gravelW - forestW - rk, 0.0, 1.0);   // bare soil, fields, paths
      vec3 gm1 = vec3(m1.r * 2.0 - 1.0, 0.0, m1.g * 2.0 - 1.0);
      vec3 gm2 = vec3(m2.r * 2.0 - 1.0, 0.0, m2.g * 2.0 - 1.0);
      vec3 gpb = vec3(pb.r * 2.0 - 1.0, 0.0, pb.g * 2.0 - 1.0);
      vec3 mGrad = gm1 * (0.35 * grassW + 0.45 * earthW + 0.3 * forestW + 0.2 * gravelW)
                 + gm2 * (0.55 * grassW + 0.35 * earthW + 0.4 * forestW + 0.25 * gravelW)
                 + gpb * (0.6 * gravelW)
                 + rm.xyz * (0.5 * rk);
      N = normalize(N - mGrad * microF);
      float aM = grassW * ((m2.b - 0.5) * 0.55 + (m1.b - 0.5) * 0.3)
               + earthW * ((m1.b - 0.5) * 0.4 + (m2.a - 0.5) * 0.35)
               + forestW * ((m2.b - 0.5) * 0.4 + (m1.b - 0.5) * 0.35)
               + gravelW * ((pb.b - 0.5) * 0.6 + (pb.a - 0.5) * 0.4)
               + rk * ((rm.w - 0.5) * 0.5 + (rcM - 0.9) * 0.6);
      albedo *= 1.0 + aM * microF;
      cavity *= mix(1.0, 0.8 + 0.4 * m1.b, microF * 0.6);
    }
  }

  // ---------------------------------------------------------------- water (authoritative mask, conservative fallback)
  float known = 0.0;
  float water = 0.0;
  float shoreEnc = 1.0;
  if (u_hasWaterMask > 2.5) { known = 1.0; water = 1.0; }
  else if (u_hasWaterMask > 1.5) { known = 1.0; }
  else if (u_hasWaterMask > 0.5) {
    known = step(0.5, wm.g);
    water = known * clamp(wm.r / max(wm.g, 1e-3), 0.0, 1.0);
    shoreEnc = clamp(wm.b / max(wm.g, 1e-3), 0.0, 1.0);
  }
  if (known < 0.5 && v_skirt < 0.5 && u_params.w > 0.0) {
    // No vector data here (yet): only accept large, perfectly flat, homogeneous areas whose colour is clearly
    // blue/turquoise water. Grey/brown/red surfaces (runways, aprons, rail yards, roofs) and meadows never qualify.
    float flatExact = step(0.99995, Nf.y) * step(0.999, Ng.y);
    float blueish = smoothstep(0.0, 0.035, ps.b - ps.r) * smoothstep(-0.03, 0.01, ps.g - ps.r);
    float meanBlue = smoothstep(0.0, 0.03, pm.b - pm.r) * smoothstep(-0.03, 0.01, pm.g - pm.r);
    float colourful = smoothstep(0.1, 0.2, sat);
    float dark = 1.0 - smoothstep(0.05, 0.13, L);
    float turq = smoothstep(0.04, 0.1, min(ps.g, ps.b) - ps.r) * (1.0 - smoothstep(0.3, 0.45, L));
    float smoothArea = 1.0 - smoothstep(0.01, 0.04, abs(L - Lm));
    float score = max(dark * blueish * colourful, turq) * meanBlue * smoothArea * cover;
    water = flatExact * smoothstep(0.55, 0.85, score) * u_params.w;
    shoreEnc = 1.0;
  }
  bool isWater = water > 0.5;
  // land right at the shoreline: damp, darker, smoother
  float damp = (u_hasWaterMask > 0.5 && u_hasWaterMask < 1.5 && !isWater) ? smoothstep(0.04, 0.45, water) : 0.0;

  // ---------------------------------------------------------------- dynamic snow
  float macro = fbm(W.xz * 0.0035);                    // ~0..1, mean ~0.47
  float amount = u_season.y;
  float line = u_season.x - (amount - 0.5) * 400.0 + (macro - 0.47) * 450.0
             + Ng.z * 260.0 * clamp(slope * 5.0, 0.0, 1.0)        // north faces (n.z < 0) hold snow lower
             + (hDet - 0.5) * 90.0 * fade;
  float above = smoothstep(line - 110.0, line + 160.0, v_height);
  float stick = 1.0 - smoothstep(0.36, 0.6, 1.0 - mix(Ng.y, N.y, 0.3));
  float snow = above * stick * smoothstep(0.0, 0.3, amount);
  // walls too steep to hold a cover still keep snow on their bands / ledges
  snow = max(snow, above * ledge * 0.9 * smoothstep(0.0, 0.3, amount) * (1.0 - smoothstep(0.75, 0.95, 1.0 - Ng.y)));
  snow *= 1.0 - photoSnow * 0.85;                      // don't double-snow glaciers/firn in the photo
  snow *= isWater ? 0.0 : 1.0;
  snow = smoothstep(0.15, 0.85, snow);

  // ---------------------------------------------------------------- material
  float rough = mix(0.9, 0.85, rockish);
  rough = mix(rough, mix(0.45, 0.6, 1.0 - ice), photoSnow);
  vec3 iceAlb = photo * vec3(0.96, 1.0, 1.06) * u_params.z * 1.05;
  albedo = mix(albedo, iceAlb, photoSnow * 0.6);

  vec3 snowAlb = vec3(0.86, 0.89, 0.93) * (0.94 + 0.1 * hDet);
  vec3 snowN = normalize(mix(N, Ng, 0.65));
  albedo = mix(albedo, snowAlb, snow);
  N = normalize(mix(N, snowN, snow));
  rough = mix(rough, 0.6 + (hDet - 0.5) * 0.15, snow);

  // wetness: darker, smoother (not on snow)
  float wet = max(u_season.w, damp * 0.8) * (1.0 - snow) * (1.0 - photoSnow);
  albedo *= 1.0 - wet * mix(0.3, 0.15, rockish);
  rough = mix(rough, rough * 0.45, wet);

  float ao = cavity * mix(1.0, 0.88, smoothstep(0.25, 0.6, slope)) * mix(1.0, 0.94 + 0.06 * macro, 0.5);
  float matId = (snow > 0.5 || photoSnow > 0.5) ? MAT_SNOW : MAT_DEFAULT;

  if (isWater) {
    // body colour = the lake's own low-passed orthophoto tint (boats, glint and waves removed), dimmed to a
    // plausible water albedo; the lighting pass adds depth tint, waves, reflections and foam.
    // metallic slot = shore distance (sqrt-encoded), ao slot = 1 when the mask is authoritative.
    vec3 tint = mix(vec3(0.02, 0.04, 0.045), mean, cover) * u_params.z;
    tint *= min(1.0, 0.09 / max(luma(tint), 1e-4));
    // seaplane wake foam -> roughness slot (0.05 = none .. 0.95 = full foam), decoded by the lighting pass
    // Kelvin wave slopes -> normal slot (the lighting pass adds them to its own wave normal)
    float wakeF = 0.0;
    vec2 wg = vec2(0.0);
    if ((u_wake.w > 0.0 || u_trail[0].w >= 0.0) && length(v_rel.xz - u_wake.xy) < 800.0) {
      vec2 nz = vec2(groundDetail(P, dPx, dPy, 1.0 / 2.0).a, groundDetail(P, dPx, dPy, 2.0).b);
      wakeF = wakeFoamAt(v_rel.xz, nz, wg);
    }
    writeGBuffer(tint, vec3(-wg.x, 1.0, -wg.y), 0.05 + 0.9 * wakeF, shoreEnc, known, 0.0, MAT_WATER);
  } else {
    if (u_debugView > 0.5 && u_debugView < 1.5) { albedo = vec3(steep, rockish, scree) * 0.6 + 0.05; N = Ng; }
    if (u_debugView > 1.5 && u_debugView < 2.5) N = Ng;
    if (u_debugView > 2.5) { albedo = mix(fallback, photo, cover) * u_params.z; N = Ng; }
    writeGBuffer(clamp(albedo, 0.0, 0.95), N, rough, 0.0, ao, 0.0, matId);
  }
  gl_FragDepth = logDepth(v_logz);
}
`;

export const SHADOW_VS = /* glsl */ `
layout(location = 0) in vec3 a_pos;
uniform mat4 u_shadowViewProj;
uniform vec3 u_tileOffset;
#ifdef QUAD_MASK
layout(location = 2) in vec2 a_uv;
out vec2 v_uv;
#endif
void main() {
#ifdef QUAD_MASK
  v_uv = a_uv;
#endif
  gl_Position = u_shadowViewProj * vec4(a_pos + u_tileOffset, 1.0);
}
`;

// QUAD_MASK: a partially refined parent tile casts only from the quadrants it also draws in the
// G-buffer (same rule as TERRAIN_FS) – otherwise its coarse surface would shadow the finer children.
export const SHADOW_FS = /* glsl */ `
#ifdef QUAD_MASK
in vec2 v_uv;
uniform int u_quadMask;        // bit (qx + 2*qy) set = draw that quadrant
#endif
void main() {
#ifdef QUAD_MASK
  int q = (v_uv.x >= 0.5 ? 1 : 0) + (v_uv.y >= 0.5 ? 2 : 0);
  if (((u_quadMask >> q) & 1) == 0) discard;
#endif
}
`;

/** Reprojects ONE mercator source tile into the geographic tile texture (one draw per source tile). */
export const COMPOSE_FS = /* glsl */ `
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_src;      // unit 0: SRGB8_ALPHA8 source tile (north row first)
uniform float u_yLut[33];     // mercator y (tiles, relative to first row) at texV = i/32, texV 0 = south
uniform vec2 u_x;             // mercator x (tiles, relative to first column) = u_x.x + u_x.y * texU
uniform vec2 u_grid;          // cols, rows
uniform vec2 u_cell;          // this source tile's col, row
void main() {
  float tx = u_x.x + u_x.y * v_uv.x;
  float fv = clamp(v_uv.y, 0.0, 1.0) * 32.0;
  int i = int(min(floor(fv), 31.0));
  float ty = mix(u_yLut[i], u_yLut[i + 1], fv - float(i));
  float col = clamp(floor(tx), 0.0, u_grid.x - 1.0);
  float row = clamp(floor(ty), 0.0, u_grid.y - 1.0);
  if (col != u_cell.x || row != u_cell.y) discard;
  vec2 st = clamp(vec2(tx - col, ty - row), 0.0, 1.0);
  o_color = vec4(texture(u_src, st).rgb, 1.0);
}
`;
