// GLSL ES 3.00 for the buildings (G-buffer + shadow). `Program` prepends #version / precision.
// Vertex layout: 0 pos (tile local), 1 normal (snorm8x4, w = urbanness 0..1), 4 ext (float4), see tileGeometry.ts.
// Programs: define INFRA = bridges / cable cars (flat material colour from ext.rgb).
//
// Facade styles (picked per building from its stable hash, height, urbanness and altitude):
//   plaster (Putz), exposed concrete (Sichtbeton), glass curtain wall (Glas-Vorhangfassade, tall buildings),
//   old town (Altbau: cornices, lintels, shutters), timber chalet (Holz-Chalet, alpine villages).
// Window reveals are faked with a parallax shift of the glass plane, balconies / shop fronts / roof details
// (chimneys, roof windows, solar panels, HVAC boxes, skylights, green roofs) are pure shader detail.

// ---- roof colour distribution (shared by the shader below and the unit test) -------------------------------------
type RGB = [number, number, number];
export const ROOF = {
  /** share of flat roofs that are green roofs (sedum), only in built-up areas */
  greenShare: 0.06,
  /** upper bounds of hC for gravel / bitumen / concrete / sheet metal; the rest is light membrane */
  flatCuts: [0.30, 0.52, 0.72, 0.88] as [number, number, number, number],
  /** share of old-town roofs covered in copper (verdigris) */
  copperHD: 0.08,
};
export const FLAT_ROOF_ALBEDO: Record<'gravel' | 'bitumen' | 'concrete' | 'sheet' | 'membrane', RGB> = {
  gravel: [0.26, 0.25, 0.23], bitumen: [0.07, 0.07, 0.075], concrete: [0.30, 0.30, 0.29], sheet: [0.22, 0.23, 0.24], membrane: [0.36, 0.36, 0.34],
};
export type FlatRoofKind = 'green' | keyof typeof FLAT_ROOF_ALBEDO;
const fract = (x: number) => x - Math.floor(x);
/** CPU mirror of the flat roof choice in BUILDING_FS (hA = building hash 0..1). */
export function flatRoofKind(hA: number, urban: number): FlatRoofKind {
  const hB = fract(hA * 37.17 + 0.113), hC = fract(hA * 91.73 + 0.771);
  if (hB < ROOF.greenShare && urban > 0.2) return 'green';
  const c = ROOF.flatCuts;
  return hC < c[0] ? 'gravel' : hC < c[1] ? 'bitumen' : hC < c[2] ? 'concrete' : hC < c[3] ? 'sheet' : 'membrane';
}
// ---- night emission calibration (shared by the shader and the unit test) --------------------------------------------
// Units of the lighting pass: radiance in engine units, 1 cd/m2 = CANDELA_TO_RAD (lamps / night sky are boosted,
// see render/lighting/localLights.ts). The G-buffer carries emission as albedo * emissive * EMISSIVE_RADIANCE with an
// 8-bit emissive channel, so the shader writes a constant emissive of 1/255 and puts the brightness into the (sqrt
// encoded, hence finely resolved at the low end) albedo: radiance = albedo * EMIT_GAIN.
export const NIGHT_EMIT = {
  candelaToRad: 1.1e-3,
  lightingGain: 64,
  emissiveCode: 1 / 255,
  /** luminance (cd/m2) of a lit window at brightness factor 1 */
  windowCd: 60,
  /** brightness factor range of single windows (curtained ones are dimmed) and the mean used by the far field */
  brightMin: 0.3, brightMax: 1.7, curtainShare: 0.25, curtainDim: 0.35, brightMean: 0.64,
  /** shop fronts relative to windows, fascia signs in cd/m2, red obstruction light in cd/m2 */
  shopGain: 1.5, signCd: 90, beaconCd: 200,
  /** share of lit windows: evening peak, after midnight */
  litEvening: 0.33, litNight: 0.05, villageGain: 1.3, villageBigGain: 1.75,
};
export const EMIT_GAIN = NIGHT_EMIT.lightingGain * NIGHT_EMIT.emissiveCode;
/** CPU mirror of litFraction() in BUILDING_FS; hour = local time 0..24. */
export function litShare(hour: number, kind: 'home' | 'office' | 'village' | 'villageBig' = 'home'): number {
  const x = hour >= 12 ? hour - 24 : hour;
  const sm = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const evening = (NIGHT_EMIT.litEvening - NIGHT_EMIT.litNight) * sm(-8, -4, x) * (1 - sm(-2, 1.5, x));
  const morning = 0.12 * sm(4, 5.5, x) * (1 - sm(6, 7.5, x));
  if (kind === 'office') return NIGHT_EMIT.litNight - 0.01 + (NIGHT_EMIT.litEvening - NIGHT_EMIT.litNight) * sm(-9, -6, x) * (1 - sm(-3.5, -1, x));
  const f = (NIGHT_EMIT.litNight + evening + morning) * (kind === 'village' ? NIGHT_EMIT.villageGain : 1);
  return kind === 'villageBig' ? Math.min(f * NIGHT_EMIT.villageBigGain, 0.8) : f;
}
const g3 = (c: RGB) => `vec3(${c.map((v) => v.toFixed(3)).join(', ')})`;
const fl = (v: number) => v.toFixed(3);

export const BUILDING_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec4 a_normal;
layout(location = 4) in vec4 a_ext;
uniform vec3 u_tileOffset;   // tile origin - camera position (doubles on the CPU)
out vec3 v_rel;
out vec3 v_nrm;
out vec4 v_ext;
out float v_zone;
out float v_logz;
void main() {
  vec3 rel = a_pos + u_tileOffset;
  v_rel = rel;
  v_nrm = a_normal.xyz;
  v_zone = clamp(a_normal.w, 0.0, 1.0);
  v_ext = a_ext;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}
`;

export const BUILDING_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_rel;
in vec3 v_nrm;
in vec4 v_ext;
in float v_zone;
in float v_logz;

uniform vec4 u_params;   // x = quality 0..2, y = night windows on (0/1), z,w spare

float sat(float x) { return clamp(x, 0.0, 1.0); }

// Antialiased axis aligned rectangle [lo, hi] in cell space; fw = filter width in cell units.
float rectMask(vec2 f, vec2 lo, vec2 hi, vec2 fw) {
  vec2 e = max(fw, vec2(0.002));
  vec2 m = smoothstep(lo - e, lo + e, f) * (1.0 - smoothstep(hi - e, hi + e, f));
  return m.x * m.y;
}

// Antialiased line (width in cell units) around the value 0 of x.
float lineMask(float x, float w, float fw) {
  float e = max(fw, 0.002);
  return 1.0 - smoothstep(w * 0.5 - e, w * 0.5 + e, abs(x));
}

// ---------------------------------------------------------------------------------------------
// Swiss palettes (linear RGB albedo).
// ---------------------------------------------------------------------------------------------
vec3 plasterColor(float h) {
  if (h < 0.16) return vec3(0.62, 0.60, 0.55);   // off-white
  if (h < 0.30) return vec3(0.55, 0.47, 0.34);   // cream
  if (h < 0.40) return vec3(0.58, 0.50, 0.28);   // pale yellow
  if (h < 0.50) return vec3(0.50, 0.34, 0.15);   // ochre
  if (h < 0.58) return vec3(0.46, 0.25, 0.17);   // terracotta
  if (h < 0.70) return vec3(0.40, 0.40, 0.39);   // light grey
  if (h < 0.78) return vec3(0.38, 0.33, 0.27);   // greige
  if (h < 0.86) return vec3(0.37, 0.41, 0.33);   // pale sage
  if (h < 0.93) return vec3(0.33, 0.37, 0.42);   // grey blue
  return vec3(0.55, 0.40, 0.36);                 // dusty rose
}
// Old-town stone: Bern molasse, Basel red sandstone, Geneva / Zurich limestone, pastel plaster.
vec3 altbauColor(float h) {
  if (h < 0.18) return vec3(0.30, 0.31, 0.25);   // molasse grey-green
  if (h < 0.34) return vec3(0.34, 0.15, 0.11);   // red sandstone
  if (h < 0.52) return vec3(0.54, 0.47, 0.35);   // limestone
  if (h < 0.68) return vec3(0.58, 0.52, 0.30);   // pale yellow plaster
  if (h < 0.82) return vec3(0.60, 0.57, 0.50);   // pale grey-white
  return vec3(0.52, 0.38, 0.28);                 // sandstone
}
// Linear rgb of the interior lights. Homes: warm 2700-3000 K, a few cold LED / blue TV light; offices: neutral 4000 K.
vec3 lampColor(float r, bool office) {
  if (office) {
    if (r < 0.34) return vec3(1.0, 0.50, 0.17);    // 3000 K
    if (r < 0.64) return vec3(1.0, 0.57, 0.26);    // 3500 K
    if (r < 0.90) return vec3(1.0, 0.64, 0.38);    // 4000 K
    if (r < 0.96) return vec3(0.90, 0.88, 1.0);    // cool LED
    return vec3(0.40, 0.55, 1.0);                  // screens
  }
  if (r < 0.46) return vec3(1.0, 0.43, 0.11);      // 2700 K
  if (r < 0.88) return vec3(1.0, 0.50, 0.17);      // 3000 K
  if (r < 0.94) return vec3(1.0, 0.64, 0.38);      // 4000 K
  if (r < 0.97) return vec3(0.85, 0.90, 1.0);      // cool LED
  return vec3(0.30, 0.46, 1.0);                    // TV blue
}
// Emission through the 8-bit G-buffer: radiance rad (engine units) = albedo * EMIT_GAIN with emissive fixed at 1/255.
const float EMIT_GAIN = ${fl(EMIT_GAIN)};
const float EMIT_CODE = ${NIGHT_EMIT.emissiveCode.toFixed(6)};
void emitRadiance(inout vec3 albedo, inout float emissive, vec3 tint, float rad) {
  if (rad > 0.0005) {
    albedo = tint * min(rad / EMIT_GAIN, 1.0);
    emissive = EMIT_CODE;
  }
}
vec3 glazingColor(float h) {
  if (h < 0.35) return vec3(0.020, 0.038, 0.058);  // blue
  if (h < 0.60) return vec3(0.020, 0.044, 0.040);  // green
  if (h < 0.80) return vec3(0.045, 0.040, 0.030);  // bronze
  return vec3(0.036, 0.040, 0.046);                // neutral
}

// Fraction of lit windows as a function of local time (x = hours, wrapped to -12..12 around midnight).
float litFraction(float x) {
  float evening = ${fl(NIGHT_EMIT.litEvening - NIGHT_EMIT.litNight)} * smoothstep(-8.0, -4.0, x) * (1.0 - smoothstep(-2.0, 1.5, x));
  float morning = 0.12 * smoothstep(4.0, 5.5, x) * (1.0 - smoothstep(6.0, 7.5, x));
  return ${fl(NIGHT_EMIT.litNight)} + evening + morning;
}

// Offices go dark in the late evening, village houses stay lit a little more often (CPU mirror: litShare()).
float litFractionFor(float x, bool office, bool village, bool lively) {
  float f = litFraction(x);
  if (office) f = ${fl(NIGHT_EMIT.litNight)} - 0.01 + ${fl(NIGHT_EMIT.litEvening - NIGHT_EMIT.litNight)} * smoothstep(-9.0, -6.0, x) * (1.0 - smoothstep(-3.5, -1.0, x));
  if (village) f *= ${fl(NIGHT_EMIT.villageGain)};
  if (lively) f = min(f * ${fl(NIGHT_EMIT.villageBigGain)}, 0.8);
  return f;
}

void main() {
  float dist = length(v_rel);
  vec3 N = normalize(v_nrm);
#ifdef INFRA
  if (!gl_FrontFacing) N = -N;   // double sided (culling is off for this layer)
#endif
  vec2 fw2 = fwidth(v_ext.xy);            // derivatives in uniform control flow
  float fpm = length(fwidth(v_rel));      // screen footprint (m) to detect coordinate seams
  float hA = v_ext.z;
  float H = v_ext.w;
  float lodN = (1.0 - smoothstep(150.0, 900.0, dist)) * step(0.5, u_params.x);
  float night = (1.0 - smoothstep(0.02, 0.22, u_sunColor.w)) * u_params.y;

  vec3 albedo = vec3(0.5);
  float rough = 0.85;
  float metal = 0.0;
  float ao = 1.0;
  float emissive = 0.0;
  float matId = MAT_DEFAULT;

#ifdef INFRA
  {
    // swissTLM3D materials carry saturated placeholder colours (pink / magenta ropes). Anything saturated is a
    // rope / line: render it as dark steel and let it fade out with distance (it is far too thick when seen from afar).
    vec3 c0 = max(v_ext.rgb, vec3(0.0));
    float mx = max(c0.r, max(c0.g, c0.b));
    float mn = min(c0.r, min(c0.g, c0.b));
    float chroma = (mx - mn) / max(mx, 0.02);
    float rope = smoothstep(0.28, 0.5, chroma);
    float lum = dot(c0, vec3(0.299, 0.587, 0.114));
    vec3 body = clamp(mix(c0, vec3(lum), 0.75), vec3(0.04), vec3(0.45));
    vec3 steel = vec3(0.032, 0.033, 0.037);
    vec3 c = mix(body, steel, rope);
    if (rope > 0.5) {
      float keep = 1.0 - smoothstep(300.0, 1600.0, dist);
      if (hash12(gl_FragCoord.xy) >= keep) discard;
    }
    float grain = vnoise(v_rel.xz * 0.7 + v_rel.y * 0.3 + u_camPos.xz * 0.7);
    albedo = c * mix(0.9, 1.08, grain * lodN + (1.0 - lodN) * 0.5);
    rough = mix(0.75, 0.55, rope);
    metal = rope * 0.5;
    ao = mix(0.75, 1.0, smoothstep(0.0, 4.0, v_ext.w));
  }
#else
  float hB = fract(hA * 37.17 + 0.113);
  float hC = fract(hA * 91.73 + 0.771);
  float hD = fract(hA * 13.31 + 0.457);
  float hE = fract(hA * 53.9 + 0.29);
  float modern = fract(hA * 7.31 + 0.37);
  float urban = v_zone;
  float alt = u_camPos.y + v_rel.y;                      // metres AMSL (camera float precision is plenty)
  float litF = litFraction(u_time.w >= 12.0 ? u_time.w - 24.0 : u_time.w);

  if (N.y > 0.4) {
    // ------------------------------------------------------------ roofs
    vec2 ws = v_ext.xy;                                  // x across slope, y along slope (m)
    float level = smoothstep(0.93, 0.985, N.y);          // 1 = flat roof
    bool alpine = alt > 1150.0;
    float rk = alpine ? (hC < 0.30 ? 0.0 : (hC < 0.75 ? 3.0 : 1.0)) : (hC < 0.55 ? 0.0 : (hC < 0.78 ? 1.0 : (hC < 0.92 ? 2.0 : 3.0)));
    vec3 clay = vec3(0.26, 0.082, 0.052) * mix(0.75, 1.25, hB);
    vec3 slate = vec3(0.07, 0.072, 0.078) * mix(0.8, 1.35, hB);
    vec3 conc = vec3(0.17, 0.095, 0.065) * mix(0.8, 1.3, hB);
    vec3 sheet = vec3(0.21, 0.22, 0.23) * mix(0.8, 1.2, hB);
    vec3 shingle = vec3(0.075, 0.055, 0.045) * mix(0.8, 1.3, hB);
    vec3 baseC = rk < 0.5 ? (alpine ? shingle : clay) : (rk < 1.5 ? slate : (rk < 2.5 ? conc : sheet));
    bool isMetal = rk > 2.5;
    bool isSlate = rk > 0.5 && rk < 1.5;

    vec2 pw = isSlate ? vec2(0.34, 0.24) : vec2(0.27, 0.36);   // tile width / course height (m)
    vec2 pc = ws / pw;
    float course = floor(pc.y);
    vec2 pf = vec2(fract(pc.x + 0.5 * course), fract(pc.y));
    vec2 pfw = fw2 / pw;
    float pfade = 1.0 - smoothstep(0.15, 0.5, max(pfw.x, pfw.y));
    float lip = mix(0.70, 1.08, smoothstep(0.0, 0.75, pf.y));
    float gap = 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.1, min(pf.x, 1.0 - pf.x)));
    float tilePat = mix(0.92, lip * gap, pfade);
    float tileVar = 0.88 + 0.24 * hash12(vec2(floor(pc.x + 0.5 * course), course) + hA * 17.0);
    tilePat *= mix(1.0, tileVar, pfade * lodN);
    // standing seams for sheet roofs
    float sx = fract(ws.x / 0.6);
    float sfade = 1.0 - smoothstep(0.1, 0.4, fw2.x / 0.6);
    float seam = mix(0.95, 1.0 - 0.3 * (1.0 - smoothstep(0.0, 0.05, min(sx, 1.0 - sx))), sfade);
    float pat = isMetal ? seam : tilePat;

    // old-town roofs: a few copper (verdigris) roofs, otherwise tile red
    bool copper = urban > 0.4 && modern > 0.5 && hD < ${fl(ROOF.copperHD)} && !isMetal;
    if (copper) baseC = vec3(0.095, 0.20, 0.155) * mix(0.8, 1.2, hB);
    vec3 slopeAlb = baseC * pat;
    // flat roofs: gravel / membrane with fine grain, some green roofs (sedum)
    float gfade = 1.0 - smoothstep(0.1, 0.4, max(fw2.x, fw2.y) * 6.0);
    float grain = hash12(floor(ws * 6.0));
    vec3 gravel = ${g3(FLAT_ROOF_ALBEDO.gravel)};
    if (hC >= ${fl(ROOF.flatCuts[0])}) gravel = ${g3(FLAT_ROOF_ALBEDO.bitumen)};
    if (hC >= ${fl(ROOF.flatCuts[1])}) gravel = ${g3(FLAT_ROOF_ALBEDO.concrete)};
    if (hC >= ${fl(ROOF.flatCuts[2])}) gravel = ${g3(FLAT_ROOF_ALBEDO.sheet)};
    if (hC >= ${fl(ROOF.flatCuts[3])}) gravel = ${g3(FLAT_ROOF_ALBEDO.membrane)};
    float flatGrain = hC < ${fl(ROOF.flatCuts[0])} ? 1.0 : 0.25;
    gravel *= mix(0.85, 1.12, hB) * mix(1.0, 0.75 + 0.5 * grain, gfade * lodN * flatGrain);
    bool green = hB < ${fl(ROOF.greenShare)} && urban > 0.2;
    if (green) {
      float sedum = vnoise(ws * 1.3 + hA * 50.0);
      gravel = mix(vec3(0.07, 0.11, 0.035), vec3(0.16, 0.14, 0.05), sedum) * mix(0.9, 1.1, grain * gfade * lodN);
    }
    albedo = mix(slopeAlb, gravel, level);
    // weathering patches (moss / soot)
    float wea = vnoise(ws * 0.25 + hA * 40.0);
    albedo *= mix(1.0, 0.8 + 0.4 * wea, lodN);
    rough = mix(isMetal ? 0.45 : 0.8, green ? 0.9 : 0.95, level);
    ao = 1.0;

    // --- roof details in 7 m cells (chimneys, roof windows, solar panels / HVAC boxes, skylights)
    float detail = lodN * (1.0 - smoothstep(0.0, 1.0, dist / 700.0));
    float panelMask = 0.0;
    if (detail > 0.01) {
      vec2 cc = ws / 7.0;
      vec2 ic = floor(cc);
      vec2 lf = fract(cc) * 7.0;                          // metres inside the cell
      float ih = hash12(ic + hA * 61.0);
      float ih2 = hash12(ic * 1.7 + hA * 13.0 + 3.3);
      vec2 dfw = fw2 + vec2(0.02);
      bool hasSolar = hD > 0.55;
      if (level < 0.5) {
        // pitched roofs
        if (hasSolar && N.z > 0.15 && ih < 0.5 && !isMetal) {
          float pm = rectMask(lf, vec2(0.9, 1.0), vec2(6.1, 5.2), dfw);
          vec2 pg = vec2(lf.x / 1.05, lf.y / 1.75);
          float gl2 = min(abs(fract(pg.x) - 0.5), 1.0) * 2.0;
          float cellLine = (1.0 - smoothstep(0.0, 0.06, min(fract(pg.x), 1.0 - fract(pg.x)))) * 0.5
                         + (1.0 - smoothstep(0.0, 0.05, min(fract(pg.y), 1.0 - fract(pg.y)))) * 0.5;
          vec3 pv = vec3(0.012, 0.018, 0.045) * (0.8 + 0.4 * gl2 * gl2) + vec3(0.03) * cellLine;
          albedo = mix(albedo, pv, pm * detail);
          rough = mix(rough, 0.18, pm * detail);
          metal = mix(metal, 0.25, pm * detail);
          panelMask = pm * detail;
        } else if (ih2 < 0.14) {
          float rw = rectMask(lf, vec2(2.4, 2.0), vec2(3.5, 3.3), dfw);
          float rf = rectMask(lf, vec2(2.3, 1.9), vec2(3.6, 3.4), dfw);
          albedo = mix(albedo, vec3(0.30), (rf - rw) * detail);
          albedo = mix(albedo, vec3(0.015, 0.022, 0.032), rw * detail);
          rough = mix(rough, 0.1, rw * detail);
        } else if (ih2 > 0.9) {
          float ch = rectMask(lf, vec2(2.8, 2.8), vec2(3.5, 3.5), dfw);
          float sh = rectMask(lf, vec2(2.8, 3.5), vec2(3.5, 4.5), dfw);
          albedo *= 1.0 - 0.45 * sh * detail;
          albedo = mix(albedo, vec3(0.17, 0.065, 0.045) * (0.8 + 0.4 * hash12(floor(lf * 5.0))), ch * detail);
          ao = mix(ao, 0.7, sh * detail);
        }
      } else if (!green || ih2 > 0.5) {
        // flat roofs
        if (ih2 < 0.3) {
          float bx = rectMask(lf, vec2(1.2, 1.2), vec2(4.6, 3.9), dfw);
          float sh = rectMask(lf, vec2(4.6, 1.6), vec2(5.6, 4.3), dfw) + rectMask(lf, vec2(1.6, 3.9), vec2(5.0, 4.9), dfw) * 0.0;
          albedo *= 1.0 - 0.4 * sh * detail;
          float fan = 1.0 - smoothstep(0.55, 0.7, length(lf - vec2(2.9, 2.55)));
          vec3 boxC = vec3(0.30, 0.31, 0.31) * (0.85 + 0.3 * hB);
          boxC = mix(boxC, vec3(0.08), fan * 0.7);
          albedo = mix(albedo, boxC, bx * detail);
          metal = mix(metal, 0.35, bx * detail);
          rough = mix(rough, 0.5, bx * detail);
        } else if (ih2 < 0.45) {
          // row of dome skylights
          vec2 sg = lf / vec2(1.6, 1.6);
          vec2 sf = fract(sg);
          float inRow = step(0.0, lf.x - 0.8) * step(lf.x, 6.0) * step(0.8, lf.y) * step(lf.y, 3.2);
          float dm = rectMask(sf, vec2(0.15), vec2(0.85), vec2(0.06)) * inRow;
          albedo = mix(albedo, vec3(0.10, 0.14, 0.17), dm * detail);
          rough = mix(rough, 0.12, dm * detail);
        } else if (hasSolar && ih2 < 0.62) {
          // tilted solar rows on flat roofs
          float row = fract(lf.y / 2.1);
          float inArea = step(0.7, lf.x) * step(lf.x, 6.3) * step(0.4, lf.y) * step(lf.y, 6.6);
          float pm = smoothstep(0.08, 0.14, row) * (1.0 - smoothstep(0.5, 0.56, row)) * inArea;
          float cl = 1.0 - smoothstep(0.0, 0.06, min(fract(lf.x / 1.05), 1.0 - fract(lf.x / 1.05)));
          albedo = mix(albedo, vec3(0.012, 0.02, 0.05) + vec3(0.03) * cl, pm * detail);
          rough = mix(rough, 0.2, pm * detail);
          panelMask = pm * detail;
        }
      }
    }

    // --- roof normal perturbation: tile ridges / seams / gravel
    float lh = length(N.xz);
    vec3 TA = vec3(0.0, 0.0, 1.0);
    vec3 TB = vec3(1.0, 0.0, 0.0);
    if (lh > 0.03) {
      TA = vec3(-N.z, 0.0, N.x) / lh;
      TB = normalize(vec3(N.x * N.y, -lh * lh, N.z * N.y));
    }
    float dA = 0.0, dB = 0.0;
    if (isMetal) {
      dA = (sx - 0.5) * 0.0 + (0.5 - smoothstep(0.0, 0.05, min(sx, 1.0 - sx))) * (sx < 0.5 ? -1.0 : 1.0) * 0.35 * sfade;
    } else {
      dA = cos(6.2831853 * pf.x) * (isSlate ? 0.04 : 0.28) * pfade;
      dB = (pf.y - 0.4) * 0.55 * pfade;
    }
    float gnA = (hash12(floor(ws * 6.0) + 1.0) - 0.5) * 0.5 * gfade * lodN;
    float gnB = (hash12(floor(ws * 6.0) + 7.0) - 0.5) * 0.5 * gfade * lodN;
    dA = mix(dA, gnA, level) * lodN;
    dB = mix(dB, gnB, level) * lodN;
    N = normalize(N - dA * TA - dB * TB);
    rough = mix(rough, 0.2, 0.0 * panelMask);
  } else if (N.y < -0.35) {
    // ------------------------------------------------------------ soffits / undersides
    albedo = plasterColor(hA) * 0.55;
    rough = 0.95;
    ao = 0.45;
  } else {
    // ------------------------------------------------------------ walls
    vec2 wc = v_ext.xy;                                  // x along the wall (m), y height above base (m)

    // ---- style selection (stable per building)
    bool curtain = (H >= 26.0 && modern > 0.3) || H >= 60.0;
    bool concrete = !curtain && ((H >= 10.0 && modern < 0.2) || H >= 26.0);
    bool woodS = !curtain && !concrete && H < 11.0 && urban < 0.55 && (alt > 900.0 ? hD < 0.6 : hD < 0.05);
    bool altbau = !curtain && !concrete && !woodS && urban > 0.3 && H >= 8.0 && H < 30.0 && modern > 0.5;
    bool shop = urban > 0.38 && !woodS && !curtain && H > 7.0 && hE > 0.2;
    bool ribbon = !curtain && !altbau && !woodS && hD > 0.82 && H > 9.0;

    float floorH = curtain ? mix(3.6, 4.1, hB) : (altbau ? mix(3.3, 3.8, hB) : (woodS ? 2.6 : (concrete ? mix(3.2, 3.6, hB) : mix(2.7, 3.3, hB))));
    float winW = curtain ? mix(1.3, 1.8, hC) : (altbau ? mix(2.3, 2.8, hC) : (woodS ? mix(1.7, 2.4, hC) : (concrete ? mix(2.5, 3.6, hC) : mix(2.0, 3.2, hC))));
    float plinthH = curtain ? 0.0 : 0.3;
    float gfH = shop ? 4.3 : floorH;

    // ---- row / column bookkeeping (the ground floor of shop buildings is taller)
    float y0 = wc.y - plinthH;
    float rowId = y0 < 0.0 ? -1.0 : (y0 < gfH ? 0.0 : 1.0 + floor((y0 - gfH) / floorH));
    float rowH = rowId < 0.5 ? gfH : floorH;
    float rowBase = rowId < 0.5 ? 0.0 : gfH + (rowId - 1.0) * floorH;
    float fy = rowId < 0.0 ? 0.0 : (rowId < 0.5 ? y0 / gfH : (y0 - rowBase) / floorH);
    float colId = floor(wc.x / winW);
    vec2 f = vec2(fract(wc.x / winW), fy);
    vec2 cfw = fw2 / vec2(winW, rowH);
    float patFade = 1.0 - smoothstep(0.18, 0.55, max(cfw.x, cfw.y));
    vec3 wid = vec3(colId, rowId, hA * 173.0);
    float topPad = curtain ? 0.0 : 0.35;

    // lighting variables shared by both branches
    bool office = curtain || ribbon || concrete;
    bool bigAlp = alt > 900.0 && urban < 0.55 && H >= 9.0 && !woodS && !curtain;   // hotels, stations, commerce in alpine villages
    litF = litFractionFor(u_time.w >= 12.0 ? u_time.w - 24.0 : u_time.w, office, woodS, bigAlp);
    vec3 lamp = lampColor(hash13(wid + 7.7), office);
    // per-window brightness: skewed towards dim, 25 % behind curtains (mean = NIGHT_EMIT.brightMean)
    float bh = hash13(wid + 1.3);
    float bright = (${fl(NIGHT_EMIT.brightMin)} + ${fl(NIGHT_EMIT.brightMax - NIGHT_EMIT.brightMin)} * bh * bh)
                 * (hash13(wid + 5.1) < ${fl(NIGHT_EMIT.curtainShare)} ? ${fl(NIGHT_EMIT.curtainDim)} : 1.0);
    float litEff = 0.0;     // 0..1 emission coverage (patFade-blended)
    float emisMul = 1.0;    // emitted luminance relative to a window (shop fronts)
    float nf = patFade;     // near-field weight of the emission
    float extraRad = 0.0;   // additional emitters (fascia signs)
    vec3 extraTint = vec3(1.0);

    // parallax: view vector in wall space
    vec3 V = normalize(-v_rel);
    vec3 T = vec3(N.z, 0.0, -N.x) / max(length(N.xz), 0.2);
    float Vn = max(dot(V, N), 0.15);
    vec2 pxy = -vec2(dot(V, T), V.y) / Vn;               // metres of shift per metre of depth

    if (curtain) {
      // ---------------------------------------------------------- glass curtain wall
      float paneW = winW;
      float cx = wc.x / paneW;
      float cy = wc.y / floorH;
      vec2 cf = vec2(fract(cx), fract(cy));
      float rowC = floor(cy);
      vec2 pfw = max(fw2 / vec2(paneW, floorH), vec2(0.002));
      float pf2 = 1.0 - smoothstep(0.18, 0.55, max(pfw.x, pfw.y));
      float paneId = floor(cx);
      float spandrel = 0.26;
      float inFloor = H - 0.9;
      float vis = (wc.y < inFloor && wc.y > 0.4) ? 1.0 : 0.0;
      // mullions + transoms
      float mull = max(lineMask(cf.x - 0.0, 0.05 * 1.4 / paneW * 2.0, pfw.x) + lineMask(cf.x - 1.0, 0.05 * 1.4 / paneW * 2.0, pfw.x), 0.0);
      float trans = lineMask(cf.y - 0.0, 0.03 * 2.0 / floorH, pfw.y) + lineMask(cf.y - 1.0, 0.03 * 2.0 / floorH, pfw.y);
      float spand = (1.0 - smoothstep(spandrel - pfw.y, spandrel + pfw.y, cf.y));
      float metalFrame = sat(mull + trans) * pf2 * vis;
      float spandM = spand * vis * pf2;
      vec3 gcol = glazingColor(hC);
      float paneVar = 0.75 + 0.6 * hash12(vec2(paneId, rowC) + hA * 91.0);
      float skyGrad = 1.0 + 0.5 * smoothstep(0.0, 1.0, wc.y / max(H, 1.0));
      gcol *= paneVar * skyGrad;
      // some panes show blinds / interior
      float blind = step(0.86, hash12(vec2(paneId, rowC) * 1.31 + hA * 7.0)) * pf2;
      gcol = mix(gcol, vec3(0.10, 0.10, 0.095), blind * 0.7);
      vec3 spandCol = mix(vec3(0.06, 0.065, 0.07), gcol * 1.8, 0.35);
      vec3 mullCol = vec3(0.17, 0.18, 0.19);
      float glassAvg = 0.78 * vis;
      float glassPat = (1.0 - sat(mull + trans)) * (1.0 - spand) * vis;
      float glassFin = mix(glassAvg, glassPat, pf2);
      vec3 farCol = mix(gcol * 1.3, vec3(0.10, 0.11, 0.12), 0.25);
      albedo = mix(plasterColor(hA) * 0.5, vec3(0.2), 0.5);
      albedo = mix(albedo, spandCol, spandM);
      albedo = mix(albedo, mullCol, metalFrame);
      albedo = mix(albedo, gcol, glassPat * pf2);
      albedo = mix(albedo, farCol, (1.0 - pf2) * vis);
      rough = mix(0.5, 0.06, glassFin);
      metal = 0.2 * metalFrame;
      ao = mix(0.7, 1.0, smoothstep(0.0, 2.5, wc.y));
      ao *= 1.0 - 0.2 * smoothstep(H - 1.2, H - 0.05, wc.y);
      if (glassFin > 0.5) matId = MAT_GLASS;
      // top parapet / ground lobby
      float parapet = smoothstep(inFloor - 0.05, inFloor + 0.05, wc.y);
      albedo = mix(albedo, vec3(0.34, 0.34, 0.35), parapet);
      rough = mix(rough, 0.7, parapet);
      matId = parapet > 0.5 ? MAT_DEFAULT : matId;

      // night: lit floors form horizontal light bands; per-pane gaps
      float bandProb = sat(litF * 1.5);
      float floorLit = step(hash13(vec3(rowC, hA * 211.0, 9.0)), bandProb);
      float paneLit = step(hash13(vec3(paneId, rowC, hA * 57.0)), 0.88);
      // office bays of 2-4 panes light up together (gaps between bays, no continuous strip); blinds half down on some
      float bay = floor(paneId / (2.0 + floor(3.0 * hash13(vec3(rowC, hA * 3.0, 7.0)))));
      float bayLit = step(hash13(vec3(bay, rowC, hA * 13.0)), 0.7);
      float bsel = step(0.8, hash13(vec3(paneId, rowC, hA * 5.0)));
      float bcut = 0.25 + 0.5 * hash13(vec3(paneId, rowC, hA * 6.0));
      float blindK = 1.0 - 0.75 * bsel * smoothstep(1.0 - bcut - 0.05, 1.0 - bcut + 0.05, cf.y);
      float litNear = floorLit * bayLit * paneLit * glassPat * (1.0 - blind * 0.5) * blindK;
      float farBand = sat(bandProb * (0.55 + 0.9 * vnoise(vec2(wc.y * 0.09, hA * 30.0))));
      float litFarC = glassAvg * farBand * 0.8 * (0.5 + 0.5 * vnoise(vec2(wc.x * 0.02, wc.y * 0.2) + hA * 9.0));
      litEff = mix(litFarC, litNear, pf2) * vis;
      vec3 floorLamp = lampColor(hash13(vec3(bay, rowC, hA * 31.0)), true);
      lamp = floorLamp;
      float bp = hash13(vec3(paneId, rowC, 4.4));
      bright = (${fl(NIGHT_EMIT.brightMin)} + ${fl(NIGHT_EMIT.brightMax - NIGHT_EMIT.brightMin)} * bp * bp) * (blind > 0.5 ? ${fl(NIGHT_EMIT.curtainDim)} : 1.0) * mix(0.7, 1.2, hash13(vec3(bay, rowC, 2.7)));
      nf = pf2;
    } else {
      // ---------------------------------------------------------- punched windows (plaster / concrete / old town / chalet)
      bool shopRow = shop && rowId > -0.5 && rowId < 0.5;
      float wx0 = ribbon ? 0.02 : (altbau ? 0.30 : mix(0.24, 0.32, hB));
      vec2 wlo = vec2(wx0, altbau ? 0.20 : 0.30);
      vec2 whi = vec2(1.0 - wx0, altbau ? 0.86 : 0.82);
      if (woodS) { wlo = vec2(0.30, 0.34); whi = vec2(0.70, 0.80); }
      if (concrete && !ribbon) { wlo.y = 0.24; whi.y = 0.88; }
      if (shopRow) { wlo = vec2(0.04, 0.08); whi = vec2(0.96, 0.74); }
      float winOn = (rowId >= 0.0 && plinthH + rowBase + whi.y * rowH < H - topPad && H > 3.5) ? 1.0 : 0.0;
      // windows only if the building is tall enough for this floor; the top row needs headroom
      float avgGlass = (whi.x - wlo.x) * (whi.y - wlo.y) * (H > 3.5 ? 1.0 : 0.0);

      vec2 shiftCell = pxy * 0.16 / vec2(winW, rowH) * patFade;
      shiftCell = clamp(shiftCell, vec2(-0.12), vec2(0.12));
      float opening = rectMask(f, wlo, whi, cfw) * winOn;
      float glassIn = rectMask(f + shiftCell, wlo, whi, cfw) * opening;
      float reveal = max(opening - glassIn, 0.0);
      vec2 fm = shopRow ? vec2(0.012, 0.02) : vec2(0.035, 0.03);
      float frameM = rectMask(f, wlo - fm, whi + fm, cfw) * winOn;
      float frameOnly = max(frameM - opening, 0.0);
      float sill = rectMask(f, vec2(wlo.x - 0.06, wlo.y - 0.075), vec2(whi.x + 0.06, wlo.y - 0.02), cfw) * winOn;
      // glazing bars
      float barV = (winW > 2.6 || woodS) ? lineMask(f.x - 0.5, 0.025, cfw.x) : 0.0;
      float barH = (!ribbon && !shopRow && hC > 0.5) ? lineMask(f.y - mix(wlo.y, whi.y, 0.62), 0.03, cfw.y) : 0.0;
      float bars = sat(barV + barH) * glassIn * patFade;
      if (shopRow) {
        // mullion every bay edge only
        bars = lineMask(f.x - 0.5, 0.0, cfw.x) * 0.0;
      }

      // shutters (old town, chalet, many plaster houses); some are closed
      bool hasShutters = (altbau && hB > 0.2) || woodS || (!concrete && !ribbon && !shopRow && hB > 0.62);
      float shutters = 0.0;
      float closed = 0.0;
      if (hasShutters) {
        shutters = (rectMask(f, vec2(wlo.x - 0.20, wlo.y - 0.02), vec2(wlo.x - 0.035, whi.y + 0.02), cfw)
                  + rectMask(f, vec2(whi.x + 0.035, wlo.y - 0.02), vec2(whi.x + 0.20, whi.y + 0.02), cfw)) * winOn;
        float cl = step(hash13(wid + 5.1), 0.18);
        closed = cl * opening;                           // closed shutters cover the whole opening
        shutters = max(shutters, closed);
      }
      // slats
      float slat = 1.0 - 0.28 * (1.0 - smoothstep(0.0, 0.2, abs(fract(wc.y / 0.05) - 0.5) * 2.0)) * (1.0 - smoothstep(0.15, 0.5, fw2.y / 0.05));

      // lintel + cornice (old town)
      float lintel = 0.0, band = 0.0, cornice = 0.0, corniceShadow = 0.0, rustic = 0.0;
      if (altbau) {
        lintel = rectMask(f, vec2(wlo.x - 0.05, whi.y + 0.01), vec2(whi.x + 0.05, whi.y + 0.085), cfw) * winOn * step(0.5, rowId + 0.5);
        band = (rowId >= 1.0 ? 1.0 - smoothstep(0.035, 0.07, f.y) : 0.0);
        cornice = smoothstep(H - 0.75, H - 0.7, wc.y);
        corniceShadow = smoothstep(H - 1.6, H - 0.8, wc.y) * (1.0 - cornice);
        rustic = (rowId < 0.5 && !shop) ? 1.0 - smoothstep(0.0, 0.15, abs(fract(wc.y / 0.55) - 0.5) * 2.0 - 0.85) : 0.0;
      }

      // balconies on alternate bays (Putz / concrete / chalet), not on the ground / shop row
      bool hasBalc = !altbau && !ribbon && !shopRow && H > 7.0 && hB > 0.48 && rowId >= 1.0 && fract(colId * 0.5) < 0.5;
      float balcSlab = 0.0, balcRail = 0.0, balcShadow = 0.0, railBars = 0.0;
      if (hasBalc && winOn > 0.5) {
        balcSlab = rectMask(f, vec2(0.03, 0.16), vec2(0.97, 0.27), cfw);
        balcRail = rectMask(f, vec2(0.03, 0.27), vec2(0.97, 0.52), cfw);
        balcShadow = rectMask(f, vec2(0.06, 0.04), vec2(0.94, 0.17), cfw);
        railBars = 1.0 - smoothstep(0.1, 0.22, abs(fract(wc.x / 0.12) - 0.5) * 2.0 - 0.55);
        railBars = mix(0.5, railBars, 1.0 - smoothstep(0.15, 0.5, fw2.x / 0.12));
      }

      // ---- wall material
      vec3 wall;
      if (concrete) {
        wall = vec3(0.30, 0.30, 0.29) * mix(0.85, 1.15, hB);
        vec2 pj = wc / vec2(2.5, 1.25);
        float pjw = 1.0 - smoothstep(0.0, 0.03, min(min(fract(pj.x), 1.0 - fract(pj.x)) * 2.5, min(fract(pj.y), 1.0 - fract(pj.y)) * 1.25));
        float pjf = 1.0 - smoothstep(0.1, 0.4, max(fw2.x / 2.5, fw2.y / 1.25));
        wall *= 1.0 - 0.22 * pjw * pjf;
        float tie = 1.0 - smoothstep(0.012, 0.03, length(fract(wc / vec2(1.25, 1.25) + 0.5) - 0.5) * 1.25);
        wall *= 1.0 - 0.3 * tie * pjf * lodN;
        float board = vnoise(vec2(wc.x * 0.8, wc.y * 14.0) + hA * 70.0);
        wall *= mix(1.0, 0.92 + 0.16 * board, lodN);
      } else if (woodS) {
        wall = vec3(0.20, 0.115, 0.06) * mix(0.75, 1.3, hB);
        float bd = wc.y / 0.18;
        float bf = fract(bd);
        float bfade = 1.0 - smoothstep(0.15, 0.5, fw2.y / 0.18);
        wall *= mix(0.88, 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.12, min(bf, 1.0 - bf))), bfade);
        float grainW = vnoise(vec2(wc.x * 1.5, floor(bd) * 3.1) + hA * 40.0);
        wall *= mix(1.0, 0.8 + 0.4 * grainW, lodN);
        // lower storey in masonry (plaster) for chalets taller than 4.5 m
        float masonry = 1.0 - smoothstep(2.4, 2.5, wc.y);
        if (H > 5.0) wall = mix(wall, plasterColor(hA) * 0.9, masonry);
      } else if (altbau) {
        wall = altbauColor(hA) * mix(0.9, 1.1, hB);
        wall *= 1.0 - 0.12 * rustic;
        wall = mix(wall, wall * 1.18 + 0.02, max(band * 0.8, max(lintel, cornice)));
        wall *= 1.0 - 0.35 * corniceShadow;
      } else {
        wall = plasterColor(hA);
      }
      float n1 = vnoise(wc * vec2(0.9, 0.5) + hA * 100.0);
      wall *= mix(1.0, 0.9 + 0.2 * n1, lodN);
      float nFine = vnoise(wc * 7.0 + hA * 30.0);
      wall *= mix(1.0, 0.94 + 0.12 * nFine, lodN * (1.0 - smoothstep(30.0, 160.0, dist)));
      // rain streaks below sills / windows, and soiling near the ground and under the eaves
      float streakCol = vnoise(vec2(wc.x * 3.0, wc.y * 0.15) + hA * 57.0);
      wall *= mix(1.0, 0.88 + 0.12 * streakCol, lodN);
      float underWin = rectMask(f, vec2(wlo.x - 0.02, 0.0), vec2(whi.x + 0.02, wlo.y - 0.02), cfw) * winOn * smoothstep(0.0, 0.3, 0.3 - f.y + 0.3) * step(0.5, rowId + 0.5);
      wall *= 1.0 - 0.14 * underWin * patFade * lodN * (0.5 + streakCol);
      float baseDirt = 1.0 - 0.38 * (1.0 - smoothstep(0.0, 2.2, wc.y));
      wall *= baseDirt;
      float splash = 1.0 - smoothstep(0.0, 0.6, wc.y);
      wall *= 1.0 - 0.18 * splash * (0.5 + nFine);
      float plinth = 1.0 - smoothstep(plinthH - 0.05, plinthH + 0.05, wc.y);
      wall = mix(wall, vec3(0.16, 0.16, 0.16), plinth * 0.75);

      // ---- frame / glass / shutter colours
      vec3 shutterCol = hC < 0.33 ? vec3(0.03, 0.12, 0.05) : (hC < 0.66 ? vec3(0.08, 0.045, 0.03) : vec3(0.25, 0.04, 0.03));
      if (woodS) shutterCol = hC < 0.5 ? vec3(0.22, 0.03, 0.025) : vec3(0.05, 0.10, 0.045);
      vec3 frameCol = (ribbon || concrete || shopRow) ? vec3(0.10, 0.10, 0.11) : (woodS ? vec3(0.45, 0.42, 0.36) : vec3(0.50, 0.50, 0.48));
      vec3 glassCol = vec3(0.018, 0.026, 0.036);
      float skyTint = 0.6 + 0.8 * hash13(wid + 2.2);
      glassCol *= skyTint;
      // by day interior brightness differs between rooms (curtains)
      float curtainK = hash13(wid + 6.6);
      glassCol = mix(glassCol, vec3(0.10, 0.09, 0.07), step(0.8, curtainK) * 0.55 * patFade);
      if (shopRow) glassCol = mix(glassCol, vec3(0.12, 0.10, 0.08), 0.5 * hash13(wid + 3.3));

      float glassEff = mix(avgGlass, glassIn, patFade);
      // night lighting probabilities
      bool lobbyV = bigAlp && rowId > -0.5 && rowId < 0.5;   // lit entrance / lobby level
      float lit = step(hash13(wid), (shopRow || lobbyV) ? 0.9 : litF) * winOn;
      if (lobbyV) bright = max(bright, 1.0);
      float litPatch = vnoise(vec2(colId, rowId) * 0.45 + hA * 31.0);
      float litFar = avgGlass * litF * mix(0.45, 1.55, litPatch) * mix(0.55, 1.45, hash13(vec3(rowId, hA * 97.0, 1.0))) * winOn;
      litEff = mix(litFar, glassIn * lit, patFade);
      if (shopRow) emisMul = ${fl(NIGHT_EMIT.shopGain)};
      // ribbon / concrete office floors share lighting per floor
      if (ribbon || concrete) {
        float floorLit = step(hash13(vec3(rowId, hA * 211.0, 5.0)), sat(litF * 1.6));
        // rooms of 2-4 windows light up together; gaps between rooms, per-room brightness and colour
        float room = floor(colId / (2.0 + floor(3.0 * hash13(vec3(rowId, hA * 3.0, 7.0)))));
        float roomLit = step(hash13(vec3(room, rowId, hA * 41.0)), 0.7);
        lit = floorLit * roomLit * step(hash13(wid + 8.8), 0.88) * winOn;
        lamp = lampColor(hash13(vec3(room, rowId, hA * 19.0)), true);
        bright *= mix(0.65, 1.2, hash13(vec3(room, rowId, 2.2)));
      }
      // blinds half down on some windows: only the lower part of the pane glows
      float yl = clamp((f.y - wlo.y) / max(whi.y - wlo.y, 0.01), 0.0, 1.0);
      float bsel = step(0.72, hash13(wid + 9.4));
      float bcut = 0.25 + 0.5 * hash13(wid + 10.4);
      float blindK = 1.0 - 0.75 * bsel * smoothstep(1.0 - bcut - 0.05, 1.0 - bcut + 0.05, yl);
      litEff = mix(litFar, glassIn * lit * blindK, patFade);

      // ---- compose
      albedo = wall;
      albedo = mix(albedo, frameCol, frameOnly * patFade);
      albedo = mix(albedo, vec3(0.45), sill * 0.6 * patFade);
      albedo = mix(albedo, shutterCol * mix(1.0, slat, patFade), shutters * patFade);
      // window reveal: the inner side walls sit in shadow
      albedo = mix(albedo, wall * 0.42, reveal * patFade);
      albedo = mix(albedo, glassCol, glassEff * (1.0 - closed * patFade));
      albedo = mix(albedo, frameCol, bars);
      // shop fronts: fascia sign above the glazing
      if (shopRow) {
        float signBand = rectMask(f, vec2(0.0, 0.80), vec2(1.0, 0.97), cfw);
        float signId = floor(wc.x / (winW * 2.0));
        float sg = hash12(vec2(signId, hA * 29.0));
        vec3 signCol = sg < 0.25 ? vec3(0.28, 0.04, 0.03) : (sg < 0.5 ? vec3(0.03, 0.08, 0.20) : (sg < 0.7 ? vec3(0.50, 0.50, 0.48) : (sg < 0.85 ? vec3(0.04, 0.04, 0.04) : vec3(0.05, 0.16, 0.07))));
        albedo = mix(albedo, signCol, signBand * patFade * winOn);
        if (hE < 0.45) {
          float aw = rectMask(f, vec2(0.0, 0.74), vec2(1.0, 0.82), cfw);
          float stripe = step(0.5, fract(wc.x / 0.4));
          vec3 awC = mix(vec3(0.5, 0.05, 0.04), vec3(0.55, 0.52, 0.48), stripe);
          albedo = mix(albedo, awC, aw * patFade * winOn);
          ao *= 1.0 - 0.25 * aw * patFade;
        }
      }
      if (hasBalc) {
        vec3 slabCol = woodS ? vec3(0.17, 0.09, 0.045) : vec3(0.42, 0.41, 0.39);
        vec3 railCol = woodS ? vec3(0.16, 0.085, 0.04) : vec3(0.06, 0.06, 0.065);
        albedo = mix(albedo, slabCol, balcSlab * patFade);
        albedo = mix(albedo, albedo * 0.5, balcShadow * patFade);
        albedo = mix(albedo, railCol, balcRail * railBars * 0.75 * patFade);
        ao *= 1.0 - 0.3 * balcShadow * patFade;
      }
      rough = mix(woodS ? 0.8 : (concrete ? 0.92 : 0.88), 0.1, glassEff * (1.0 - closed * patFade));
      metal = 0.0;
      ao = mix(0.65, 1.0, smoothstep(0.0, 3.0, wc.y)) * ao;
      float eave = smoothstep(H - 0.9, H - 0.05, wc.y);
      ao *= 1.0 - 0.25 * eave;
      ao *= 1.0 - 0.3 * frameOnly * patFade;
      ao *= 1.0 - 0.45 * reveal * patFade;
      if (glassEff > 0.5 && closed < 0.5) matId = MAT_GLASS;

      // a few floodlit facades in village centres (hotels, church-like fronts): ~3 cd/m2 wash, strongest near the ground
      if (bigAlp && hash11(hA * 123.0) < 0.22) {
        float wash = (1.0 - smoothstep(1.0, min(H, 16.0), wc.y)) * (1.0 - glassEff) * night * 0.0033;
        if (wash > extraRad) { extraRad = wash; extraTint = wall / max(max(wall.r, max(wall.g, wall.b)), 0.05) * vec3(1.0, 0.82, 0.58); }
      }
      // night: lit windows (varying colour temperature / brightness)
      // shop sign light
      if (shopRow) {
        float signLit = rectMask(f, vec2(0.0, 0.80), vec2(1.0, 0.97), cfw) * night * patFade * step(0.5, hash13(wid + 12.0));
        extraRad = signLit * ${(NIGHT_EMIT.signCd*NIGHT_EMIT.candelaToRad).toFixed(4)};
        extraTint = mix(vec3(1.0, 0.62, 0.30), vec3(0.85, 0.92, 1.0), step(0.5, hash13(wid + 14.0)));
      }
    }

    // night emission: only window glass, in engine radiance units (lighting pass); seams where the wall coordinates
    // jump (triangle / tile borders, corners) carry no emission, so edges can never light up
    float seam = step(3.0 * fpm + 0.3, max(fw2.x, fw2.y));
    float emRad = night * ${(NIGHT_EMIT.windowCd*NIGHT_EMIT.candelaToRad).toFixed(4)} * emisMul * litEff * mix(${fl(NIGHT_EMIT.brightMean)}, bright, nf);
    vec3 farTint = office ? vec3(1.0, 0.58, 0.28) : mix(vec3(1.0, 0.43, 0.11), vec3(1.0, 0.52, 0.19), hB);
    vec3 emTint = mix(farTint, lamp, nf);
    emRad *= 1.0 - seam;
    if (extraRad > emRad) { emRad = extraRad * (1.0 - seam); emTint = extraTint; }
    emitRadiance(albedo, emissive, emTint, emRad);

    // ---- aviation obstruction lights (red) on tall buildings: every ~38 m along the top of the wall
    if (H > 45.0) {
      float spacing = 38.0;
      float off = hash11(hA * 311.0) * spacing;
      float u = wc.x - off;
      float gx = u - floor(u / spacing + 0.5) * spacing;
      float gy = wc.y - (H - 1.4);
      float rr = clamp(0.55 + dist * 0.0011, 0.55, 1.7);
      float d2 = length(vec2(gx, gy));
      float disc = 1.0 - smoothstep(rr * 0.6, rr, d2);
      float pulse = H > 110.0 ? (step(0.35, fract(u_time.x * 0.7 + hA * 5.0))) : (0.75 + 0.25 * sin(u_time.x * 2.0 + hA * 40.0));
      float on = disc * pulse * night;
      albedo = mix(albedo, vec3(1.0, 0.04, 0.02), on);
      emitRadiance(albedo, emissive, vec3(1.0, 0.04, 0.02), on * ${(NIGHT_EMIT.beaconCd*NIGHT_EMIT.candelaToRad).toFixed(4)});
      matId = on > 0.5 ? MAT_DEFAULT : matId;
    }
  }
#endif

  writeGBuffer(albedo, N, rough, metal, ao, emissive, matId);
  gl_FragDepth = logDepth(v_logz);
}
`;

export const BUILDING_SHADOW_VS = /* glsl */ `
layout(location = 0) in vec3 a_pos;
uniform mat4 u_shadowViewProj;
uniform vec3 u_tileOffset;
void main() {
  gl_Position = u_shadowViewProj * vec4(a_pos + u_tileOffset, 1.0);
}
`;

export const BUILDING_SHADOW_FS = /* glsl */ `
void main() {}
`;
