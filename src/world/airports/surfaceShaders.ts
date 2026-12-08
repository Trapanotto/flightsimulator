// GLSL ES 3.00 for airport pavement (runway / taxiway / apron, own asphalt + concrete material with markings) and
// paint decals (stand lines, runway holding position markings). `Program` prepends #version / precision.
//
// Pavement vertex attributes: pos (relative to the airport origin), uv = (s along, t across) in metres,
// params = (kind 0 runway / 1 taxiway / 2 apron, length, width, flags), idents = (num0, letter0, num1, letter1) for runways
// (taxiway: x = shoulder width).  flags: 1 concrete, 2 instrument runway, 4 large airport, 8 taxiway edge lines.

export const PAVE_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 a_pos;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_p;
layout(location = 4) in vec4 a_n;
uniform vec3 u_origin;     // airport origin relative to the camera
out vec3 v_rel;
out vec2 v_uv;
out vec4 v_p;
out vec4 v_n;
out float v_logz;
void main() {
  vec3 rel = u_origin + a_pos;
  v_rel = rel;
  v_uv = a_uv;
  v_p = a_p;
  v_n = a_n;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

/** 7-segment glyph helpers shared by the runway markings and the taxiway sign shader. */
export const GLYPH_LIB = /* glsl */ `
// 7-segment glyph table: bit0 a (top), 1 b (upper right), 2 c (lower right), 3 d (bottom), 4 e (lower left), 5 f (upper left), 6 g (middle)
// codes: 0-9 digits, 10 L, 11 C, 12 R (P + leg), 13 A, 14 E, 15 F, 16 H, 17 P, 18 U, 19 Y, 20 J
const int SEGS[21] = int[21](63, 6, 91, 79, 102, 109, 125, 7, 127, 111, 56, 57, 115, 119, 121, 113, 118, 115, 62, 110, 30);

float band(float x, float lo, float hi, float fw) {
  float e = max(fw, 0.015);
  return smoothstep(lo - e, lo + e, x) * (1.0 - smoothstep(hi - e, hi + e, x));
}

// Glyph in a box of size gs (m); p = position inside the box (m, y up), stroke thickness th (m).
float glyph(vec2 p, vec2 gs, int code, float th, float fw) {
  if (code < 0 || code > 20) return 0.0;
  if (p.x < -0.2 || p.x > gs.x + 0.2 || p.y < -0.2 || p.y > gs.y + 0.2) return 0.0;
  int m = SEGS[code];
  float r = 0.0;
  float hy = gs.y * 0.5;
  if ((m & 1) != 0)  r = max(r, band(p.x, 0.0, gs.x, fw) * band(p.y, gs.y - th, gs.y, fw));
  if ((m & 8) != 0)  r = max(r, band(p.x, 0.0, gs.x, fw) * band(p.y, 0.0, th, fw));
  if ((m & 64) != 0) r = max(r, band(p.x, 0.0, gs.x, fw) * band(p.y, hy - th * 0.5, hy + th * 0.5, fw));
  if ((m & 32) != 0) r = max(r, band(p.x, 0.0, th, fw) * band(p.y, hy, gs.y, fw));
  if ((m & 16) != 0) r = max(r, band(p.x, 0.0, th, fw) * band(p.y, 0.0, hy, fw));
  if ((m & 2) != 0)  r = max(r, band(p.x, gs.x - th, gs.x, fw) * band(p.y, hy, gs.y, fw));
  if ((m & 4) != 0)  r = max(r, band(p.x, gs.x - th, gs.x, fw) * band(p.y, 0.0, hy, fw));
  if (code == 12) {
    // diagonal leg of the R from the middle bar to the lower right corner
    vec2 a = vec2(gs.x * 0.3, hy), b = vec2(gs.x * 0.95, 0.0);
    vec2 ab = b - a;
    float t = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
    float d = length(p - (a + ab * t));
    r = max(r, 1.0 - smoothstep(th * 0.5 - fw, th * 0.5 + fw, d));
  }
  return r;
}
`;

export const PAVE_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_rel;
in vec2 v_uv;
in vec4 v_p;
in vec4 v_n;
in float v_logz;

${GLYPH_LIB}
// Runway number (two digits, 9 m high) and optional L / C / R letter, seen from the landing direction.
// d = distance along the landing direction from the threshold, tt = lateral position to the pilot's right.
float runwayIdent(float d, float tt, float num, float letter, float d0, float fw) {
  vec2 gs = vec2(4.2, 9.0);
  float gap = 1.5;
  float totalW = 2.0 * gs.x + gap;
  vec2 p = vec2(tt + totalW * 0.5, d - d0);
  int n = int(num + 0.5);
  int tens = n / 10;
  int ones = n - tens * 10;
  float r = 0.0;
  r = max(r, glyph(p, gs, tens, 1.1, fw));
  r = max(r, glyph(p - vec2(gs.x + gap, 0.0), gs, ones, 1.1, fw));
  int lt = int(letter + 0.5);
  if (lt > 0) {
    int code = lt == 1 ? 10 : (lt == 2 ? 11 : 12);
    r = max(r, glyph(p - vec2((totalW - gs.x) * 0.5, gs.y + 3.0), gs, code, 1.1, fw));
  }
  return r;
}

void main() {
  vec3 relw = v_rel;
  float dist = length(relw);
  vec2 fwv = fwidth(v_uv);
  float fw = max(fwv.x, fwv.y);
  int kind = int(v_p.x + 0.5);
  int fl = int(v_p.w + 0.5);
  bool conc = (fl & 1) != 0;
  bool instr = (fl & 2) != 0;
  bool large = (fl & 4) != 0;
  bool edgeLines = (fl & 8) != 0;
  float s = v_uv.x, t = v_uv.y;
  float nearK = 1.0 - smoothstep(120.0, 700.0, dist);
  float wet = clamp(u_season.w, 0.0, 1.0);

  // ---- base material --------------------------------------------------------------------------
  vec2 puv = v_uv;
  float W = v_p.z;
  float shoulderBand = 0.0;                              // 1 on the unmarked shoulder
  if (kind == 0) shoulderBand = smoothstep(W * 0.5 - 0.1, W * 0.5 + 0.1, abs(t)) ;
  else if (kind == 1) shoulderBand = smoothstep(W * 0.5 - 0.1, W * 0.5 + 0.1, abs(t));
  float lowF = vnoise(puv * 0.07 + 11.0);
  float midF = vnoise(puv * 0.45 + 3.0);
  vec3 base;
  float rough;
  if (conc) {
    vec2 cs = kind == 2 ? vec2(6.0, 6.0) : vec2(7.5, 6.0);
    vec2 cc = puv / cs;
    vec2 cf = fract(cc);
    float slab = hash12(floor(cc) + 7.7);
    vec2 jm = min(cf, 1.0 - cf) * cs;                    // distance to the nearest joint in metres
    float jfade = 1.0 - smoothstep(0.1, 0.5, fw / 0.06);
    float joint = (1.0 - smoothstep(0.015, 0.045, min(jm.x, jm.y))) * jfade;
    base = vec3(0.30, 0.30, 0.295) * mix(0.90, 1.08, slab) * mix(0.93, 1.07, lowF) * mix(0.96, 1.04, vnoise(puv * 1.3 + 17.0));
    base *= 1.0 - 0.45 * joint;
    base *= mix(1.0, 0.95 + 0.1 * midF, nearK);
    rough = 0.82;
  } else {
    base = vec3(0.115, 0.115, 0.118) * mix(0.85, 1.2, lowF) * mix(0.95, 1.05, midF);
    // repaired patches: slightly different tone, straight edges
    vec2 pc = floor(puv / vec2(13.0, 9.0));
    float ph = hash12(pc + 2.3);
    float patchOn = step(0.92, ph);
    base *= mix(1.0, mix(0.7, 1.45, hash12(pc + 9.1)), patchOn);
    // aggregate grain + cracks (nearK only)
    float grain = hash12(floor(puv * 9.0));
    base *= mix(1.0, 0.88 + 0.24 * grain, nearK * (1.0 - smoothstep(0.5, 1.5, fw * 9.0)));
    float cr = abs(vnoise(puv * 0.35 + 5.0) - 0.5);
    float crack = (1.0 - smoothstep(0.003, 0.012, cr)) * nearK;
    base *= 1.0 - 0.45 * crack;
    rough = 0.93;
  }
  // oil / fuel stains (apron, taxiway centre) and tyre tracks on taxiways
  float oilN = vnoise(puv * 0.16 + 31.0) * 0.65 + vnoise(puv * 0.55 + 7.0) * 0.35;
  float oil = smoothstep(0.62, 0.78, oilN);
  float oilK = kind == 2 ? 1.0 : (kind == 1 ? 0.5 * (1.0 - smoothstep(1.0, 6.0, abs(t))) : 0.0);
  oilK *= 0.3 + 0.7 * nearK;                              // stains average out from afar
  base *= 1.0 - 0.4 * oil * oilK;
  rough = mix(rough, 0.55, oil * oilK * 0.6);
  if (kind == 1) {
    float trk = 1.0 - smoothstep(0.35, 1.1, abs(abs(t) - 0.0));
    base *= 1.0 - 0.18 * trk * (0.4 + 0.6 * vnoise(vec2(s * 0.3, 1.0)));
  }
  if (shoulderBand > 0.0) base *= mix(1.0, conc ? 0.9 : 0.75, shoulderBand);

  float paint = 0.0;
  vec3 paintCol = vec3(0.70, 0.70, 0.68);
  float yellow = 0.0;

  if (kind == 0) {
    // ---- runway markings ------------------------------------------------------------------------
    float L = v_p.y;
    float inRw = band(s, 0.0, L, fw) * (1.0 - shoulderBand);
    float at = abs(t);
    // edge lines
    paint = max(paint, band(at, W * 0.5 - 1.3, W * 0.5 - 0.45, fw) * inRw);
    // centreline: 30 m dash / 20 m gap, 0.45 m wide, interrupted around the numbers
    float cw = large ? 0.45 : 0.3;
    float dashPh = fract((s - 12.0) / 50.0);
    float dash = band(dashPh, 0.0, 0.6, fw / 50.0);
    float numZone = 0.0;
    float rubber = 0.0;
    float bothEnds = 0.0;
    for (int e = 0; e < 2; e++) {
      float d = e == 0 ? s : L - s;
      float tt = e == 0 ? -t : t;
      float num = e == 0 ? v_n.x : v_n.z;
      float letter = e == 0 ? v_n.y : v_n.w;
      float dn = instr ? 48.0 : 14.0;
      numZone = max(numZone, band(d, dn - 4.0, dn + 25.0, 0.5));
      // threshold stripes (instrument runways): 30 m long, 1.8 m wide, 1.8 m gaps
      if (instr) {
        float ph = (abs(tt) - 1.8) / 3.6;
        float idx = floor(ph);
        float nSide = floor((W * 0.5 - 4.8) / 3.6) + 1.0;
        float inS = step(0.0, idx) * (1.0 - step(nSide, idx));
        float stripe = band(fract(ph) * 3.6, 0.0, 1.8, fw) * inS * band(d, 6.0, 36.0, fw);
        paint = max(paint, stripe * inRw);
      } else {
        paint = max(paint, band(d, 0.6, 2.4, fw) * band(abs(tt), 0.0, W * 0.5 - 2.0, fw) * inRw);
      }
      // numbers
      paint = max(paint, runwayIdent(d, tt, num, letter, dn, fw) * inRw);
      // aiming point + touchdown zone marks (instrument runways, aiming point also on longer visual runways)
      float aimD = L >= 2400.0 ? 400.0 : (L >= 1200.0 ? 300.0 : 250.0);
      float aimL = L >= 2400.0 ? 60.0 : 45.0;
      float tIn = clamp(W * 0.15, 4.0, 9.5);
      float tOut = tIn + clamp(W * 0.1, 3.0, 6.0);
      if (L >= 900.0) {
        float aim = band(d, aimD, aimD + aimL, fw) * band(abs(tt), tIn, tOut, fw);
        paint = max(paint, aim * inRw * (L >= 1200.0 ? 1.0 : 0.0));
      }
      if (instr) {
        float nPairs = L >= 2400.0 ? 6.0 : (L >= 1500.0 ? 4.0 : 3.0);
        for (int k = 1; k <= 6; k++) {
          float fk = float(k);
          float dk = 150.0 * fk;
          if (fk <= nPairs && abs(dk - aimD) > 90.0 && dk + 22.5 < L * 0.5) {
            float nb = fk < 1.5 ? 3.0 : (fk < 3.5 ? 2.0 : 1.0);
            float lat = abs(tt) - tIn;
            float bi = floor(lat / 3.3);
            float inB = step(0.0, lat) * step(bi, nb - 1.0);
            float bar = band(fract(lat / 3.3) * 3.3, 0.0, 1.8, fw) * inB * band(d, dk, dk + 22.5, fw);
            paint = max(paint, bar * inRw);
          }
        }
        // rubber deposits in the wheel tracks of the touchdown zone
        float track = band(abs(tt), 2.0, 8.5, 0.6) * (1.0 - band(abs(tt), 4.8, 5.4, 0.3) * 0.6);
        float zone = smoothstep(120.0, 190.0, d) * (1.0 - smoothstep(560.0, 700.0, d));
        float rn = 0.45 + 0.55 * vnoise(vec2(d * 0.25 + float(e) * 17.0, tt * 1.7));
        rubber = max(rubber, clamp(zone, 0.0, 1.0) * track * rn * inRw);
      }
      bothEnds += 1.0;
    }
    float cl = band(abs(t), 0.0, cw * 0.5, fw) * dash * band(s, 12.0, L - 12.0, fw) * (1.0 - numZone) * inRw;
    paint = max(paint, cl);
    base *= 1.0 - 0.55 * rubber * mix(0.5, 1.0, nearK);
    rough = mix(rough, 0.8, rubber * 0.5);
  } else if (kind == 1) {
    // ---- taxiway markings: yellow centreline (+ edge lines on large airports) -------------------------
    float at = abs(t);
    float cl = band(at, 0.0, 0.075, fw);
    float inT = 1.0 - shoulderBand;
    float edge = edgeLines ? band(at, W * 0.5 - 0.5, W * 0.5 - 0.3, fw) : 0.0;
    float endFade = band(s, 0.5, v_p.y - 0.5, fw);
    yellow = max(cl, edge) * inT * endFade;
    paint = yellow;
    paintCol = vec3(0.68, 0.46, 0.02);
  }

  // paint wear
  float wearN = vnoise(puv * 0.9 + 21.0);
  float chip = 1.0 - 0.1 * smoothstep(0.7, 0.95, vnoise(puv * 2.3 + 5.0)) * nearK;
  float pk = clamp(paint, 0.0, 1.0) * chip * (0.94 + 0.06 * wearN);
  vec3 albedo = mix(base, paintCol, pk);
  rough = mix(rough, 0.72, pk);
  // wet surfaces: darker + a bit smoother, never mirror like
  albedo *= 1.0 - 0.22 * wet;
  rough = mix(rough, 0.42, wet * 0.65);
  float ao = 1.0;

  writeGBuffer(albedo, vec3(0.0, 1.0, 0.0), rough, 0.0, ao, 0.0, MAT_DEFAULT);
  // the pavement sits only centimetres above the terrain: bias towards the camera, runway > taxiway > apron
  float bk = kind == 0 ? 0.9985 : (kind == 1 ? 0.9988 : 0.999);
  float bo = kind == 0 ? 0.5 : (kind == 1 ? 0.35 : 0.2);
  gl_FragDepth = logDepth(max(v_logz * bk - bo, 1.0));
}`;

/** Flat paint decals: position, colour, quad uv. */
export const DECAL_VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 a_pos;
layout(location = 3) in vec3 a_col;
layout(location = 2) in vec2 a_uv;
uniform vec3 u_origin;
out vec3 v_rel;
out vec3 v_col;
out vec2 v_uv;
out float v_logz;
void main() {
  vec3 rel = u_origin + a_pos;
  v_rel = rel;
  v_col = a_col;
  v_uv = a_uv;
  gl_Position = u_viewProj * vec4(applyCurvature(rel), 1.0);
  v_logz = logDepthVarying(gl_Position);
}`;

export const DECAL_FS = /* glsl */ `
#include <frame>
#include <gbuffer>
#include <noise>
in vec3 v_rel;
in vec3 v_col;
in vec2 v_uv;
in float v_logz;
void main() {
  vec2 wp = v_rel.xz + u_camPos.xz;
  float wear = 0.94 + 0.06 * vnoise(wp * 0.7 + 3.0);
  vec3 albedo = v_col * wear;
  writeGBuffer(albedo, vec3(0.0, 1.0, 0.0), 0.75, 0.0, 1.0, 0.0, MAT_DEFAULT);
  gl_FragDepth = logDepth(max(v_logz * 0.9975 - 0.8, 1.0));
}`;
