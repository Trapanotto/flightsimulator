// GLSL ES 3.00 sources for the vegetation passes (trees: mesh LOD0/1 + impostor LOD2, shadow, grass).
// Chunk order in every shader: <frame>, <noise>, then <veg_common> (trees) / <veg_season> (colour helpers).
import { registerChunk } from '../../core/gl';
import { MAX_SCALE, MIN_SCALE } from './placement';
import { ALPHA_CUT } from './atlas';

const f = (x: number) => x.toFixed(4);

let registered = false;
export function registerVegetationChunks() {
  if (registered) return;
  registered = true;

  // Instance transform shared by the tree G-buffer, impostor and shadow vertex shaders (needs <frame> + <noise> first).
  registerChunk('veg_common', /* glsl */ `
layout(location = 0) in vec3 a_pos;    // model space
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_aux;    // ao, part (0 bark, 1..11 card tile+1, 12 core), sway weight, model height
layout(location = 4) in vec4 a_inst;   // x, z relative to cell origin (m), absolute y (m AMSL), yaw (rad)   [instanced]
layout(location = 5) in vec4 a_attr;   // unorm bytes: scale, colour variation, random, species              [instanced]
uniform vec3 u_origin;  // cell origin (world) minus camera, y = -camera y
uniform vec4 u_ring;    // width scale, height scale, unused, 1 = shrink trees towards the outer fade edge
uniform vec4 u_fade;    // inner crossfade band (a, b), outer crossfade band (c, d) in metres

// Per-instance scale, camera-relative base position and the two LOD crossfade factors.
void vegInstance(out float ws, out float hs, out vec3 base, out vec2 fade) {
  float mult = mix(${f(MIN_SCALE)}, ${f(MAX_SCALE)}, a_attr.x);
  ws = mult * u_ring.x;
  hs = mult * u_ring.y * (0.9 + 0.2 * a_attr.z);
  base = u_origin + a_inst.xyz;
  float dist = length(base);
  fade.x = smoothstep(u_fade.x, u_fade.y, dist);
  fade.y = 1.0 - smoothstep(u_fade.z, u_fade.w, dist);
}

// Foliage part id of this vertex (0 bark, 1..11 atlas card tile + 1, 12 crown core).
float vegPart() {
  return a_aux.y;
}

// Returns the rel-space (camera relative, curvature NOT applied) vertex position.
vec3 vegTransform(out vec3 nrm, out vec2 fade, out float worldY) {
  float ws, hs;
  vec3 base;
  vegInstance(ws, hs, base, fade);
  float c = cos(a_inst.w);
  float s = sin(a_inst.w);
  float shrink = mix(1.0, mix(0.25, 1.0, fade.y), u_ring.w);
  vec3 p = vec3(a_pos.x * ws, a_pos.y * hs, a_pos.z * ws) * shrink;
  p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);

  // wind: gusts travel with the wind; sway grows quadratically with height
  vec2 wv = u_wind.xz;
  float wl = length(wv);
  vec2 wdir = wl > 0.05 ? wv / wl : vec2(0.7071);
  vec2 wp = base.xz + u_camPos.xz;
  float gust = vnoise(wp * 0.011 - wdir * (u_time.x * (0.5 + wl * 0.12)));
  float strength = (0.35 + min(wl, 25.0) * 0.07) * (0.6 + gust * (0.5 + u_wind.w));
  float ph = a_attr.z * 6.2831853;
  float osc = 0.5 + 0.5 * sin(u_time.x * (1.2 + gust * 1.3) + ph);
  float sw = a_aux.z * a_aux.z * hs * a_aux.w * 0.0065 * strength;
  vec3 sway = vec3(wdir.x, 0.0, wdir.y) * (sw * (0.5 + osc))
            + vec3(sin(u_time.x * 4.3 + ph * 3.0 + a_pos.y), 0.0, cos(u_time.x * 3.7 + ph * 2.0 + a_pos.x)) * (sw * 0.12);
  // leaf flutter on the cards (small, fades with distance)
  if (a_aux.y > 0.5 && a_aux.y < 11.5) {
    float fl = sin(u_time.x * (3.1 + gust * 2.0) + dot(a_pos, vec3(2.3, 3.7, 1.9)) + ph * 5.0);
    float fadeD = 1.0 - smoothstep(60.0, 180.0, length(base));
    sway += a_nrm * (fl * 0.045 * (0.35 + strength) * fadeD * ws);
  }

  vec3 n = normalize(vec3(a_nrm.x / ws, a_nrm.y / hs, a_nrm.z / ws));
  nrm = vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z);
  worldY = a_inst.y + a_pos.y * hs * shrink;
  return base + p + sway;
}
vec3 vegObjectPos() {
  return a_pos + vec3(a_attr.z * 37.0, a_attr.y * 91.0, a_attr.x * 13.0);
}
`);

  // Seasonal leaf amount, noise and colours (needs <frame> + <noise>).
  registerChunk('veg_season', /* glsl */ `
#define ALPHA_CUT ${f(ALPHA_CUT)}
// kind: 0 evergreen conifer, 1 larch, 2 broadleaf, 3 scrub. Returns 0 (bare) .. 1 (full foliage).
float vegLeaf(float kind, float doy) {
  if (kind < 0.5) return 1.0;
  if (kind < 1.5) return smoothstep(105.0, 135.0, doy) * (1.0 - smoothstep(320.0, 350.0, doy));
  if (kind < 2.5) return smoothstep(100.0, 130.0, doy) * (1.0 - smoothstep(300.0, 335.0, doy));
  return max(0.3, smoothstep(95.0, 125.0, doy) * (1.0 - smoothstep(305.0, 340.0, doy)));
}
float vegNoise(vec3 p) {
  return vnoise3(p * 2.1) * 0.62 + vnoise3(p * 5.7 + 3.1) * 0.38;
}
// Seasonal foliage colour. iv = instance variation 0..1, lv = per-leaf variation 0..1, maple = 1 for the red/yellow leaf type.
vec3 vegFoliageColor(vec3 base, float kind, float doy, float iv, float lv, float maple) {
  vec3 col = base;
  float leaf = vegLeaf(kind, doy);
  if (kind > 0.5 && kind < 1.5) {
    // larch: fresh light needles in spring, gold in autumn, bare twigs in winter
    float spr = 1.0 - smoothstep(110.0, 150.0, doy);
    float aut = smoothstep(280.0, 312.0, doy + (iv - 0.5) * 18.0 + (lv - 0.5) * 8.0);
    col = mix(base, vec3(0.090, 0.150, 0.035), spr);
    col = mix(col, vec3(0.300, 0.170, 0.025) * (0.8 + 0.4 * iv), aut);
    col = mix(vec3(0.060, 0.042, 0.030), col, smoothstep(0.05, 0.6, leaf));
  } else if (kind > 1.5) {
    // broadleaf / scrub: spring green, summer, golden / orange / red autumn, bare in winter
    float spr = 1.0 - smoothstep(112.0, 155.0, doy);
    float aut = smoothstep(262.0, 305.0, doy + (iv - 0.5) * 24.0 + (lv - 0.5) * 14.0);
    float k = fract(iv * 3.7 + lv * 0.9);
    vec3 orange = mix(vec3(0.260, 0.140, 0.020), vec3(0.300, 0.070, 0.012), k);
    vec3 yellow = vec3(0.340, 0.230, 0.030);
    vec3 red = vec3(0.330, 0.045, 0.010);
    float pick = fract(lv * 7.31 + iv * 2.3);
    vec3 autCol = mix(orange, yellow, step(0.62, pick) * 0.8);
    autCol = mix(autCol, red, maple * step(0.5, fract(lv * 3.1 + iv * 1.7)) * 0.75);
    vec3 c2 = mix(base, base * vec3(2.3, 2.2, 1.4), spr);
    c2 = mix(c2, autCol, aut);
    col = mix(vec3(0.050, 0.040, 0.034), c2, smoothstep(0.08, 0.7, leaf));
  }
  return col;
}
// Snow on up-facing foliage above the (seasonal) snow line.
vec3 vegSnow(vec3 col, vec3 N, float wy, float n, float kind) {
  float snowAlt = smoothstep(u_season.x - 250.0, u_season.x + 100.0, wy);
  float snow = u_season.y * snowAlt * smoothstep(0.1, 0.65, N.y + (n - 0.5) * 0.5);
  if (kind > 1.5 && kind < 2.5) snow *= 0.35;
  return mix(col, vec3(0.70, 0.72, 0.76), clamp(snow, 0.0, 0.9));
}
// 4x4 Bayer matrix, stable in screen space (screen-door LOD crossfade).
float bayer4(vec2 fc) {
  int x = int(fc.x) & 3;
  int y = int(fc.y) & 3;
  int i = x + y * 4;
  float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
  return (m[i] + 0.5) / 16.0;
}
// Interleaved gradient noise: cheap, well distributed per-pixel threshold.
float ign(vec2 fc) {
  return fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715))));
}
`);
}

// ================================================================================================ trees LOD0 / LOD1

export const GBUFFER_VS = /* glsl */ `
#include <frame>
#include <noise>
#include <veg_common>
out vec3 v_nrm;
out vec3 v_opos;
out vec3 v_rel;
out vec2 v_uv;
out float v_ao;
out float v_wy;
out float v_logz;
flat out float v_part;
flat out vec2 v_fade;
flat out vec2 v_var;
void main() {
  vec3 n;
  vec2 fade;
  float wy;
  vec3 rel = vegTransform(n, fade, wy);
  v_rel = rel;
  rel = applyCurvature(rel);
  gl_Position = u_viewProj * vec4(rel, 1.0);
  v_logz = logDepthVarying(gl_Position);
  v_nrm = n;
  v_opos = vegObjectPos();
  v_uv = a_uv;
  v_ao = a_aux.x;
  v_part = vegPart();
  v_wy = wy;
  v_fade = fade;
  v_var = a_attr.yz;
}
`;

export const GBUFFER_FS = /* glsl */ `
#include <frame>
#include <noise>
#include <gbuffer>
#include <veg_season>
in vec3 v_nrm;
in vec3 v_opos;
in vec3 v_rel;
in vec2 v_uv;
in float v_ao;
in float v_wy;
in float v_logz;
flat in float v_part;
flat in vec2 v_fade;
flat in vec2 v_var;
uniform vec4 u_pal;        // rgb summer albedo, a = seasonal kind
uniform vec4 u_bark;       // rgb bark colour, a = smoothness (0 furrowed .. 1 smooth)
uniform sampler2D u_atlas; // procedural foliage atlas (see atlas.ts)

// Surface-gradient bump mapping from a scalar height h (metres) using screen-space derivatives.
vec3 bumpNormal(vec3 N, vec3 p, float h, float k) {
  vec3 dpx = dFdx(p);
  vec3 dpy = dFdy(p);
  float dhx = dFdx(h);
  float dhy = dFdy(h);
  vec3 r1 = cross(dpy, N);
  vec3 r2 = cross(N, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * N - k * grad);
}

void main() {
  // atlas lookup first (uniform control flow, valid derivatives for mip selection)
  float tileId = max(v_part - 1.0, 0.0);
  vec2 tc = vec2(mod(tileId, 4.0), floor(tileId / 4.0));
  vec4 tx = texture(u_atlas, (tc + clamp(v_uv, 0.0, 1.0) * 0.96 + 0.02) * 0.25);

  // LOD / distance crossfade: ring A keeps d < fadeOut, ring B keeps d >= 1 - fadeIn (exact complement)
  float dth = bayer4(gl_FragCoord.xy);
  if (dth < 1.0 - v_fade.x || dth >= v_fade.y) discard;
  // close to the camera big flat leaf cards would fill the view: dither them out between 1 and 3 m
  if (v_part > 0.5 && v_part < 11.5) {
    float nearK = smoothstep(1.0, 3.0, length(v_rel));
    if (ign(gl_FragCoord.xy + 31.0) >= nearK) discard;
  }

  float doy = u_season.z * 365.0;
  float kind = u_pal.a;
  float leaf = vegLeaf(kind, doy);
  bool bark = v_part < 0.5;
  bool core = v_part > 11.5;
  float n = vegNoise(v_opos);
  vec3 N = normalize(v_nrm);
  vec3 col;
  float ao;
  float tv = v_var.x - 0.5;

  if (bark) {
    // procedural bark: furrowed for conifers, smooth grey for beech
    float smoothBark = u_bark.a;
    float warp = vnoise(vec2(v_uv.y * 0.9, v_uv.x * 3.0)) * 2.2;
    float fur = vnoise(vec2(v_uv.x * mix(16.0, 7.0, smoothBark) + warp, v_uv.y * mix(1.5, 4.0, smoothBark)));
    float ridge = 1.0 - abs(fur - 0.5) * 2.0;
    float fine = vnoise(vec2(v_uv.x * 60.0, v_uv.y * 9.0));
    float hgt = (ridge * 0.022 + fine * 0.004) * mix(1.0, 0.3, smoothBark);
#if LOD == 0
    N = bumpNormal(N, v_rel, hgt, 1.0);
#endif
    float lenti = smoothstep(0.55, 0.8, vnoise(vec2(v_uv.x * 30.0, v_uv.y * 3.0 + 5.0)));
    col = u_bark.rgb * (0.8 + 0.4 * v_var.x) * (0.55 + 0.6 * ridge);
    col = mix(col, col * 0.25, lenti * smoothBark * step(0.5, u_bark.r * 6.0));   // birch: dark lenticels on pale bark
    ao = mix(0.35, 1.0, v_ao) * (0.7 + 0.3 * ridge);
  } else {
    // seasonal thinning: deciduous crowns lose their leaves in patches
    float thr = mix(0.10, 1.02, leaf);
    if (n > thr) discard;
    float shade = 0.7;
    float lv = 0.5;
    if (core) {
      if (kind > 0.5 && leaf < 0.4) discard;
      shade = 0.34;
    } else {
      // stochastic alpha test (alpha-to-coverage like soft edges once temporally resolved)
      if (tx.a < ALPHA_CUT + (ign(gl_FragCoord.xy) - 0.5) * 0.3) discard;
      shade = tx.r;
      lv = tx.g;
    }
    vec3 base = u_pal.rgb * (1.0 + 0.45 * tv);
    base.r *= 1.0 + 0.25 * tv;
    base.b *= 1.0 - 0.15 * tv;
    float maple = abs(v_part - 5.0) < 0.5 ? 1.0 : 0.0;
    col = vegFoliageColor(base, kind, doy, v_var.y, lv, maple) * (0.46 + 0.95 * shade);
    col = vegSnow(col, N, v_wy, n, kind);
    ao = mix(0.30, 1.0, v_ao) * (0.85 + 0.15 * n) * (core ? 0.7 : 1.0);
  }
  writeGBuffer(col, N, 0.85, 0.0, ao, 0.0, bark ? MAT_DEFAULT : MAT_FOLIAGE);
  gl_FragDepth = logDepth(v_logz);
}
`;

// ================================================================================================ impostors (LOD2)

export const IMPOSTOR_VS = /* glsl */ `
#include <frame>
#include <noise>
#include <veg_common>
uniform vec4 u_imp;   // x = height (m) at scale 1, y = crown radius (m), z = shape id (species), w = unused
out vec2 v_p;
out float v_wy;
out float v_logz;
flat out vec4 v_geo;    // height, crown radius, 0 = side billboard / 1 = top disc, view weight
flat out vec3 v_rgt;
flat out vec3 v_nq;
flat out vec2 v_fade;
flat out vec2 v_var;
void main() {
  float ws, hs;
  vec3 base;
  vec2 fade;
  vegInstance(ws, hs, base, fade);
  float shrink = mix(1.0, mix(0.25, 1.0, fade.y), u_ring.w);
  float Hs = u_imp.x * hs * shrink;
  float Rs = u_imp.y * ws * shrink;
  vec3 toCam = normalize(-(base + vec3(0.0, Hs * 0.5, 0.0)));
  float elev = abs(toCam.y);
  vec3 rel;
  vec3 rgt;
  vec3 nq;
  vec2 p;
  float wgt;
  float wy;
  if (a_aux.y < 0.5) {
    // vertical billboard facing the camera around the Y axis, pushed slightly towards the viewer
    vec3 hdir = vec3(toCam.x, 0.0, toCam.z);
    float hl = length(hdir);
    hdir = hl > 0.001 ? hdir / hl : vec3(0.0, 0.0, 1.0);
    rgt = vec3(hdir.z, 0.0, -hdir.x);
    nq = hdir;
    float hw = Rs * 1.3;
    float hy = (a_pos.y * 0.5 + 0.5) * Hs;
    rel = base + hdir * (Rs * 0.45) + rgt * (a_pos.x * hw) + vec3(0.0, hy, 0.0);
    p = vec2(a_pos.x * hw, hy);
    wgt = 1.0 - smoothstep(0.55, 0.92, elev);
    wy = a_inst.y + hy;
  } else {
    // horizontal disc seen from above
    float hw = Rs * 1.2;
    float yTop = Hs * 0.62;
    rel = base + vec3(a_pos.x * hw, yTop, a_pos.z * hw);
    rgt = vec3(1.0, 0.0, 0.0);
    nq = vec3(0.0, 1.0, 0.0);
    p = vec2(a_pos.x * hw, a_pos.z * hw);
    wgt = smoothstep(0.22, 0.68, elev);
    wy = a_inst.y + yTop;
  }
  rel = applyCurvature(rel);
  gl_Position = u_viewProj * vec4(rel, 1.0);
  v_logz = logDepthVarying(gl_Position);
  v_p = p;
  v_wy = wy;
  v_geo = vec4(Hs, Rs, a_aux.y, wgt);
  v_rgt = rgt;
  v_nq = nq;
  v_fade = fade;
  v_var = a_attr.yz;
}
`;

export const IMPOSTOR_FS = /* glsl */ `
#include <frame>
#include <noise>
#include <gbuffer>
#include <veg_season>
in vec2 v_p;
in float v_wy;
in float v_logz;
flat in vec4 v_geo;
flat in vec3 v_rgt;
flat in vec3 v_nq;
flat in vec2 v_fade;
flat in vec2 v_var;
uniform vec4 u_pal;
uniform vec4 u_imp;
uniform vec4 u_crown;

// Side silhouette of species sp at metres p = (across, height). Returns coverage, local ball normal and ao.
// The conifer / broadleaf envelopes use exactly the formulas of the LOD0/1 meshes (meshes.ts / species.ts crownWidth),
// u_crown = (crown bottom or start as height fraction, egg skew e, fullness p, trunk radius).
bool impSide(float sp, vec2 p, float Hs, float Rs, float seed, out vec3 nl, out float aoo) {
  float h = p.y / Hs;
  float ax = abs(p.x);
  nl = vec3(0.0, 0.3, 0.95);
  aoo = 1.0;
  bool conifer = sp < 2.5 || (sp > 4.5 && sp < 5.5);
  if (conifer) {
    // spruce 0, fir 1, larch 2, stone pine 5
    float cs = u_crown.x;
    float t = (h - cs) / (0.97 - cs);
    if (t < 0.0) {
      nl = vec3(0.0, 0.0, 1.0);
      return ax < 0.16 + Rs * 0.03 && h > 0.0;
    }
    if (t > 1.0) return ax < 0.1 && h < 1.0;
    float w;
    if (sp < 0.5) w = 0.03 + 0.97 * pow(1.0 - t, 0.85);
    else if (sp < 1.5) w = 0.05 + 0.95 * pow(1.0 - t, 0.62);
    else if (sp < 2.5) w = 0.04 + 0.9 * (1.0 - t);
    else w = t < 0.3 ? 0.62 + 0.38 * sin(t / 0.3 * 1.5708) : pow(cos((t - 0.3) / 0.7 * 1.5708), 0.85) * 0.98 + 0.02;
    float tiers = sp < 0.5 ? 12.0 : (sp < 1.5 ? 10.0 : (sp < 2.5 ? 8.0 : 9.0));
    float ft = fract(t * tiers + hash11(seed * 7.0));
    float tooth = (sp > 1.5 && sp < 2.5) ? 0.12 : 0.2;
    w *= 1.0 + tooth * 0.5 - tooth * ft;
    w *= 0.86 + 0.28 * vnoise(vec2(h * 24.0 + seed * 11.0, p.x > 0.0 ? 7.0 : 1.0));
    w = max(w, 0.025) * Rs;
    float nx = clamp(p.x / max(w, 0.05), -1.0, 1.0);
    nl = normalize(vec3(nx, 0.42, sqrt(max(0.04, 1.0 - nx * nx))));
    aoo = mix(0.38, 1.0, t) * (0.7 + 0.3 * (1.0 - abs(nx)));
    return ax < w;
  }
  if (sp > 3.5 && sp < 4.5) {
    // scrub: rounded bush
    vec2 e = vec2(p.x / (Rs * 0.95), (h - 0.5) / 0.5);
    float r = length(e);
    float ang = atan(e.y, e.x);
    float lump = 0.84 + 0.3 * vnoise(vec2(ang * 3.0 + seed * 9.0, seed * 4.0));
    nl = normalize(vec3(e.x, e.y, sqrt(max(0.05, 1.0 - r * r))));
    aoo = 0.5 + 0.5 * clamp(0.5 + 0.5 * e.y, 0.0, 1.0);
    return r < lump;
  }
  // broadleaf: clear trunk, egg shaped crown sin(pi t^e)^p
  float bt = u_crown.x;
  float tt = (h - bt) / (0.985 - bt);
  if (tt < 0.0 || tt > 1.0) {
    nl = vec3(0.0, 0.0, 1.0);
    float trunkW = u_crown.w * (Rs / max(u_imp.y, 0.1)) * mix(1.3, 0.8, clamp(h / bt, 0.0, 1.0));
    return ax < trunkW && h > 0.0 && h < 0.985;
  }
  float w = pow(max(0.0, sin(3.14159265 * pow(tt, u_crown.y))), u_crown.z);
  float lump = 0.9 + 0.2 * vnoise(vec2(h * 9.0 + seed * 13.0, p.x > 0.0 ? 3.0 : 5.0)) + 0.08 * vnoise(vec2(h * 31.0 + seed * 5.0, p.x > 0.0 ? 9.0 : 2.0));
  float wd = Rs * w * lump;
  float nx = clamp(p.x / max(wd, 0.05), -1.0, 1.0);
  nl = normalize(vec3(nx * 0.9, (tt - 0.46) * 1.5, sqrt(max(0.08, 1.0 - nx * nx))));
  aoo = 0.4 + 0.6 * clamp(0.25 + 0.75 * tt - 0.15 * abs(nx), 0.0, 1.0);
  return ax < wd;
}

void main() {
  float dth = bayer4(gl_FragCoord.xy);
  if (dth < 1.0 - v_fade.x || dth >= v_fade.y) discard;
  // blend between the side billboard and the top-view disc (independent per-pixel threshold)
  if (ign(gl_FragCoord.xy + 17.0) >= v_geo.w) discard;

  float sp = u_imp.z;
  float kind = u_pal.a;
  float Hs = v_geo.x;
  float Rs = v_geo.y;
  float seed = v_var.y + v_var.x * 0.37;
  vec3 N;
  float ao;
  vec2 q = v_p / max(Rs, 1.0) * 3.0;

  if (v_geo.z < 0.5) {
    vec3 nl;
    float aoo;
    if (!impSide(sp, v_p, Hs, Rs, seed, nl, aoo)) discard;
    N = normalize(v_rgt * nl.x + vec3(0.0, 1.0, 0.0) * nl.y + v_nq * nl.z);
    ao = aoo;
  } else {
    float r = length(v_p) / Rs;
    float ang = atan(v_p.y, v_p.x);
    float lim = 0.92 * (0.84 + 0.2 * vnoise(vec2(ang * 3.0 + seed * 7.0, 0.7)) + 0.1 * vnoise(vec2(ang * 9.0, seed * 3.0)));
    bool isConifer = sp < 2.5 || (sp > 4.5 && sp < 5.5);
    if (!isConifer) lim *= 1.04;
    if (r > lim) discard;
    float ny = sqrt(max(0.1, 1.0 - r * r));
    N = normalize(vec3(v_p.x / Rs * 0.8, ny, v_p.y / Rs * 0.8));
    ao = 0.55 + 0.45 * ny;
    q = v_p / max(Rs, 1.0) * 3.0;
  }

  float doy = u_season.z * 365.0;
  float leaf = vegLeaf(kind, doy);
  float cl = vnoise(q * 2.0) * 0.6 + vnoise(q * 5.3 + 4.0) * 0.4;
  // bare deciduous crowns in winter: thin out
  if (kind > 0.5 && cl > mix(0.30, 1.05, leaf)) discard;
  float tv = v_var.x - 0.5;
  vec3 base = u_pal.rgb * (1.0 + 0.45 * tv);
  base.r *= 1.0 + 0.25 * tv;
  base.b *= 1.0 - 0.15 * tv;
  float lv = vnoise(q * 3.0 + seed * 5.0);
  vec3 col = vegFoliageColor(base, kind, doy, v_var.y, lv, step(0.5, fract(seed * 3.3))) * (0.52 + 0.8 * cl);
  col = vegSnow(col, N, v_wy, cl, kind);
  writeGBuffer(col, N, 0.85, 0.0, ao * (0.85 + 0.15 * cl), 0.0, MAT_FOLIAGE);
  gl_FragDepth = logDepth(v_logz);
}
`;

// ================================================================================================ shadows

export const SHADOW_VS = /* glsl */ `
#include <frame>
#include <noise>
#include <veg_common>
uniform mat4 u_shadowViewProj;
out vec3 v_opos;
out vec2 v_uv;
flat out float v_part;
void main() {
  vec3 n;
  vec2 fade;
  float wy;
  vec3 rel = vegTransform(n, fade, wy);
  gl_Position = u_shadowViewProj * vec4(rel, 1.0);
  v_opos = vegObjectPos();
  v_uv = a_uv;
  v_part = vegPart();
}
`;

export const SHADOW_FS = /* glsl */ `
#include <frame>
#include <noise>
#include <veg_season>
in vec3 v_opos;
in vec2 v_uv;
flat in float v_part;
uniform vec4 u_pal;
uniform sampler2D u_atlas;
void main() {
  float tileId = max(v_part - 1.0, 0.0);
  vec2 tc = vec2(mod(tileId, 4.0), floor(tileId / 4.0));
  float a = textureLod(u_atlas, (tc + clamp(v_uv, 0.0, 1.0) * 0.96 + 0.02) * 0.25, 1.0).a;
  if (v_part > 0.5 && v_part < 11.5 && a < ALPHA_CUT) discard;
  if (u_pal.a > 0.5 && v_part > 0.5) {
    float leaf = vegLeaf(u_pal.a, u_season.z * 365.0);
    if (leaf < 0.98 && vegNoise(v_opos) > mix(0.10, 1.02, leaf)) discard;
  }
}
`;

// ================================================================================================ grass

export const GRASS_VS = /* glsl */ `
#include <frame>
#include <noise>
layout(location = 0) in vec3 a_pos;    // blade vertex in tuft space (m)
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec2 a_uv;     // x across the blade, y along the blade
layout(location = 3) in vec4 a_aux;    // x = height fraction (sway weight), y = blade tint, z, w = unused
layout(location = 4) in vec4 a_inst;   // x, z relative to cell origin, absolute y, yaw
layout(location = 5) in vec4 a_attr;   // unorm bytes: scale, colour variation, random, class
layout(location = 6) in vec4 a_col;    // unorm bytes: orthophoto ground colour (sRGB), a = 1 when known
uniform vec3 u_origin;  // cell origin minus camera (y = -camera y)
uniform vec4 u_fade;    // inner crossfade band (a, b), outer fade band (c, d) in metres
uniform vec4 u_g;       // x = smallest scale in the outer fade band, z = global density 0..1, w = altitude fade 1 (on the ground) .. 0 (gone)
out vec3 v_nrm;
out float v_h;
out float v_tint;
out float v_wy;
out float v_logz;
flat out vec2 v_fade;
flat out vec4 v_gv;     // class, colour variation, random, patch noise
flat out float v_dens;
flat out float v_fl;    // 0 blade, 1 flower stalk, 2 blossom
flat out vec4 v_col;    // ground colour (sRGB) + known flag
flat out float v_far;   // 0 near .. 1 far: blade colour approaches the ground colour
void main() {
  float cls = floor(a_attr.w * 255.0 + 0.5);
  vec3 base = u_origin + a_inst.xyz;
  vec2 wp = base.xz + u_camPos.xz;
  float fl = a_aux.z;
  float flowerOn = 1.0;
  if (fl > 0.5) {
    // flower meadows: patchy, only on meadow tufts, from May to September, more towards the alps
    float doyv = u_season.z * 365.0;
    float season = smoothstep(115.0, 150.0, doyv) * (1.0 - smoothstep(255.0, 285.0, doyv));
    float altW = 0.4 + 0.6 * smoothstep(800.0, 1600.0, a_inst.y);
    float patchF = smoothstep(0.38, 0.62, vnoise(wp * 0.03));
    float pick = hash11(a_attr.z * 91.7 + a_attr.y * 13.3);
    flowerOn = step(pick, (0.6 * patchF + 0.05) * season * altW) * (cls < 1.5 ? 1.0 : 0.0);
    if (flowerOn < 0.5) {
      gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // not shown on this tuft: clipped
      return;
    }
  }
  float hm = 1.0;
  float wm = 1.0;
  if (cls < 1.5) { hm = 1.25; wm = 1.0; }
  else if (cls < 2.5) { hm = 0.8; wm = 1.0; }
  else if (cls < 3.5) { hm = 1.2; wm = 1.1; }
  else if (cls < 4.5) { hm = 0.45; wm = 1.0; }
  else if (cls < 5.5) { hm = 1.4; wm = 1.0; }
  else { hm = 1.5; wm = 1.1; }
  float mult = mix(0.75, 1.3, a_attr.x);
  float dist = length(base);
  float fin = smoothstep(u_fade.x, u_fade.y, dist);
  float fout = 1.0 - smoothstep(u_fade.z, u_fade.w, dist);
  // scale towards zero with distance and with height above ground, so the carpet melts into the terrain texture
  float agl = smoothstep(0.0, 1.0, u_g.w);
  float shrink = mix(u_g.x, 1.0, fout) * agl;
  float widen = 1.0;
  float c = cos(a_inst.w);
  float s = sin(a_inst.w);
  vec3 p = vec3(a_pos.x * wm * widen * sqrt(mult), a_pos.y * hm * mult * shrink, a_pos.z * wm * widen * sqrt(mult));
  p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);

  vec2 wv = u_wind.xz;
  float wl = length(wv);
  vec2 wdir = wl > 0.05 ? wv / wl : vec2(0.7071);
  float gust = vnoise(wp * 0.07 - wdir * (u_time.x * (0.8 + wl * 0.3)));
  float amp = (0.05 + min(wl, 20.0) * 0.012) * (0.45 + gust * (0.9 + u_wind.w));
  float ph = a_attr.z * 6.2831853;
  float sw = a_aux.x * a_aux.x * hm * mult * shrink;
  vec3 sway = vec3(wdir.x, 0.0, wdir.y) * (sw * amp * (0.65 + 0.35 * sin(u_time.x * (2.0 + gust * 2.0) + ph + wp.x * 0.45)))
            + vec3(sin(u_time.x * 3.1 + ph * 2.0 + a_pos.x * 40.0), 0.0, cos(u_time.x * 2.7 + ph + a_pos.z * 40.0)) * (sw * amp * 0.18);
  vec3 rel = base + p + sway;

  vec3 n = vec3(c * a_nrm.x + s * a_nrm.z, a_nrm.y, -s * a_nrm.x + c * a_nrm.z);
  v_nrm = normalize(mix(n, vec3(0.0, 1.0, 0.0), 0.8)); // lit like the ground below: no black silhouettes
  v_h = a_aux.x;
  v_tint = a_aux.y;
  v_wy = a_inst.y + p.y;
  v_fade = vec2(fin, fout);
  v_gv = vec4(cls, a_attr.y, a_attr.z, vnoise(wp * 0.02));
  v_dens = u_g.z * (0.15 + 0.85 * u_g.w);
  v_fl = fl;
  v_col = a_col;
  v_far = smoothstep(5.0, 45.0, dist);
  rel = applyCurvature(rel);
  gl_Position = u_viewProj * vec4(rel, 1.0);
  v_logz = logDepthVarying(gl_Position);
}
`;

export const GRASS_FS = /* glsl */ `
#include <frame>
#include <noise>
#include <gbuffer>
#include <veg_season>
in vec3 v_nrm;
in float v_h;
in float v_tint;
in float v_wy;
in float v_logz;
flat in vec2 v_fade;
flat in vec4 v_gv;
flat in float v_dens;
flat in float v_fl;
flat in vec4 v_col;
flat in float v_far;
void main() {
  float dth = bayer4(gl_FragCoord.xy);
  if (dth < 1.0 - v_fade.x || dth >= v_fade.y) discard;
  // global density option: thin by tuft random
  if (v_gv.z > v_dens) discard;
  float doy = u_season.z * 365.0;
  float cls = v_gv.x;
  float pn = v_gv.w;
  float rv = v_gv.y;
  if (v_fl > 1.5) {
    // blossom colour per flower patch: white, yellow, violet, red, blue
    float ci = floor(fract(pn * 3.7 + rv * 0.31) * 5.0);
    vec3 fc = ci < 0.5 ? vec3(0.62, 0.60, 0.52) : (ci < 1.5 ? vec3(0.55, 0.40, 0.02) : (ci < 2.5 ? vec3(0.17, 0.06, 0.26) : (ci < 3.5 ? vec3(0.45, 0.07, 0.09) : vec3(0.07, 0.10, 0.34))));
    writeGBuffer(fc, vec3(0.0, 1.0, 0.0), 0.7, 0.0, 1.0, 0.0, MAT_FOLIAGE);
    gl_FragDepth = logDepth(v_logz);
    return;
  }

  vec3 lo;
  vec3 hi;
  if (cls < 1.5) { lo = vec3(0.050, 0.088, 0.020); hi = vec3(0.125, 0.190, 0.045); }
  else if (cls < 2.5) { lo = vec3(0.030, 0.056, 0.016); hi = vec3(0.070, 0.115, 0.030); }
  else if (cls < 3.5) { lo = vec3(0.036, 0.064, 0.016); hi = vec3(0.080, 0.125, 0.030); }
  else if (cls < 4.5) { lo = vec3(0.060, 0.100, 0.022); hi = vec3(0.130, 0.200, 0.048); }
  else if (cls < 5.5) { lo = vec3(0.065, 0.100, 0.020); hi = vec3(0.140, 0.190, 0.042); }
  else { lo = vec3(0.045, 0.080, 0.022); hi = vec3(0.105, 0.160, 0.040); }
  // patchy hue: yellower / bluer meadows
  float hue = pn * 0.8 + (rv - 0.5) * 0.4;
  lo *= vec3(1.0 + 0.35 * hue, 1.0, 1.0 - 0.25 * hue);
  hi *= vec3(1.0 + 0.45 * hue, 1.0, 1.0 - 0.3 * hue);
  vec3 col = mix(lo, hi, smoothstep(0.0, 1.0, v_h) * (0.75 + 0.5 * v_tint));
  col *= mix(vec3(1.0), vec3(1.22, 1.06, 0.62), smoothstep(0.55, 1.0, v_h) * 0.55); // lighter, yellower tips
  // season: spring flush, dry straw in autumn, winter
  float spring = smoothstep(90.0, 135.0, doy);
  float autumn = smoothstep(262.0, 312.0, doy + (pn - 0.5) * 20.0);
  float winter = smoothstep(318.0, 345.0, doy);
  float dry = clamp((1.0 - spring) * 0.9 + autumn * 0.75 + winter * 0.25, 0.0, 1.0);
  vec3 straw = mix(vec3(0.170, 0.125, 0.050), vec3(0.120, 0.095, 0.050), winter) * (0.7 + 0.5 * v_h);
  if (cls > 4.5 && cls < 5.5) {
    // grain fields ripen golden in summer
    float ripe = smoothstep(150.0, 200.0, doy) * (1.0 - smoothstep(235.0, 255.0, doy));
    col = mix(col, vec3(0.20, 0.15, 0.045), ripe * 0.8);
  }
  col = mix(col, straw, dry * (cls > 1.5 && cls < 3.5 ? 0.45 : 0.85));
  float ao = mix(0.55, 1.0, smoothstep(0.0, 0.8, v_h));
  if (v_col.a > 0.5 && (cls < 1.5 || cls > 3.5)) {
    // the blade grows out of the orthophoto: root a little darker, tip lighter and more saturated, small variation;
    // with distance the contrast fades out so the carpet melts into the photo instead of speckling it
    vec3 gnd = pow(v_col.rgb, vec3(2.2)) * (0.92 + 0.16 * rv);
    float lum = dot(gnd, vec3(0.299, 0.587, 0.114));
    vec3 root = gnd * 0.74;
    vec3 tip = (gnd + (gnd - vec3(lum)) * 0.3) * vec3(1.12, 1.14, 0.98);
    col = mix(root, tip, smoothstep(0.0, 1.0, v_h) * (0.8 + 0.4 * v_tint));
    col = mix(col, gnd, v_far);
    ao = mix(ao, 1.0, v_far);
  }
  // snow: grass disappears under a closed snow cover, is tinted at the patchy edge
  float sn = u_season.y * smoothstep(u_season.x - 250.0, u_season.x + 100.0, v_wy);
  if (dth < clamp((sn - 0.3) * 2.0, 0.0, 1.0)) discard;
  col = mix(col, vec3(0.70, 0.72, 0.76), clamp(sn * 0.7, 0.0, 0.8));
  vec3 N = normalize(v_nrm); // nearly the ground normal on both faces, so lamp cones light the blades like the soil
  writeGBuffer(col, N, 0.8, 0.0, ao, 0.0, MAT_FOLIAGE);
  gl_FragDepth = logDepth(v_logz);
}
`;
