// GLSL ES 3.00 for instanced airport structures (terminal, hangar, tower, jet bridge, tank, vehicle, sign ...) and
// parked aircraft. Template mesh: pos, normal, (part, slope). Instance: i_pos = (x, y, z, heading) relative to the
// airport origin, i_size = (sx, sy, sz, type), i_col = (rgb, seed). See templates.ts / buildGeo.ts / layout.ts.
import { GLYPH_LIB } from './surfaceShaders';
import { NIGHT_EMIT, EMIT_GAIN } from '../buildings/shaders';

const cdRad = (cd: number) => (cd * NIGHT_EMIT.candelaToRad).toFixed(4);
/** Night emission in engine radiance units (cd/m2 * 1.1e-3), written through the 8-bit emissive channel (see buildings/shaders.ts). */
const EMIT_GLSL = /* glsl */ `
const float EMIT_GAIN = ${EMIT_GAIN.toFixed(3)};
const float EMIT_CODE = ${NIGHT_EMIT.emissiveCode.toFixed(6)};
void emitRadiance(inout vec3 albedo, inout float emissive, vec3 tint, float rad) {
  if (rad > 0.0005) {
    albedo = tint * min(rad / EMIT_GAIN, 1.0);
    emissive = EMIT_CODE;
  }
}
`;

const STRUCT_TRANSFORM = /* glsl */ `
layout(location = 0) in vec3 a_pos;
layout(location = 1) in vec3 a_nrm;
layout(location = 2) in vec2 a_part;
layout(location = 4) in vec4 i_pos;
layout(location = 5) in vec4 i_size;
layout(location = 6) in vec4 i_col;
uniform vec3 u_origin;
const float EAVE = 0.72;
void transformInstance(out vec3 rel, out vec3 wn, out vec3 loc, out vec3 ln) {
  loc = a_pos * i_size.xyz;
  ln = a_nrm;
  if (abs(a_part.y) > 0.5) ln = normalize(vec3(a_part.y * (1.0 - EAVE) * i_size.y, 0.5 * i_size.x, 0.0));
  float c = cos(i_pos.w), s = sin(i_pos.w);
  vec3 w = vec3(loc.x * c - loc.z * s, loc.y, loc.x * s + loc.z * c);
  wn = vec3(ln.x * c - ln.z * s, ln.y, ln.x * s + ln.z * c);
  rel = u_origin + i_pos.xyz + w;
}
`;

export const STRUCT_VS = /* glsl */ `
#include <frame>
${STRUCT_TRANSFORM}
out vec3 v_rel;
out vec3 v_nrm;
out vec3 v_loc;
out vec3 v_lnrm;
out vec4 v_size;
out vec4 v_col;
out float v_part;
out float v_logz;
void main() {
  vec3 rel, wn, loc, ln;
  transformInstance(rel, wn, loc, ln);
  v_rel = rel;
  v_nrm = wn;
  v_loc = loc;
  v_lnrm = ln;
  v_size = i_size;
  v_col = i_col;
  v_part = a_part.x;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

export const STRUCT_SHADOW_VS = /* glsl */ `
${STRUCT_TRANSFORM}
uniform mat4 u_shadowViewProj;
void main() {
  vec3 rel, wn, loc, ln;
  transformInstance(rel, wn, loc, ln);
  gl_Position = u_shadowViewProj * vec4(rel, 1.0);
}`;

export const STRUCT_SHADOW_FS = /* glsl */ `
void main() {}
`;

export const STRUCT_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_rel;
in vec3 v_nrm;
in vec3 v_loc;
in vec3 v_lnrm;
in vec4 v_size;
in vec4 v_col;
in float v_part;
in float v_logz;

${GLYPH_LIB}
${EMIT_GLSL}

float sat(float x) { return clamp(x, 0.0, 1.0); }

void main() {
  float dist = length(v_rel);
  vec3 N = normalize(v_nrm);
  vec3 ln = normalize(v_lnrm);
  int ty = int(v_size.w + 0.5);
  float H = v_size.y;
  float seed = v_col.a;
  float night = 1.0 - smoothstep(0.02, 0.22, u_sunColor.w);
  vec3 rv = vec3(ln.z, 0.0, -ln.x);                 // right-hand direction of a viewer in front of a vertical face
  float u = dot(v_loc, rv);
  float yy = v_loc.y;
  vec2 fw2 = fwidth(vec2(u, yy));
  bool roof = ln.y > 0.4;
  bool under = ln.y < -0.5;
  vec3 albedo = v_col.rgb;
  float rough = 0.8;
  float metal = 0.0;
  float ao = 1.0;
  float emissive = 0.0;
  float emRad = 0.0;
  vec3 emTint = vec3(1.0);
  float matId = MAT_DEFAULT;
  float nearK = 1.0 - smoothstep(60.0, 500.0, dist);

  if (ty == 0) {
    // ---------------------------------------------------------- glass terminal / pier
    if (roof) {
      albedo = vec3(0.30, 0.31, 0.31) * (0.9 + 0.2 * vnoise(v_loc.xz * 0.3));
      float strip = smoothstep(0.30, 0.34, fract(v_loc.z / 9.0)) * (1.0 - smoothstep(0.46, 0.5, fract(v_loc.z / 9.0)));
      albedo = mix(albedo, vec3(0.05, 0.08, 0.1), strip * 0.8);
      rough = 0.6;
    } else if (under) {
      albedo = vec3(0.1);
      ao = 0.4;
    } else {
      float paneW = 1.8, floorH = 4.2;
      vec2 cf = vec2(u / paneW, yy / floorH);
      vec2 f = fract(cf);
      vec2 cfw = fw2 / vec2(paneW, floorH);
      float fade = 1.0 - smoothstep(0.18, 0.55, max(cfw.x, cfw.y));
      vec2 jm = min(f, 1.0 - f) * vec2(paneW, floorH);
      float mull = 1.0 - smoothstep(0.03, 0.07, jm.x);
      float trans = 1.0 - smoothstep(0.08, 0.16, jm.y);
      float frameM = max(mull, trans);
      float fascia = smoothstep(H - 1.5, H - 1.45, yy);
      float plinth = 1.0 - smoothstep(0.45, 0.5, yy);
      float solid = max(fascia, plinth);
      vec2 pid = floor(cf);
      float pv = hash12(pid + seed * 50.0);
      vec3 glassC = mix(vec3(0.02, 0.05, 0.07), vec3(0.05, 0.07, 0.08), pv) * (0.8 + 0.6 * smoothstep(0.0, H, yy));
      float glassAvg = 0.85 * (1.0 - solid);
      float glassPat = (1.0 - frameM * fade) * (1.0 - solid);
      float gEff = mix(glassAvg, glassPat, fade);
      albedo = mix(vec3(0.32, 0.33, 0.34), glassC, gEff);
      albedo = mix(albedo, vec3(0.5), solid);
      rough = mix(0.5, 0.06, gEff);
      metal = 0.25 * (1.0 - gEff);
      ao = mix(0.7, 1.0, smoothstep(0.0, 1.5, yy));
      if (gEff > 0.5) matId = MAT_GLASS;
      // night: interior lit, panes vary in brightness / colour
      float rowId = floor(cf.y);
      // night: dark facade, only part of the panes / floors are lit from inside (no self-glowing walls)
      float lit = step(hash13(vec3(pid, seed * 77.0)), 0.45);
      float floorOn = step(hash11(rowId * 7.0 + seed * 100.0), 0.8);
      float litEff = mix(glassAvg * 0.36, lit * floorOn * glassPat, fade);
      vec3 lamp = mix(vec3(1.0, 0.64, 0.38), vec3(0.85, 0.92, 1.0), hash12(pid * 1.7 + seed * 9.0));
      float pb = 0.35 + 1.3 * pv * pv;
      emRad = night * litEff * ${cdRad(NIGHT_EMIT.windowCd * 1.5)} * mix(${NIGHT_EMIT.brightMean}, pb, fade);
      emTint = mix(vec3(1.0, 0.60, 0.32), lamp, fade);
    }
  } else if (ty == 1) {
    // ---------------------------------------------------------- hangar (corrugated metal, big front door)
    float eave = H * 0.72;
    vec3 skin = v_col.rgb * mix(0.8, 1.15, hash11(seed * 40.0 + 1.0));
    if (roof) {
      float rb = fract(v_loc.z / 0.65);
      float rf = 1.0 - smoothstep(0.1, 0.4, fw2.x / 0.65);
      albedo = vec3(0.34, 0.35, 0.36) * mix(0.95, 1.0 - 0.18 * (1.0 - smoothstep(0.0, 0.08, min(rb, 1.0 - rb))), rf);
      albedo *= 0.9 + 0.2 * vnoise(v_loc.xz * 0.15 + seed * 20.0);
      rough = 0.45;
      metal = 0.4;
    } else if (under) {
      albedo = vec3(0.12);
      ao = 0.4;
    } else {
      float rib = fract(u / 0.28);
      float ribF = 1.0 - smoothstep(0.1, 0.4, fw2.x / 0.28);
      albedo = skin * mix(0.95, 0.9 + 0.1 * smoothstep(0.0, 0.5, abs(rib - 0.5) * 2.0), ribF);
      rough = 0.55;
      metal = 0.3;
      if (ln.z < -0.7) {
        float dw = v_size.x * 0.42;
        float inDoor = (1.0 - smoothstep(dw - 0.05, dw + 0.05, abs(u))) * (1.0 - smoothstep(eave * 0.88 - 0.05, eave * 0.88 + 0.05, yy));
        float sm = min(fract(yy / 1.4), 1.0 - fract(yy / 1.4)) * 1.4;
        float seam = 1.0 - smoothstep(0.0, 0.06, sm);
        float post = 1.0 - smoothstep(0.0, 0.08, abs(abs(u) - dw * 0.5) - 0.0) ;
        vec3 doorC = skin * 0.55 * (1.0 - 0.45 * seam);
        doorC = mix(doorC, doorC * 0.8, post * 0.4);
        albedo = mix(albedo, doorC, inDoor);
        float hood = (1.0 - smoothstep(dw + 0.05, dw + 0.4, abs(u))) * smoothstep(eave * 0.88 + 0.02, eave * 0.88 + 0.3, yy) * (1.0 - smoothstep(eave * 0.88 + 0.5, eave * 0.88 + 0.9, yy));
        albedo = mix(albedo, vec3(0.08, 0.1, 0.14), hood * 0.8);
      } else if (abs(ln.x) > 0.7 && H > 7.0) {
        float wc = u / 6.0;
        vec2 wf = vec2(fract(wc), (yy - 3.0) / 1.3);
        float wm = band(wf.x, 0.2, 0.8, fw2.x / 6.0) * band(wf.y, 0.0, 1.0, fw2.y / 1.3);
        albedo = mix(albedo, vec3(0.02, 0.03, 0.04), wm * (1.0 - smoothstep(0.1, 0.4, fw2.x / 6.0)));
        emRad = night * wm * step(0.5, hash12(vec2(floor(wc), seed * 30.0))) * ${cdRad(NIGHT_EMIT.windowCd * 0.8)};
        emTint = vec3(1.0, 0.64, 0.38);
      }
      albedo = mix(albedo, vec3(0.22, 0.22, 0.21), 1.0 - smoothstep(0.7, 0.95, yy));
      albedo *= 0.8 + 0.2 * smoothstep(0.0, 3.0, yy);
      ao = mix(0.6, 1.0, smoothstep(0.0, 2.0, yy));
    }
  } else if (ty == 2 || ty == 7) {
    // ---------------------------------------------------------- concrete shaft / office hall with ribbon windows
    vec3 wall = v_col.rgb * (0.9 + 0.2 * vnoise(vec2(u * 0.5, yy * 0.4) + seed * 30.0));
    if (roof) {
      albedo = vec3(0.26, 0.26, 0.25) * (0.9 + 0.2 * hash12(floor(v_loc.xz * 5.0)));
      rough = 0.9;
    } else if (under) {
      albedo = vec3(0.15);
      ao = 0.4;
    } else {
      albedo = wall;
      rough = 0.9;
      float flo = ty == 7 ? 3.6 : 3.4;
      float bayW = ty == 7 ? 3.0 : 2.0;
      vec2 wf = vec2(u / bayW, yy / flo);
      vec2 f = fract(wf);
      vec2 cfw = fw2 / vec2(bayW, flo);
      float fade = 1.0 - smoothstep(0.18, 0.55, max(cfw.x, cfw.y));
      float on = (yy > 2.0 && yy < H - 0.8 && (ty == 7 || v_size.x > 5.0)) ? 1.0 : 0.0;
      vec2 lo = ty == 7 ? vec2(0.0, 0.3) : vec2(0.2, 0.35);
      vec2 hi = ty == 7 ? vec2(1.0, 0.75) : vec2(0.8, 0.65);
      float win = band(f.x, lo.x, hi.x, cfw.x) * band(f.y, lo.y, hi.y, cfw.y) * on;
      float avg = (hi.x - lo.x) * (hi.y - lo.y) * on;
      float g = mix(avg, win, fade);
      albedo = mix(albedo, vec3(0.025, 0.035, 0.045), g);
      rough = mix(rough, 0.1, g);
      if (g > 0.5) matId = MAT_GLASS;
      float lit = step(hash13(vec3(floor(wf), seed * 60.0)), 0.35);
      float litEff = mix(avg * 0.3, win * lit, fade);
      emRad = night * litEff * ${cdRad(NIGHT_EMIT.windowCd)} * mix(${NIGHT_EMIT.brightMean}, 1.0, fade);
      emTint = vec3(1.0, 0.64, 0.38);
      albedo *= 0.75 + 0.25 * smoothstep(0.0, 2.5, yy);
      ao = mix(0.6, 1.0, smoothstep(0.0, 2.0, yy));
    }
  } else if (ty == 3) {
    // ---------------------------------------------------------- jet bridge
    albedo = vec3(0.58, 0.60, 0.61);
    rough = 0.45;
    metal = 0.3;
    if (under) { albedo *= 0.35; ao = 0.5; }
    else if (!roof) {
      float wy = band(yy, 0.9, 1.9, fw2.y);
      float seg = 1.0 - smoothstep(0.0, 0.04, abs(fract(v_loc.z / 1.6) - 0.5) - 0.46);
      albedo = mix(albedo, vec3(0.03, 0.045, 0.06), wy * 0.9);
      albedo *= 1.0 - 0.15 * seg;
      matId = wy > 0.5 ? MAT_GLASS : MAT_DEFAULT;
      albedo = mix(albedo, vec3(0.5, 0.05, 0.04), (1.0 - smoothstep(0.05, 0.1, yy)) * 0.0);
    }
  } else if (ty == 4) {
    // ---------------------------------------------------------- tank
    float seam = 1.0 - smoothstep(0.0, 0.05, min(fract(yy / 2.4), 1.0 - fract(yy / 2.4)) * 2.4);
    float ringF = 1.0 - smoothstep(0.1, 0.4, fw2.y / 2.4);
    albedo = v_col.rgb * (1.0 - 0.18 * seam * ringF);
    if (roof) { albedo = v_col.rgb * 0.75 * (0.9 + 0.2 * vnoise(v_loc.xz * 0.5)); }
    albedo *= 0.85 + 0.15 * vnoise(vec2(u * 0.6, yy * 0.05) + seed * 10.0);
    albedo = mix(albedo, albedo * 0.55, 1.0 - smoothstep(0.0, 1.2, yy));
    rough = 0.55;
    metal = 0.25;
  } else if (ty == 5) {
    // ---------------------------------------------------------- vehicle body
    float lowK = 1.0 - smoothstep(0.35, 0.5, yy);
    albedo = mix(v_col.rgb, vec3(0.03), lowK * 0.8);
    if (roof) albedo = v_col.rgb * 0.9;
    rough = 0.5;
    metal = 0.2;
    matId = MAT_DEFAULT;
  } else if (ty == 6) {
    // ---------------------------------------------------------- glazed cab (tower cab, vehicle cabins)
    if (roof) {
      albedo = v_col.rgb;
      rough = 0.6;
    } else if (under) {
      albedo = vec3(0.12);
    } else {
      float sp = clamp(v_size.x * 0.25, 0.6, 2.8);
      float cu = u / sp;
      float mu = min(fract(cu), 1.0 - fract(cu)) * sp;
      float fadeC = 1.0 - smoothstep(0.1, 0.5, fw2.x / sp);
      float mullion = (1.0 - smoothstep(0.03, 0.08, mu)) * fadeC;
      float edge = max(1.0 - smoothstep(0.05, 0.15, yy), smoothstep(H - 0.2, H - 0.1, yy));
      float fr = max(mullion, edge);
      vec3 glassC = vec3(0.02, 0.05, 0.045) * (0.8 + 0.5 * hash12(vec2(floor(cu), seed * 20.0)));
      albedo = mix(glassC, vec3(0.2), fr);
      rough = mix(0.05, 0.5, fr);
      if (fr < 0.5) matId = MAT_GLASS;
      float lit = step(0.35, hash12(vec2(floor(cu), seed * 99.0)));
      if (v_size.x > 8.0) {
        emRad = (1.0 - fr) * night * lit * ${cdRad(NIGHT_EMIT.windowCd * 1.2)};
        emTint = vec3(1.0, 0.70, 0.45);
      }
    }
  } else if (ty == 8) {
    // ---------------------------------------------------------- taxiway sign (red / white hold signs, yellow on black location signs)
    int sd = int(seed + 0.5);
    bool dash = (sd & (1 << 20)) != 0;
    bool locSign = (sd & (1 << 21)) != 0;
    bool dirSign = (sd & (1 << 22)) != 0;
    float w = v_size.x;
    vec3 bg = v_col.rgb;
    vec3 fg = locSign ? vec3(0.78, 0.52, 0.02) : (dirSign ? vec3(0.02) : vec3(0.8, 0.8, 0.78));
    albedo = vec3(0.18);
    rough = 0.5;
    if (ln.z < -0.7) {
      int c0 = sd & 31, c1 = (sd >> 5) & 31, c2 = (sd >> 10) & 31, c3 = (sd >> 15) & 31;
      int cnt = (c0 != 31 ? 1 : 0) + (c1 != 31 ? 1 : 0) + (c2 != 31 ? 1 : 0) + (c3 != 31 ? 1 : 0);
      int cells = dash ? 5 : cnt;
      float gh = H * 0.62;
      float gw = gh * 0.52;
      float cell = gw * 1.35;
      float total = float(cells) * cell;
      float px = u + total * 0.5;
      int idx = int(floor(px / cell));
      float lx = px - float(idx) * cell - (cell - gw) * 0.5;
      float ly = yy - (H - gh) * 0.5;
      float gm = 0.0;
      if (px >= 0.0 && idx >= 0 && idx < cells) {
        int code = 31;
        if (dash) { code = idx == 0 ? c0 : (idx == 1 ? c1 : (idx == 2 ? 99 : (idx == 3 ? c2 : c3))); }
        else code = idx == 0 ? c0 : (idx == 1 ? c1 : (idx == 2 ? c2 : c3));
        if (code == 99) gm = band(lx, gw * 0.15, gw * 0.85, 0.01) * band(ly, gh * 0.5 - gh * 0.06, gh * 0.5 + gh * 0.06, 0.01);
        else gm = glyph(vec2(lx, ly), vec2(gw, gh), code, gh * 0.17, max(fw2.x, 0.004));
      }
      float border = 1.0 - band(abs(u), 0.0, w * 0.5 - 0.05, 0.01) * band(yy, 0.05, H - 0.05, 0.01);
      vec3 borderC = locSign ? vec3(0.78, 0.52, 0.02) : (dirSign ? vec3(0.02) : vec3(0.8, 0.8, 0.78));
      albedo = mix(bg, borderC, border);
      albedo = mix(albedo, fg, gm);
      rough = 0.4;
      // internally lit sign panel (~70 cd/m2): legend brightest, the panel a little dimmer
      emRad = night * (gm + border * 0.6 + (1.0 - gm) * 0.45) * ${cdRad(NIGHT_EMIT.signCd * 0.8)};
      emTint = albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.05);
    }
  } else {
    // ---------------------------------------------------------- mast / poles / misc metal
    albedo = v_col.rgb * (0.9 + 0.2 * vnoise(vec2(yy * 0.5, u) + seed));
    rough = 0.5;
    metal = 0.6;
  }

  emitRadiance(albedo, emissive, emTint, emRad);
  writeGBuffer(albedo, N, rough, metal, ao, emissive, matId);
  gl_FragDepth = logDepth(v_logz);
}`;

/** Parked aircraft: parts 0 fuselage, 1 fin, 2 engine, 3 wing / stabiliser, 4 gear. u_kind 0 = airliner, 1 = light aircraft. */
export const PLANE_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_rel;
in vec3 v_nrm;
in vec3 v_loc;
in vec3 v_lnrm;
in vec4 v_size;
in vec4 v_col;
in float v_part;
in float v_logz;
uniform float u_kind;
${GLYPH_LIB}
void main() {
  vec3 N = normalize(v_nrm);
  float L = v_size.x;
  vec3 q = v_loc / L;                                  // normalised model coordinates (length 1, nose at -z)
  vec2 fq = fwidth(vec2(q.z, q.y));
  int part = int(v_part + 0.5);
  vec3 white = vec3(0.62, 0.62, 0.60);
  vec3 tail = v_col.rgb;
  vec3 albedo = white;
  float rough = 0.32;
  float metal = 0.0;
  float ao = 1.0;
  float emissive = 0.0;
  bool light = u_kind > 0.5;
  float Yc = light ? 0.15 : 0.10;
  float R = light ? 0.075 : 0.056;
  if (part == 0) {
    float belly = 1.0 - smoothstep(Yc - R * 0.45, Yc - R * 0.25, q.y);
    albedo = mix(white, vec3(0.3, 0.3, 0.3), belly);
    float stripe = band(q.y, Yc - 0.004, Yc + 0.002, fq.y * 1.5);
    albedo = mix(albedo, tail, stripe * (light ? 1.0 : 0.9));
    // tail cone in the airline colour
    albedo = mix(albedo, tail, smoothstep(0.36, 0.38, q.z) * (light ? 0.0 : 1.0));
    // windows (row of small dark dashes) and cockpit
    float wy = band(q.y, Yc + 0.005, Yc + 0.017, fq.y * 1.5);
    float wz = light ? band(q.z, -0.3, 0.05, fq.x) : band(q.z, -0.38, 0.22, fq.x);
    float dots = light ? 1.0 : mix(0.6, step(0.5, fract(q.z / 0.0125)), 1.0 - smoothstep(0.004, 0.012, fq.x));
    albedo = mix(albedo, vec3(0.02, 0.03, 0.04), wy * wz * dots * (abs(N.x) > 0.5 ? 1.0 : 0.0));
    float cock = band(q.z, light ? -0.4 : -0.455, light ? -0.3 : -0.405, fq.x) * band(q.y, Yc + 0.012, Yc + 0.03, fq.y);
    albedo = mix(albedo, vec3(0.02, 0.03, 0.04), cock * (N.y > 0.7 ? 0.0 : 1.0));
    if (light) {
      float cab = band(q.z, -0.3, 0.1, fq.x) * band(q.y, Yc + 0.015, Yc + 0.07, fq.y) * (abs(N.x) > 0.4 ? 1.0 : 0.0);
      albedo = mix(albedo, vec3(0.02, 0.03, 0.04), cab);
    }
  } else if (part == 1) {
    albedo = tail;
  } else if (part == 2) {
    albedo = vec3(0.42, 0.43, 0.44);
    float inlet = 1.0 - smoothstep(-0.075, -0.06, q.z);
    albedo = mix(albedo, vec3(0.04), inlet * (light ? 0.0 : 1.0));
    if (light) albedo = vec3(0.04);
    metal = 0.5;
  } else if (part == 3) {
    albedo = N.y > 0.0 ? white * 0.95 : vec3(0.42);
    if (light && abs(q.x) > 0.6) albedo = mix(albedo, tail, 0.8);
  } else {
    albedo = vec3(0.07);
    rough = 0.8;
  }
  writeGBuffer(albedo, N, rough, metal, ao, emissive, MAT_AIRCRAFT);
  gl_FragDepth = logDepth(v_logz);
}`;
