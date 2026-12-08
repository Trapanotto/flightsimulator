// GLSL ES 3.00 sources for aircraft rendering. `Program` prepends #version + precision.
// Bones: per part an affine rel-space matrix (model rest pose -> camera-relative world) packed as
// 3 row vec4s (u_bones) + per part (fade, damage) packed two parts per vec4 (u_partFx).
import { MAX_DECALS, MAX_OCCLUDERS, MAX_PAINT, MAX_STAINS, PANEL_FADE, PANEL_MIN_CONTRAST, PANEL_MIN_PX } from '../lib/livery';
import { LIVERY_CARPET, LIVERY_FABRIC } from '../lib/meshBuilder';
import { MAX_BONES } from '../lib/model';
import { EMISSION_GLSL } from './emission';

export const DEFINES = { MAX_BONES, MAX_PAINT, MAX_DECALS, MAX_STAINS, MAX_OCCLUDERS };

const BONES = /* glsl */ `
uniform vec4 u_bones[MAX_BONES * 3];
uniform vec4 u_partFx[MAX_BONES / 2];
vec3 boneXf(int i, vec3 p) {
  vec4 p4 = vec4(p, 1.0);
  return vec3(dot(u_bones[i * 3], p4), dot(u_bones[i * 3 + 1], p4), dot(u_bones[i * 3 + 2], p4));
}
vec3 boneDir(int i, vec3 n) {
  return vec3(dot(u_bones[i * 3].xyz, n), dot(u_bones[i * 3 + 1].xyz, n), dot(u_bones[i * 3 + 2].xyz, n));
}
vec2 partFx(int i) {
  vec4 f = u_partFx[i / 2];
  return (i - (i / 2) * 2) == 0 ? f.xy : f.zw;
}
`;

const ATTRIBS = /* glsl */ `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec3 a_col;
layout(location = 4) in vec4 a_mat;
layout(location = 5) in float a_part;
`;

/** Main aircraft vertex shader (G-buffer, glass G-buffer and glass transparent). */
export const AIRCRAFT_VS = /* glsl */ `
#include <frame>
#include <noise>
${ATTRIBS}
${BONES}
out vec3 v_rel;
out vec3 v_nrm;
out vec3 v_objPos;
out vec3 v_objNrm;
out vec2 v_uv;
out vec3 v_col;
out vec4 v_mat;
out vec2 v_fx;
out float v_logz;
void main() {
  int bi = int(a_part + 0.5);
  vec2 fx = partFx(bi);
  vec3 p = a_pos;
  // damage: small dents/crumples along the normal (rest space, deterministic)
  if (fx.y > 0.0) {
    float dn = vnoise3(a_pos * 3.7) * 0.7 + vnoise3(a_pos * 11.0) * 0.3;
    p += a_nrm * (dn - 0.62) * 0.07 * fx.y;
  }
  vec3 rel = boneXf(bi, p);
  v_rel = rel;
  vec3 crel = applyCurvature(rel);
  gl_Position = u_viewProj * vec4(crel, 1.0);
  v_logz = logDepthVarying(gl_Position);
  v_nrm = boneDir(bi, a_nrm);
  v_objPos = a_pos;
  v_objNrm = a_nrm;
  v_uv = a_uv;
  v_col = a_col;
  v_mat = a_mat;
  v_fx = fx;
}`;

/** Opaque aircraft surfaces into the G-buffer, with procedural livery. */
export const AIRCRAFT_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_rel;
in vec3 v_nrm;
in vec3 v_objPos;
in vec3 v_objNrm;
in vec2 v_uv;
in vec3 v_col;
in vec4 v_mat;
in vec2 v_fx;
in float v_logz;
uniform sampler2D u_decalTex;
uniform vec4 u_paint[MAX_PAINT * 4];
uniform int u_paintCount;
uniform vec4 u_decal[MAX_DECALS * 4];
uniform int u_decalCount;
uniform vec4 u_stain[MAX_STAINS * 3];
uniform int u_stainCount;
uniform vec4 u_occ[MAX_OCCLUDERS * 2];
uniform int u_occCount;
uniform vec4 u_panel;   // spacing u, spacing v, line width (m), strength
uniform vec4 u_misc2;   // rivet spacing, weathering, emissive scale (lights on), clearcoat 0..1
uniform vec4 u_misc3;   // panel variation 0..1, wet waterline y (model), wetness 0..1, wet livery group
uniform vec4 u_cabin;   // passenger cabin volume: z min, z max, floor y, cabin lamp level (fittings, lit windows)
uniform vec4 u_cabin2;  // cabin centre y, inner (lining) radius (0 = no cabin), warm tint 0..1, general light (irradiance)
uniform vec4 u_cabWin;  // passenger windows: first z, pitch, count (0 = none), corner radius
uniform vec4 u_cabWin2; // half width, y0, y1, camera in the cabin (1 = cut the skin)
uniform vec4 u_cabWin3; // skipped stations (exits) z0, z1, skip radius, 0
${EMISSION_GLSL}

const float PANEL_MIN_PX = ${PANEL_MIN_PX.toFixed(3)};
const float PANEL_MIN_CONTRAST = ${PANEL_MIN_CONTRAST.toFixed(3)};
const float PANEL_FADE0 = ${PANEL_FADE[0].toFixed(3)};
const float PANEL_FADE1 = ${PANEL_FADE[1].toFixed(3)};
const float LIVERY_FABRIC_ID = ${LIVERY_FABRIC.toFixed(1)};
const float LIVERY_CARPET_ID = ${LIVERY_CARPET.toFixed(1)};

float aaMask(float f) { return clamp(f / max(fwidth(f), 1e-5) + 0.5, 0.0, 1.0); }

void main() {
  vec3 p = v_objPos;
  vec3 dpx = dFdx(p);
  vec3 dpy = dFdy(p);
  vec2 fwUv = fwidth(v_uv);
  float pixM = max(max(length(dpx), length(dpy)), 1e-6); // metres per pixel
  // dithered fade (propeller blades, LOD cross-fade)
  if (v_fx.x > 0.0 && hash12(gl_FragCoord.xy) < v_fx.x) discard;
  vec3 albedo = v_col;
  float rough = v_mat.x;
  float metal = v_mat.y;
  float group = v_mat.w;
  bool painted = group > 0.5;
  // passenger cabin interior (lining, furnishing, seats, carpet): own light, warm tint, analytic AO
  float inCabin = 0.0;
  if (u_cabin2.y > 0.0 && group < 0.5 && (group > -1.5 || group < -2.5)) {
    inCabin = step(u_cabin.x, p.z) * step(p.z, u_cabin.y) * step(u_cabin.z - 0.05, p.y) * step(length(vec2(p.x, p.y - u_cabin2.x)), u_cabin2.y);
  }
  // passenger windows seen from the cabin: cut the outer skin and the exterior pane inside the window outline
  if (u_cabWin2.w > 0.5 && u_cabWin.z > 0.5 && abs(p.x) > 1.2 && (painted || (v_mat.z < 0.0 && inCabin < 0.5))) {
    float k = floor((p.z - u_cabWin.x) / u_cabWin.y + 0.5);
    float zc = u_cabWin.x + k * u_cabWin.y;
    bool skip = k < 0.0 || k > u_cabWin.z - 0.5 || abs(zc - u_cabWin3.x) < u_cabWin3.z || abs(zc - u_cabWin3.y) < u_cabWin3.z;
    vec2 hs = vec2(u_cabWin2.x, 0.5 * (u_cabWin2.z - u_cabWin2.y)) - 0.002;
    vec2 d = abs(vec2(p.z - zc, p.y - 0.5 * (u_cabWin2.y + u_cabWin2.z))) - (hs - u_cabWin.w);
    float sd = length(max(d, vec2(0.0))) + min(max(d.x, d.y), 0.0) - u_cabWin.w;
    if (!skip && sd < 0.0) discard;
  }
  // lamp emission classes (see emission.ts): 0 < e <= 1 exterior lamps (nav switch), e < 0 cabin fittings / lit
  // windows (cabin lamp level), e >= 2 always-on signs
  float eRaw = v_mat.z;
  float lampK = eRaw >= 1.5 ? eRaw - 2.0 : (eRaw < 0.0 ? -eRaw * u_cabin.w : eRaw * u_misc2.z);
  float emberK = 0.0;

  // ---- paint regions (control flow depends on uniforms only; group match is a select)
  for (int i = 0; i < MAX_PAINT; i++) {
    if (i >= u_paintCount) break;
    vec4 c0 = u_paint[i * 4];
    vec4 a = u_paint[i * 4 + 1];
    vec4 b = u_paint[i * 4 + 2];
    vec4 m = u_paint[i * 4 + 3];
    vec3 q = p;
    if (m.w > 0.5) q.x = abs(q.x);
    int ty = int(c0.w + 0.5);
    float f;
    if (ty == 1 || ty == 2) {
      float yc = a.x + a.y * q.z + a.z * q.z * q.z + a.w * q.z * q.z * q.z;
      f = ty == 1 ? q.y - yc : yc - q.y;
      f = min(f, min(q.z - b.x, b.y - q.z));
      if (b.z > 0.0) f = min(f, b.z - abs(p.x));
    } else if (ty == 3) {
      vec3 d = min(q - a.xyz, b.xyz - q);
      f = min(d.x, min(d.y, d.z));
    } else if (ty == 4) {
      float s = dot(q, a.xyz);
      f = min(s - a.w, b.x - s);
    } else {
      vec3 e = (q - a.xyz) / b.xyz;
      f = (1.0 - length(e)) * min(b.x, min(b.y, b.z));
    }
    float w = m.y > 0.0 ? smoothstep(-m.y, m.y, f) : aaMask(f);
    float gm = (painted && (m.x < 0.5 || abs(m.x - group) < 0.5)) ? 1.0 : 0.0;
    w *= gm;
    albedo = mix(albedo, c0.rgb, w);
    if (m.z >= 0.0) rough = mix(rough, m.z, w);
  }

  // ---- panel lines + rivets (UV in metres). A line is never drawn thinner than ~1 px: below that its apparent
  // width is clamped and its contrast follows the physical coverage, floored (PANEL_MIN_CONTRAST) so the panel
  // pattern stays subtly readable from a chase distance; the smooth 1 px edge keeps it from crawling. Lines fade
  // only once the panel spacing itself shrinks to a few pixels (moire). CPU mirror: panelLineDarkening() in livery.ts.
  float panelVar = 0.0;
  if (painted && u_panel.w > 0.0) {
    vec2 sp = max(u_panel.xy, vec2(1e-3));
    vec2 cell = v_uv / sp;
    cell.x += hash11(floor(cell.y) + 7.0) * 0.5;
    vec2 dl = (0.5 - abs(fract(cell) - 0.5)) * sp;
    vec2 fw = max(fwUv, vec2(1e-5));
    float lw = max(u_panel.z, 1e-5);
    vec2 wEff = max(vec2(lw), fw * PANEL_MIN_PX);
    vec2 contrast = clamp(vec2(lw) / wEff, vec2(PANEL_MIN_CONTRAST), vec2(1.0));
    vec2 lmask = (1.0 - smoothstep(wEff * 0.5 - fw * 0.5, wEff * 0.5 + fw * 0.5, dl)) * contrast;
    vec2 fadeL = 1.0 - smoothstep(sp * PANEL_FADE0, sp * PANEL_FADE1, fw);
    float line = max(lmask.x * step(0.01, u_panel.x) * fadeL.x, lmask.y * step(0.01, u_panel.y) * fadeL.y);
    // rivets: a row 12 mm beside each line (only resolved close up)
    float fadeR = 1.0 - smoothstep(0.003, 0.012, max(fw.x, fw.y));
    float rs = max(u_misc2.x, 1e-3);
    vec2 rc = vec2(dl.x - 0.012, (fract(v_uv.y / rs) - 0.5) * rs);
    vec2 rc2 = vec2(dl.y - 0.012, (fract(v_uv.x / rs) - 0.5) * rs);
    float rr = 0.0016;
    float rivet = (1.0 - smoothstep(rr, rr + max(fw.x, fw.y), min(length(rc), length(rc2)))) * fadeR * step(0.0001, u_misc2.x);
    // far field: rivet rows read as a faint tint along the lines
    float rowTint = (1.0 - smoothstep(0.0, 0.018 + max(fw.x, fw.y), min(abs(dl.x - 0.012), abs(dl.y - 0.012)))) * (1.0 - fadeR) * step(0.0001, u_misc2.x) * 0.25;
    panelVar = hash12(floor(cell) + 3.0) - 0.5;
    // maintenance / access hatches: about one panel in five carries an inset rounded-rect hatch (seam + a ring of
    // quick-release fasteners 15 mm inside it, 6 cm pitch); its paint is a touch off the surrounding panel
    float hatch = 0.0, fast = 0.0, hIn = 0.0;
    vec2 hc = floor(cell);
    if (hash12(hc + 11.0) < 0.2) {
      vec2 hs = clamp(sp * mix(vec2(0.14), vec2(0.3), vec2(hash12(hc + 13.0), hash12(hc + 17.0))), vec2(0.07), vec2(0.32));
      vec2 co = (vec2(hash12(hc + 19.0), hash12(hc + 23.0)) - 0.5) * max(sp * 0.5 - hs - 0.03, vec2(0.0)) * 2.0;
      vec2 lc = (fract(cell) - 0.5) * sp - co;
      vec2 q = abs(lc) - hs + 0.025;
      float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.025;
      float fwm = max(fw.x, fw.y);
      float wH = max(lw * 1.4, fwm * PANEL_MIN_PX);
      float fadeH = 1.0 - smoothstep(min(hs.x, hs.y) * 0.25, min(hs.x, hs.y) * 0.6, fwm);
      hatch = (1.0 - smoothstep(wH * 0.5 - fwm * 0.5, wH * 0.5 + fwm * 0.5, abs(d))) * clamp(lw * 1.4 / wH, PANEL_MIN_CONTRAST, 1.0) * fadeH;
      float along = q.x > q.y ? lc.y : lc.x;
      vec2 fc = vec2(d + 0.015, (fract(along / 0.06) - 0.5) * 0.06);
      fast = (1.0 - smoothstep(0.0024, 0.0024 + fwm, length(fc))) * fadeR;
      hIn = (1.0 - smoothstep(-fwm, fwm, d)) * fadeH;
    }
    float tint = panelVar * 0.1 * u_misc3.x + hIn * 0.06 * (hash12(hc + 29.0) - 0.4);
    albedo *= (1.0 + tint) * (1.0 - u_panel.w * max(line, hatch)) * (1.0 - 0.12 * max(rivet, fast) - 0.04 * rowTint);
    rough = clamp(rough + 0.18 * max(line, hatch) + 0.1 * max(rivet, fast) + panelVar * 0.14 * u_misc3.x + hIn * 0.05, 0.0, 1.0);
  }

  // ---- decals (projected, atlas sampled with analytic gradients)
  for (int i = 0; i < MAX_DECALS; i++) {
    if (i >= u_decalCount) break;
    vec4 d0 = u_decal[i * 4];
    vec4 d1 = u_decal[i * 4 + 1];
    vec4 d2 = u_decal[i * 4 + 2];
    vec4 d3 = u_decal[i * 4 + 3];
    vec3 lp = p - d0.xyz;
    float da = dot(lp, d1.xyz);
    float db = dot(lp, d2.xyz);
    vec3 dn = normalize(cross(d1.xyz, d2.xyz));
    float dist = dot(lp, dn);
    vec2 span = d3.zw - d3.xy;
    vec2 uv = vec2(d3.x + (da * 0.5 + 0.5) * span.x, d3.y + (0.5 - db * 0.5) * span.y);
    vec2 gx = vec2(dot(dpx, d1.xyz), -dot(dpx, d2.xyz)) * 0.5 * span;
    vec2 gy = vec2(dot(dpy, d1.xyz), -dot(dpy, d2.xyz)) * 0.5 * span;
    float inside = step(abs(da), 1.0) * step(abs(db), 1.0) * step(abs(dist), d0.w) * step(0.25, dot(v_objNrm, dn));
    float gm = (painted && (d1.w < 0.5 || abs(d1.w - group) < 0.5)) ? 1.0 : 0.0;
    if (inside * gm < 0.5) continue; // explicit gradients: the fetch may sit in non-uniform control flow
    vec4 t = textureGrad(u_decalTex, clamp(uv, d3.xy, d3.zw), gx, gy);
    float k = t.a;
    albedo = mix(albedo, t.rgb, k);
    rough = mix(rough, 0.28, k * 0.6);
  }

  // ---- cabin textiles: seat moquette (small woven diamond motif + mottling) and carpet (fibre noise + pattern);
  // patterns are band-limited by the pixel footprint (pixM, computed in uniform control flow above)
  if (abs(group - LIVERY_FABRIC_ID) < 0.5 || abs(group - LIVERY_CARPET_ID) < 0.5) {
    bool carpet = abs(group - LIVERY_CARPET_ID) < 0.5;
    vec3 an = abs(v_objNrm);
    vec2 q = an.x > max(an.y, an.z) ? p.zy : (an.y > an.z ? p.xz : p.xy);
    float period = carpet ? 0.11 : 0.032;
    vec2 g = q / period;
    float dd = abs(fract(g.x + g.y) - 0.5) + abs(fract(g.x - g.y) - 0.5);   // diamond lattice 0..1
    float aa = pixM / period;
    float motif = smoothstep(0.42 - aa, 0.42 + aa, dd);
    float vis = 1.0 - smoothstep(0.15, 0.45, aa);
    float fibre = vnoise3(p * (carpet ? 140.0 : 260.0)) * (1.0 - smoothstep(0.003, 0.009, pixM));
    float mottle = vnoise3(p * 9.0) * 0.6 + vnoise3(p * 31.0) * 0.4;
    albedo *= (1.0 + (motif - 0.5) * (carpet ? 0.22 : 0.3) * vis) * (0.92 + 0.16 * mottle) * (0.94 + 0.12 * fibre);
    rough = carpet ? 0.96 : 0.9;
    metal = 0.0;
  }

  // ---- paint finish: clearcoat gloss, orange-peel / polish streaks along the airflow
  if (painted) {
    float streak = vnoise3(p * vec3(0.9, 0.9, 0.22)) - 0.5;
    float micro = vnoise3(p * 7.0) - 0.5;
    rough = clamp(rough * (1.0 - 0.45 * u_misc2.w) + (streak * 0.12 + micro * 0.05) * (0.4 + u_misc3.x), 0.03, 1.0);
  } else {
    // bare metal / rubber / plastic parts: gentle variation so nothing looks plastic-smooth
    rough = clamp(rough + (vnoise3(p * 4.0) - 0.5) * 0.1, 0.03, 1.0);
  }

  // ---- weathering: grime on lower surfaces (streaked aft by the airflow)
  float n1 = fbm3(p * 2.3);
  if (painted) {
    float nStreak = fbm3(p * vec3(2.6, 2.6, 0.45));
    float g = u_misc2.y * (1.0 - smoothstep(-0.7, 0.25, v_objNrm.y)) * smoothstep(0.35, 0.75, nStreak);
    // faint rain/dirt streaks on the sides as well
    g += u_misc2.y * 0.35 * (1.0 - abs(v_objNrm.y)) * smoothstep(0.62, 0.85, fbm3(p * vec3(4.0, 0.7, 0.35) + 5.0));
    albedo *= 1.0 - 0.3 * clamp(g, 0.0, 1.0);
    rough = clamp(rough + 0.12 * g, 0.0, 1.0);
  }
  for (int i = 0; i < MAX_STAINS; i++) {
    if (i >= u_stainCount) break;
    vec4 s0 = u_stain[i * 3];
    vec4 s1 = u_stain[i * 3 + 1];
    vec4 s2 = u_stain[i * 3 + 2];
    vec3 q = p;
    if (s0.w < 0.0) q.x = abs(q.x);
    float L2 = max(dot(s1.xyz, s1.xyz), 1e-6);
    float t = clamp(dot(q - s0.xyz, s1.xyz) / L2, 0.0, 1.0);
    float d = length(q - s0.xyz - s1.xyz * t);
    float r = abs(s0.w) * (0.6 + 1.6 * t);
    float amt = s1.w * (1.0 - smoothstep(0.0, r, d)) * (1.0 - 0.75 * t) * (0.55 + 0.45 * vnoise(vec2(t * 14.0, d * 30.0)));
    amt = clamp(amt, 0.0, 1.0);
    albedo = mix(albedo, s2.rgb, amt);
    rough = mix(rough, s2.w, amt);
  }

  // ---- seaplane floats: wet below the waterline (darker, glossy), slightly ragged line
  if (u_misc3.z > 0.0 && painted && abs(group - u_misc3.w) < 0.5) {
    float wl = u_misc3.y + (vnoise(p.zx * vec2(3.0, 11.0)) - 0.5) * 0.035;
    float wet = u_misc3.z * (1.0 - smoothstep(wl - 0.01, wl + 0.03, p.y));
    albedo *= 1.0 - 0.38 * wet;
    rough = mix(rough, 0.07, wet);
  }

  // ---- analytic ambient occlusion volumes (wing roots, gear bays, intakes)
  float ao = 1.0;
  for (int i = 0; i < MAX_OCCLUDERS; i++) {
    if (i >= u_occCount) break;
    vec4 o0 = u_occ[i * 2];
    vec4 o1 = u_occ[i * 2 + 1];
    vec3 q = p;
    if (o0.w < 0.0) q.x = abs(q.x);
    float t = clamp(length((q - o0.xyz) * o1.xyz), 0.0, 1.0);
    ao *= 1.0 - abs(o0.w) * (1.0 - t * t * (3.0 - 2.0 * t));
  }

  // ---- passenger cabin light. The lighting pass only knows the sky: inside the closed tube that would be flat grey
  // daylight through the hull. Sky ambient is cut to what comes in through the windows, the cabin lighting itself
  // (indirect cove light washing the ceiling, bins and upper walls; dimmer and warmer at night) is added as emission
  // with analytic AO in the corners, under the bins / seats and towards the floor.
  vec3 cabinLe = vec3(0.0);
  if (inCabin > 0.0) {
    float hy = p.y - u_cabin.z;
    float r = length(vec2(p.x, p.y - u_cabin2.x));
    float ax = abs(p.x);
    float cAo = mix(0.42, 1.0, smoothstep(0.0, 1.2, hy));                                     // towards the floor
    cAo *= mix(1.0, 0.7, smoothstep(0.3, 0.8, -v_objNrm.y) * smoothstep(1.9, 1.5, hy));      // undersides (bins excepted)
    cAo *= mix(1.0, 0.72, smoothstep(u_cabin2.y - 0.25, u_cabin2.y - 0.02, r) * smoothstep(1.85, 1.45, hy)); // wall below the bins
    cAo *= mix(1.0, 0.6, smoothstep(0.12, 0.0, hy) * smoothstep(u_cabin2.y - 0.5, u_cabin2.y - 0.15, r));      // floor / sidewall corner
    cAo *= mix(1.0, 0.75, smoothstep(0.08, 0.0, abs(hy - 1.98)) * smoothstep(0.85, 0.97, ax));                // bin / ceiling joint
    // cove wash: soft bands along the ceiling either side, bright on the ceiling, a glow on the bin tops
    float ceilK = smoothstep(1.95, 2.08, hy) * smoothstep(0.2, 0.7, -v_objNrm.y);
    float band = exp(-pow((ax - 0.82) / 0.24, 2.0));
    float wash = 0.75 + 0.25 * clamp(v_objNrm.y, 0.0, 1.0) + ceilK * (0.35 + 0.9 * band);
    vec3 warm = mix(vec3(1.0), vec3(1.0, 0.86, 0.68), u_cabin2.z);
    cabinLe = albedo * warm * (u_cabin2.w * cAo * wash / PI) * (1.0 - 0.5 * metal);
    // daylight only through the windows (upper sidewall band), otherwise the hull shades the interior
    float win = smoothstep(u_cabin2.y - 0.7, u_cabin2.y - 0.05, r) * smoothstep(0.55, 0.85, hy) * smoothstep(1.45, 1.15, hy);
    ao *= (0.14 + 0.3 * win) * mix(0.7, 1.0, cAo);
  }

  // ---- torn structure at break cuts: ribs, stringers, soot
  if (group < -1.5 && group > -2.5) {
    vec3 ap = abs(p);
    float ribs = smoothstep(0.82, 0.9, fract(p.z * 3.0)) + smoothstep(0.85, 0.93, fract((ap.x + ap.y) * 5.0));
    albedo = mix(vec3(0.16, 0.155, 0.15), vec3(0.04, 0.038, 0.035), clamp(ribs, 0.0, 1.0));
    albedo *= 0.55 + 0.45 * n1;
    metal = 0.6;
    rough = 0.55 + 0.3 * n1;
  }

  // ---- damage: scorching / soot + glowing embers on heavy damage
  float dmg = v_fx.y;
  if (dmg > 0.0) {
    float sn = fbm3(p * 3.1 + 11.0);
    float soot = dmg * (1.0 - smoothstep(0.35, 0.62, sn - dmg * 0.35));
    albedo = mix(albedo, vec3(0.02, 0.018, 0.016), clamp(soot, 0.0, 1.0) * 0.95);
    rough = mix(rough, 0.9, clamp(soot, 0.0, 1.0));
    metal *= 1.0 - soot;
    float ember = smoothstep(0.8, 0.95, fbm3(p * 9.0 + u_time.x * 0.15)) * smoothstep(0.45, 0.9, dmg);
    if (ember > 0.0) { albedo = mix(albedo, vec3(1.0, 0.32, 0.05), ember); emberK = ember * 0.12; }
  }

  vec3 n = normalize(v_nrm);
  if (!gl_FrontFacing) n = -n;
  float matId = (painted || (group < -0.5 && group > -1.5)) ? MAT_AIRCRAFT : MAT_DEFAULT;
  // emitted radiance: lamps (albedo · k · 64), embers, cabin light; encoded with sub-step precision
  vec3 Le = albedo * (max(lampK, emberK) * 64.0) + cabinLe;
  vec3 ambR = u_ambientSky.rgb / PI * ao * (1.0 - metal);
  float emis = encodeEmission(albedo, Le, ambR);
  writeGBuffer(albedo, n, rough, metal, ao, emis, matId);
  gl_FragDepth = logDepth(v_logz);
}`;

/** Canopy glass seen from outside: opaque-ish MAT_GLASS in the G-buffer. */
export const GLASS_GBUFFER_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_rel;
in vec3 v_nrm;
in vec3 v_objPos;
in vec3 v_objNrm;
in vec2 v_uv;
in vec3 v_col;
in vec4 v_mat;
in vec2 v_fx;
in float v_logz;
void main() {
  if (v_fx.x > 0.0 && hash12(gl_FragCoord.xy) < v_fx.x) discard;
  vec3 n = normalize(v_nrm);
  if (!gl_FrontFacing) n = -n;
  float smudge = smoothstep(0.55, 0.8, fbm3(v_objPos * 9.0)) * 0.08 + v_fx.y * 0.5;
  writeGBuffer(v_col, n, clamp(v_mat.x + smudge, 0.0, 1.0), 0.0, 1.0, 0.0, MAT_GLASS);
  gl_FragDepth = logDepth(v_logz);
}`;

/** Canopy glass from inside the cockpit: thin fresnel layer in the transparent pass (premultiplied). */
export const GLASS_TRANSPARENT_FS = /* glsl */ `
#include <frame>
#include <noise>
in vec3 v_rel;
in vec3 v_nrm;
in vec3 v_objPos;
in vec3 v_objNrm;
in vec2 v_uv;
in vec3 v_col;
in vec4 v_mat;
in vec2 v_fx;
in float v_logz;
out vec4 o_color;
void main() {
  if (v_fx.x > 0.0 && hash12(gl_FragCoord.xy) < v_fx.x) discard;
  vec3 V = normalize(-v_rel);
  vec3 N = normalize(v_nrm);
  if (dot(N, V) < 0.0) N = -N;
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float F = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  vec3 R = reflect(-V, N);
  vec3 sky = u_ambientSky.rgb / PI * (0.55 + 0.45 * clamp(R.y, 0.0, 1.0));
  float spec = pow(max(dot(R, u_sunDir.xyz), 0.0), 900.0) * 60.0;
  // dust / micro scratches light up when looking towards the sun
  float dust = smoothstep(0.6, 0.85, fbm3(v_objPos * 23.0)) * 0.02 + 0.004;
  float fwd = pow(max(dot(-V, u_sunDir.xyz), 0.0), 6.0);
  vec3 col = sky * F + u_sunColor.rgb * (spec * F + dust * fwd * 0.5);
  float alpha = clamp(0.035 + F * 0.85 + v_fx.y * 0.4, 0.0, 1.0);
  col += v_col * u_ambientSky.rgb * 0.02;
  o_color = vec4(col, alpha);
  gl_FragDepth = logDepth(v_logz);
}`;

/** Shadow caster (depth only). */
export const SHADOW_VS = /* glsl */ `
${ATTRIBS}
${BONES}
uniform mat4 u_shadowViewProj;
out float v_fade;
void main() {
  int bi = int(a_part + 0.5);
  v_fade = partFx(bi).x;
  gl_Position = u_shadowViewProj * vec4(boneXf(bi, a_pos), 1.0);
}`;
export const SHADOW_FS = /* glsl */ `
in float v_fade;
float h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  if (v_fade > 0.0 && h12(gl_FragCoord.xy) < v_fade) discard;
}`;

// ---------------------------------------------------------------- effects
/**
 * Camera-facing lamp sprites (instanced quads), photometric: each lamp delivers the illuminance E = I / d² (cd →
 * engine units, fogged) at the eye, spread over a small energy-conserving profile – a core the size of the lamp
 * (≥ ~1 px) plus a short glare halo whose width grows with the EXPOSED brightness (u_misc.x = exposure). By day a
 * lamp is a small dot; at night a strobe or landing light glares, a nav light stays a small coloured point.
 */
export const SPRITE_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec2 a_corner;
layout(location = 4) in vec4 a_i0; // rel position xyz, physical lamp radius (m)
layout(location = 5) in vec4 a_i1; // rgb luminous intensity (engine units · m², CANDELA_TO_INTENSITY), halo gain
out vec2 v_c;
out vec3 v_col;   // E / pixel solid angle (radiance a 1 px² source would need)
out vec4 v_prof;  // quad radius (px), core sigma (px), halo scale (px), halo fraction
out float v_logz;
void main() {
  vec3 rel = a_i0.xyz;
  float dist = max(length(rel), 0.05);
  // pulled only a few cm towards the eye (clears the lens geometry): a lamp hidden behind its own wing / cowling stays
  // hidden by the depth test instead of popping out in front of the skin
  vec3 relP = rel - rel / dist * min(0.05, dist * 0.4);
  vec3 crel = applyCurvature(relP);
  vec4 clip = u_viewProj * vec4(crel, 1.0);
  float w = max(clip.w, 1e-3);
  float pxPerM = u_viewport.y / (2.0 * u_projParams.y * w);
  float pxRad = 2.0 * u_projParams.y / u_viewport.y;          // radians per pixel
  float fog = exp(-dist * 3.0 / max(u_weather.y, 1.0));
  vec3 E = a_i1.rgb / (dist * dist) * fog;                     // illuminance at the eye
  vec3 L = E / (pxRad * pxRad);                                // per pixel² of profile
  float sigma = max(0.6, a_i0.w * pxPerM * 0.5);
  // exposed peak of the core decides the glare width (logarithmic, like veiling glare in the eye / lens)
  float peak = max(L.r, max(L.g, L.b)) / (6.2832 * sigma * sigma) * u_misc.x;
  float g = log2(max(peak, 1.0));
  // glare: a small soft skirt (a few px) that widens slowly with the exposed brightness – a beacon at 10 m is a
  // small red flash, only a landing light looked straight into gets a wide veil
  float h = clamp(0.6 + 0.5 * g * a_i1.w, 0.6, 14.0);
  float f = 0.035 * smoothstep(3.0, 12.0, g) * min(a_i1.w, 1.5);
  float px = min(max(3.0 * sigma, f > 0.0 ? 4.5 * h : 0.0) + 1.0, 96.0);
  clip.xy += a_corner * px * 2.0 * u_viewport.zw * clip.w;
  gl_Position = clip;
  v_logz = logDepthVarying(clip);
  v_col = L;
  v_prof = vec4(px, sigma, h, f);
  v_c = a_corner;
}`;
export const SPRITE_FS = /* glsl */ `
#include <frame>
in vec2 v_c;
in vec3 v_col;
in vec4 v_prof;
in float v_logz;
out vec4 o_color;
void main() {
  float r2 = dot(v_c, v_c);
  if (r2 > 1.0) discard;
  float r = sqrt(r2) * v_prof.x;
  float s2 = v_prof.y * v_prof.y;
  float core = exp(-r * r / (2.0 * s2)) / (6.2832 * s2);
  float halo = exp(-r / v_prof.z) / (6.2832 * v_prof.z * v_prof.z);
  float edge = 1.0 - smoothstep(0.8, 1.0, sqrt(r2));
  vec3 c = v_col * ((1.0 - v_prof.w) * core + v_prof.w * halo * edge);
  // hue preservation: the tone mapper desaturates channels far above white after exposure, so a red nav light
  // (with a tiny green leak) would turn white at its core. Cap the exposed peak of saturated lights.
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float sat = mx > 1e-12 ? 1.0 - mn / mx : 0.0;
  float capExp = mix(1.0e6, 5.0, smoothstep(0.3, 0.8, sat)) / max(u_misc.x, 1e-6);
  c *= min(1.0, capExp / max(mx, 1e-12));
  o_color = vec4(min(c, vec3(30000.0)), 0.0);
  gl_FragDepth = logDepth(v_logz);
}`;

/** Generic effect-geometry VS: a_pos in a unit local frame, u_model = local -> rel. */
export const EFFECT_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 a_pos;
uniform mat4 u_model;
out vec3 v_local;
out vec3 v_rel;
out vec3 v_nrmW;
out float v_logz;
void main() {
  vec3 rel = (u_model * vec4(a_pos, 1.0)).xyz;
  v_rel = rel;
  v_local = a_pos;
  v_nrmW = normalize(mat3(u_model) * vec3(0.0, 0.0, 1.0));
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

/** Propeller blur disc (unit disc in local XY). */
export const PROP_FS = /* glsl */ `
#include <frame>
in vec3 v_local;
in vec3 v_rel;
in vec3 v_nrmW;
in float v_logz;
out vec4 o_color;
uniform vec4 u_prop;      // blades, pattern angle (rad), blur 0..1, chord / radius
uniform vec4 u_prop2;     // hub fraction, motion-blur smear (fraction of the blade period), rotation sign, 0
uniform vec3 u_bladeColor;
uniform vec3 u_tipColor;
void main() {
  float r = length(v_local.xy);
  if (r > 1.0 || r < u_prop2.x) discard;
  float n = u_prop.x;
  float th = atan(v_local.y, v_local.x) * u_prop2.z - u_prop.y;
  float ph = fract(th * n / (2.0 * PI));
  float d = min(ph, 1.0 - ph);
  float cov = clamp(u_prop.w * n / (2.0 * PI * max(r, 0.05)), 0.02, 1.0);
  // motion blur: the blade (angular width cov) swept by the smear during the exposure → trapezoid of width
  // cov + smear with plateau cov / max(cov, smear); its period average stays cov. Fully smeared (fast) = even disc.
  float sm = u_prop2.y;
  float hw = 0.5 * (cov + sm), pw = 0.5 * abs(cov - sm);
  float aa = max(fwidth(ph), 1e-4);
  float sweep = min(1.0, cov / max(max(cov, sm), 1e-4)) * (1.0 - smoothstep(pw - aa, hw + aa, d));
  float density = hw >= 0.5 ? cov : sweep;
  float tip = smoothstep(0.9, 0.925, r);
  vec3 col = mix(u_bladeColor, u_tipColor, tip);
  float edge = 1.0 - smoothstep(0.975, 1.0, r);
  // perceived disc: the eye integrates the swept blades into a faint grey disc (≈ 10–20 %) and the painted tips into
  // a clear ring – a little denser than the pure time average, so the running prop reads as a disc, not as nothing
  float alpha = clamp(density * u_prop.z * edge * (1.6 + tip * 3.2), 0.0, 0.9);
  vec3 V = normalize(-v_rel);
  vec3 N = v_nrmW;
  if (dot(N, V) < 0.0) N = -N;
  vec3 L = u_sunDir.xyz;
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 40.0) * 0.4;
  vec3 lit = col * (u_sunColor.rgb * (max(dot(N, L), 0.0) * 0.7 + 0.15) + u_ambientSky.rgb) / PI + u_sunColor.rgb * spec * 0.05;
  float dist = length(v_rel);
  float fog = exp(-dist * 3.0 / max(u_weather.y, 1.0));
  lit = mix(u_ambientSky.rgb / PI, lit, fog);
  o_color = vec4(lit * alpha, alpha);
  gl_FragDepth = logDepth(v_logz);
}`;

/**
 * Landing / taxi light airlight (unit cone shell: apex at origin, base radius 1 at z = 1). Additive, physical:
 * single scattering of the lamp's intensity I by the haze along the view ray through the beam,
 * L ≈ σs · p_HG(θ) · I / z² · (path length through the cone), with σs from the visibility (and precipitation) and a
 * forward-peaked phase function – a faint, soft shaft in clear air that only becomes prominent in haze / fog or
 * when looking into the beam. Never opaque; the lit patch on the ground comes from the local spot light.
 */
export const BEAM_FS = /* glsl */ `
#include <frame>
in vec3 v_local;
in vec3 v_rel;
in vec3 v_nrmW;
in float v_logz;
out vec4 o_color;
uniform vec3 u_beamColor;   // rgb luminous intensity (engine units · m²)
uniform vec4 u_beam2;       // tan(cone half angle), length (m), HG g, 0
uniform vec3 u_beamDir;     // beam axis (world, unit)
void main() {
  float t = clamp(v_local.z, 0.0, 1.0);
  float zm = t * u_beam2.y;
  // finite lamp aperture (reflector radius ≈ 12 cm): near the lamp the flux is spread over the reflector, not over a
  // point – no 1/z blow-up (a glowing ball at the lamp) and the beam starts as wide as the lamp
  float rad = 0.12 + zm * u_beam2.x;
  // shell mesh: view-path thickness through the cone from the view angle (soft towards the silhouette)
  vec3 N = normalize(cross(dFdx(v_rel), dFdy(v_rel)));
  vec3 V = normalize(v_rel);
  float ndv = abs(dot(N, V));
  float path = 2.0 * rad * pow(ndv, 1.5);
  float E = u_beam2.x * u_beam2.x / (rad * rad);   // irradiance per unit intensity (I·tan²/r²; = 1/z² far away)
  // Koschmieder extinction from the visibility + a light near-ground aerosol / humidity floor, rain and snow
  float sigma = 3.0 / max(u_weather.y, 50.0) + 0.0015 + 0.004 * u_weather.z;
  float g = u_beam2.z;
  float c = dot(u_beamDir, -V);
  float hg = (1.0 - g * g) / (12.566 * pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5));
  float fade = pow(1.0 - t, 1.5) * smoothstep(0.0, 0.05, t);
  // half the shell is the back face: each face carries half the column
  vec3 L = u_beamColor * (sigma * hg * path * 0.5 * E) * fade;
  o_color = vec4(min(L, vec3(1000.0)), 0.0);
  gl_FragDepth = logDepth(v_logz);
}`;

/** Jet exhaust flame (unit shell: z 0..1 aft, radius 1 at z = 0 tapering). Additive layered shells. */
export const FLAME_FS = /* glsl */ `
#include <frame>
#include <noise>
in vec3 v_local;
in vec3 v_rel;
in vec3 v_nrmW;
in float v_logz;
out vec4 o_color;
uniform vec4 u_flame;  // afterburner 0..1, dry throttle 0..1, shell layer 0..1 (0 outer), time
void main() {
  float t = clamp(v_local.z, 0.0, 1.0);
  // shell mesh: effective radius from the view angle (centre of the silhouette = core)
  vec3 N = normalize(cross(dFdx(v_rel), dFdy(v_rel)));
  float ndv = abs(dot(N, normalize(-v_rel)));
  float r = clamp(1.0 - ndv, 0.0, 1.0);
  float ab = u_flame.x;
  float layer = u_flame.z;
  float core = exp(-r * r * (2.0 + layer * 4.0)) * pow(1.0 - t, 1.3);
  float diamonds = pow(0.5 + 0.5 * cos(t * 7.0 * 2.0 * PI), 6.0) * exp(-r * r * 9.0) * (1.0 - t) * smoothstep(0.0, 0.1, t);
  float flick = 0.8 + 0.4 * vnoise(vec2(t * 9.0 - u_flame.w * 30.0, r * 3.0 + u_flame.w * 7.0));
  vec3 hot = vec3(1.0, 0.85, 0.7);
  vec3 blue = vec3(0.35, 0.5, 1.0);
  vec3 orange = vec3(1.0, 0.42, 0.12);
  vec3 col = mix(orange, hot, layer) * core * flick + mix(blue, hot, 0.5) * diamonds * (1.0 + layer);
  float k = ab * 140.0 + u_flame.y * u_flame.y * 4.0;
  float view = 0.35 + 0.65 * abs(dot(v_nrmW, normalize(-v_rel)));
  o_color = vec4(col * k * view * (0.35 + 0.3 * layer) * smoothstep(0.0, 0.3, ndv), 0.0);
  gl_FragDepth = logDepth(v_logz);
}`;

// ---------------------------------------------------------------- particles / ribbons
/** Billboard particles: per-instance rel position/size, colour (rgb, alpha), params, velocity. */
export const PARTICLE_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec2 a_corner;
layout(location = 4) in vec4 a_p0; // rel pos xyz (no wind), size (m, radius)
layout(location = 5) in vec4 a_p1; // rgb, alpha
layout(location = 6) in vec4 a_p2; // age (s), wind factor, rotation, additive 0..1
layout(location = 7) in vec4 a_p3; // rel velocity xyz (m/s), emissive
layout(location = 8) in vec4 a_p4; // velocity stretch (s), 0, 0, 0
out vec2 v_c;
out vec4 v_col;
out vec2 v_seed;
out float v_add;
out float v_emis;
out vec3 v_rel;
out float v_logz;
void main() {
  vec3 rel = a_p0.xyz + u_wind.xyz * a_p2.x * a_p2.y;
  vec3 crel = applyCurvature(rel);
  // camera-facing basis from the view matrix
  vec3 right = vec3(u_view[0][0], u_view[1][0], u_view[2][0]);
  vec3 up = vec3(u_view[0][1], u_view[1][1], u_view[2][1]);
  float c = cos(a_p2.z), s = sin(a_p2.z);
  vec2 k = vec2(c * a_corner.x - s * a_corner.y, s * a_corner.x + c * a_corner.y);
  vec3 off = (right * k.x + up * k.y) * a_p0.w;
  // velocity stretch (sparks): elongate along the screen-projected velocity
  float sp = length(a_p3.xyz);
  if (a_p4.x > 0.0 && sp > 0.1) {
    vec3 vdir = a_p3.xyz / sp;
    vec3 side = normalize(cross(vdir, normalize(-rel)) + vec3(1e-5));
    off = side * a_corner.x * a_p0.w + vdir * a_corner.y * (a_p0.w + sp * a_p4.x);
  }
  vec3 p = crel + off;
  gl_Position = u_viewProj * vec4(p, 1.0);
  v_logz = logDepthVarying(gl_Position);
  v_c = a_corner;
  v_col = a_p1;
  v_seed = vec2(float(gl_InstanceID) * 0.37, a_p2.z);
  v_add = a_p2.w;
  v_emis = a_p3.w;
  v_rel = rel;
}`;
export const PARTICLE_FS = /* glsl */ `
#include <frame>
#include <noise>
in vec2 v_c;
in vec4 v_col;
in vec2 v_seed;
in float v_add;
in float v_emis;
in vec3 v_rel;
in float v_logz;
out vec4 o_color;
void main() {
  float r = length(v_c);
  if (r > 1.0) discard;
  float n = vnoise(v_c * 2.3 + v_seed * 13.0) * 0.6 + vnoise(v_c * 5.1 - v_seed * 7.0) * 0.4;
  float shape = (1.0 - smoothstep(0.25, 1.0, r)) * (0.55 + 0.6 * n);
  float a = clamp(v_col.a * shape, 0.0, 1.0);
  vec3 col;
  if (v_emis > 0.0) {
    col = v_col.rgb * v_emis;
  } else {
    vec3 V = normalize(-v_rel);
    float phase = 0.6 + 0.8 * pow(max(dot(-V, u_sunDir.xyz), 0.0), 4.0);
    // pseudo self-shadowing: brighter on the sun side of the puff
    float side = 0.75 + 0.25 * clamp(dot(normalize(vec3(v_c, 0.6)), normalize(vec3(0.0, 0.6, 0.6))), 0.0, 1.0);
    col = v_col.rgb * (u_sunColor.rgb * phase * side * 0.5 + u_ambientSky.rgb * 0.9 + u_ambientGround.rgb * 0.2) / PI;
  }
  float dist = length(v_rel);
  float fog = exp(-dist * 3.0 / max(u_weather.y, 1.0));
  col = mix(u_ambientSky.rgb / PI * (1.0 - v_add), col, fog);
  o_color = vec4(col * a, a * (1.0 - v_add));
  gl_FragDepth = logDepth(v_logz);
}`;

/** World-space ribbon trails (vertices prepared on the CPU in rel space). */
export const RIBBON_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec4 a_r0; // rel pos xyz, alpha
layout(location = 1) in vec4 a_r1; // side -1..1, along (m), age (s), wind factor
out vec4 v_r1;
out float v_alpha;
out vec3 v_rel;
out float v_logz;
void main() {
  vec3 rel = a_r0.xyz + u_wind.xyz * a_r1.z * a_r1.w;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
  v_r1 = a_r1;
  v_alpha = a_r0.w;
  v_rel = rel;
}`;
export const RIBBON_FS = /* glsl */ `
#include <frame>
#include <noise>
in vec4 v_r1;
in float v_alpha;
in vec3 v_rel;
in float v_logz;
out vec4 o_color;
uniform vec4 u_ribbonColor; // rgb albedo, emissive (0 = lit)
uniform float u_additive;
void main() {
  float s = v_r1.x;
  float edge = pow(clamp(1.0 - s * s, 0.0, 1.0), 1.5);
  float n = vnoise(vec2(v_r1.y * 0.15, s * 2.0 + v_r1.y * 0.02)) * 0.5 + vnoise(vec2(v_r1.y * 0.6, s * 4.0)) * 0.5;
  float a = clamp(v_alpha * edge * (0.5 + 0.7 * n), 0.0, 1.0);
  vec3 col;
  if (u_ribbonColor.w > 0.0) col = u_ribbonColor.rgb * u_ribbonColor.w;
  else {
    vec3 V = normalize(-v_rel);
    float phase = 0.6 + 1.2 * pow(max(dot(-V, u_sunDir.xyz), 0.0), 6.0);
    col = u_ribbonColor.rgb * (u_sunColor.rgb * phase * 0.5 + u_ambientSky.rgb) / PI;
  }
  float fog = exp(-length(v_rel) * 3.0 / max(u_weather.y, 1.0));
  col = mix(u_ambientSky.rgb / PI * (1.0 - u_additive), col, fog);
  o_color = vec4(col * a, a * (1.0 - u_additive));
  gl_FragDepth = logDepth(v_logz);
}`;
