import type { AircraftId } from '../core/contracts.ts'
import { atmosphereGLSL } from '../render/atmosphere.ts'
import { MAT, PARTS } from './layout.ts'

const materials = Object.entries(MAT)
  .map(([k, v]) => `#define M_${k.toUpperCase()} ${v}\n`)
  .join('')

const poseGLSL = `
uniform vec4 uPartQ[${PARTS}];
uniform vec4 uPartT[${PARTS}]; // w = scale, 0 hides the part
uniform vec4 uShadowMap[3];    // body to shadow map
vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 pose(vec3 p, int part) { return turn(uPartQ[part], p * uPartT[part].w) + uPartT[part].xyz; }
vec3 toMap(vec3 p) { vec4 h = vec4(p, 1.0); return vec3(dot(uShadowMap[0], h), dot(uShadowMap[1], h), dot(uShadowMap[2], h)); }
`

// Signed distance to the window edges on the fuselage skin, negative = glass.
const shapeGLSL = `
float half2(vec2 p, vec2 a, vec2 b) { vec2 d = normalize(b - a); p -= a; return p.x * d.y - p.y * d.x; }
float smax(float a, float b) { float h = max(0.045 - abs(a - b), 0.0) / 0.045; return max(a, b) + h * h * 0.01125; }
// Rounded convex quad, corners clockwise seen with z to the right and y up.
float pane(vec2 p, vec2 a, vec2 b, vec2 c, vec2 d) {
  return -min(-smax(smax(half2(p, b, a), half2(p, c, b)), smax(half2(p, d, c), half2(p, a, d))), 9.0);
}
`
const windows: Record<AircraftId, string> = {
  trainer: `
float glassD(vec3 p) {
  if (p.z < -1.1 || p.z > 2.05 || p.y < 0.35) return 1.0;
  vec2 s = p.zy;
  float front = smax(smax(0.472 - p.y, half2(s, vec2(-0.72, 0.5), vec2(-0.36, 0.95))), p.y - 0.965);
  float door = pane(s, vec2(-0.58, 0.44), vec2(-0.25, 0.87), vec2(0.46, 0.87), vec2(0.46, 0.4));
  float side = pane(s, vec2(0.55, 0.41), vec2(0.55, 0.87), vec2(1.1, 0.82), vec2(1.16, 0.45));
  float rear = smax(smax(1.27 - p.z + (p.y - 0.8) * 0.35, 0.51 - p.y), p.z - 1.86);
  return min(min(front, rear), min(door, side));
}`,
  aero: `
float glassD(vec3 p) {
  if (p.z < -0.2 || p.z > 2.25 || p.y < 0.3) return 1.0;
  float sill = 0.44 + 0.03 * p.z;
  float front = smax(smax(sill - p.y, 0.0 - p.z), p.z - 0.4 - (p.y - 0.5) * 0.2);
  float main = smax(smax(sill - p.y, 0.445 + (p.y - 0.5) * 0.2 - p.z), p.z - 2.06);
  return min(front, main);
}`,
  jet: `
float glassD(vec3 p) {
  if (p.z > 3.0 || p.z < -6.5 || p.y < 0.2) return 1.0;
  vec2 s = p.zy;
  float a = abs(p.x);
  if (p.z < -4.6) {
    float front = smax(smax(half2(s, vec2(-6.5, 0.545), vec2(-5.6, 0.615)) , half2(s, vec2(-5.98, 0.5), vec2(-5.62, 1.0))), smax(0.018 - a, half2(vec2(a, p.z), vec2(0.0, -5.72), vec2(0.6, -5.55)) * -1.0));
    float side = pane(s, vec2(-5.88, 0.56), vec2(-5.57, 0.93), vec2(-5.28, 0.9), vec2(-5.02, 0.57));
    return min(front, side);
  }
  float z = p.z + 0.65;
  float c = clamp(round(z / 0.86), -3.0, 3.0);
  vec2 q = abs(vec2(z - c * 0.86, p.y - 0.52)) - vec2(0.055, 0.095);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.095;
}`,
}

export const bodyVS =
  atmosphereGLSL +
  poseGLSL +
  `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aNrm;
layout(location = 2) in uvec4 aTag;
uniform vec4 uRot;
uniform vec3 uPos;
uniform float uInside;
out vec3 vP;
out vec3 vL;
out vec3 vN;
out vec3 vRel;
out vec3 vMap;
out float vAo;
flat out int vMat;
void main() {
  int part = int(aTag.y);
  vP = aPos;
  vL = aNrm.xyz;
  vMat = int(aTag.x);
  vAo = aNrm.w;
  vec3 p = pose(aPos, part);
  vec3 n = turn(uPartQ[part], aNrm.xyz);
  vMap = toMap(p + n * 0.012);
#ifdef DEPTH
  gl_Position = vec4(toMap(p) * 2.0 - 1.0, 1.0);
#else
  vN = turn(uRot, n);
  vRel = curve(uPos + turn(uRot, p));
  gl_Position = uViewProj * vec4(vRel, 1.0);
  // The cockpit has its own near plane; the caller maps it to the front of the depth range.
  if (uInside > 0.5) gl_Position.z = (gl_Position.w * 60.05 - 6.0) / 59.95;
#endif
}`

export const depthFS = (id: AircraftId) =>
  shapeGLSL +
  windows[id] +
  `
in vec3 vP;
flat in int vMat;
void main() {
#ifdef WINDOWS
  if (vMat == 0 && glassD(vP) < 0.0) discard;
#endif
}`

const liveries: Record<AircraftId, string> = {
  trainer: `
void livery(vec3 p, vec3 n, inout vec3 c) {
  float side = p.x < 0.0 ? -1.0 : 1.0;
  if (vMat == M_SKIN) {
    float t = clamp((p.z + 2.2) / 7.4, 0.0, 1.0);
    float y = mix(-0.16, 0.34, t * t);
    c = mix(c, RED, fill(p.y - y));
    c = mix(c, GREY, fill(abs(p.y - y - 0.045) - 0.012));
    c = mix(c, RED, fill(abs(p.y - y - 0.095) - 0.018 * (1.0 - t)));
    c = mix(c, GREY, text(vec2(-side * (p.z - 3.02), p.y - y - 0.21 ), 0.17) * step(0.35, abs(n.x)));
    // Cowling: cooling inlets either side of the spinner and the lower scoop.
    vec2 q = vec2(abs(p.x), p.y - 0.05);
    float hole = min(length((q - vec2(0.255, 0.015)) / vec2(1.45, 1.0)) - 0.068, slot(vec2(p.x, p.y + 0.2), vec2(0.1, 0.02), 0.035));
    if (p.z < -1.95) inlet(hole, c);
    lines(min(abs(p.z + 1.09), min(abs(abs(p.y - 0.12) + 9.0 * step(-1.1, p.z)), min(abs(p.z - 2.05), abs(p.z - 3.6)))), c);
    vec2 d = vec2(p.z - 0.02, p.y - 0.16);
    d.x += min(0.0, d.y + 0.2) * 0.4;
    lines(abs(box(d, vec2(0.5, 0.62), 0.08)), c);
  }
  if (vMat == M_FIN) tail(p, vec2(4.88, 1.13), 0.2, c, p.y - 0.42 - (p.z - 4.0) * 0.12);
  if (vMat == M_FAIRING && p.y < -0.8) {
    float z = abs(p.x) < 0.3 ? p.z + 2.06 : p.z;
    c = mix(c, RED, fill(p.y + 1.02 - (z - 0.46) * 0.12));
  }
  if (vMat == M_WING) {
    float x = abs(p.x);
    if (p.y > 0.6) {
      c = mix(c, RED, fill(5.02 - x) );
      c = mix(c, RED, fill(abs(x - 4.93) - 0.022));
      if (n.y < 0.0 && p.x < 0.0) c = mix(c, GREY, text(vec2(-(p.x + 3.55), -(p.z - 0.2)), 0.5));
      if (n.y > 0.0 && p.x > 0.0) c = mix(c, GREY, text(vec2(p.x - 3.55, -(p.z - 0.2)), 0.5));
      c = mix(c, vec3(0.05), fill(box(vec2(x - 0.95, p.z + 0.1), vec2(0.0), 0.06)) * 0.55 * step(0.0, n.y));
    } else c = mix(c, RED, fill(1.55 - x));
    lines(min(abs(fract(x * 1.12) - 0.5) / 1.12, min(abs(p.z - 0.16), abs(x - 2.61))), c);
  }
}`,
  aero: `
void livery(vec3 p, vec3 n, inout vec3 c) {
  float side = p.x < 0.0 ? -1.0 : 1.0;
  if (vMat == M_SKIN) {
    float t = clamp((p.z + 2.2) / 6.6, 0.0, 1.0);
    float y = mix(-0.2, 0.3, t * (1.6 - 0.6 * t));
    c = mix(c, RED, fill(p.y - y));
    c = mix(c, GREY, fill(abs(p.y - y - 0.05) - 0.014));
    c = mix(c, RED, fill(abs(p.y - y - 0.12) - 0.032 * (1.0 - t)));
    c = mix(c, WHITE, text(vec2(-side * (p.z - 2.75), p.y - 0.06), 0.19) * step(0.35, abs(n.x)));
    vec2 q = vec2(abs(p.x), p.y - 0.08);
    float hole = min(length((q - vec2(0.27, 0.03)) / vec2(1.15, 1.0)) - 0.078, slot(vec2(p.x, p.y + 0.2), vec2(0.09, 0.015), 0.04));
    if (p.z < -1.92) inlet(hole, c);
    lines(min(abs(p.z + 0.98), abs(p.y - 0.06) + 9.0 * step(-0.99, p.z)), c);
    lines(abs(box(vec2(p.z - 1.5, p.y + 0.12), vec2(1.1, 0.26), 0.06)), c);
  }
  if (vMat == M_FIN) tail(p, vec2(4.02, 0.98), 0.17, c, p.y - 0.36 - (p.z - 3.5) * 0.1);
  if (vMat == M_FAIRING) c = mix(c, RED, p.y < -0.6 ? fill(-(p.y + 0.98 - (p.z + 0.84) * 0.1)) : 1.0);
  if (vMat == M_WING) {
    float x = abs(p.x);
    if (p.y > 0.05) {
      c = mix(c, RED, fill(1.18 - x + (p.z - 4.0) * 0.5));
      c = mix(c, GREY, fill(abs(1.12 - x + (p.z - 4.0) * 0.5) - 0.012));
    } else if (n.y > 0.0) {
      // Sunburst from the root trailing edge.
      vec2 d = vec2(x - 0.1, 1.35 - p.z);
      float a = atan(d.y, d.x) / 0.215;
      float r = length(d);
      float edge = (abs(fract(a) - 0.5) - 0.25) * 0.215 * r;
      c = mix(c, RED, fill(edge) * step(0.45, x));
      c = mix(c, GREY, fill(abs(edge) - 0.008) * step(0.45, x));
    } else {
      c = mix(c, RED, fill(abs(x - 2.95) - 0.42));
      c = mix(c, GREY, fill(abs(abs(x - 2.95) - 0.47) - 0.014));
    }
    lines(min(abs(x - 0.59), abs(p.z - 0.18) + 9.0 * step(x, 0.6)), c);
  }
}`,
  jet: `
void livery(vec3 p, vec3 n, inout vec3 c) {
  float side = p.x < 0.0 ? -1.0 : 1.0;
  if (vMat == M_SKIN) {
    float y = 0.16 + 0.55 * pow(clamp((p.z - 1.5) / 6.0, 0.0, 1.0), 1.6) - 0.26 * pow(clamp((-5.4 - p.z) / 2.7, 0.0, 1.0), 1.5);
    float t = clamp((p.z + 8.1) / 15.0, 0.0, 1.0);
    c = mix(c, vec3(0.50, 0.52, 0.55), fill(p.y - y + 0.2 + 0.16 * t));
    c = mix(c, RED, fill(abs(p.y - y + 0.02) - 0.018 - 0.085 * t));
    c = mix(c, GREY, fill(abs(p.y - y + 0.075 + 0.085 * t) - 0.012));
    // Anti-glare panel, door, radome, well.
    c = mix(c, vec3(0.03), fill(box(vec2(p.x, p.z + 6.72), vec2(0.16, 0.42), 0.06)) * step(0.3, n.y) * 0.9);
    float door = abs(box(vec2(p.z + 4.05, p.y - 0.3), vec2(0.27, 0.55), 0.1));
    lines(min(door + (p.x > 0.0 ? 9.0 : 0.0), min(abs(p.z + 7.3), min(abs(p.z + 4.6), min(abs(p.z + 2.6), min(abs(p.z - 2.4), abs(p.z - 4.4)))))), c);
    c *= 1.0 - 0.95 * uGear * fill(box(vec2(p.x, p.z + 5.75), vec2(0.13, 0.42), 0.03)) * step(n.y, -0.2);
  }
  if (vMat == M_NACELLE) {
    c = mix(c, RED, fill(abs(p.y - 0.58) - 0.05));
    c = mix(c, GREY, fill(abs(p.y - 0.5) - 0.012));
    c = mix(c, GREY, text(vec2(-side * (p.z - 3.95), p.y - 0.77), 0.17) * step(0.35, abs(n.x)));
    lines(min(abs(p.z - 3.1), min(abs(p.z - 4.35), abs(p.y - 0.72) + 9.0 * step(p.z, 3.1))), c);
  }
  if (vMat == M_FIN) tail(p, vec2(6.72, 2.2), 0.33, c, p.y - 1.22 - (p.z - 4.6) * 0.13);
  if (vMat == M_FAIRING && p.y > 2.8) c = RED;
  if (vMat == M_FAIRING && p.y < -0.3) c = p.z > 0.63 && abs(p.x) > 1.5 ? c : vec3(0.50, 0.52, 0.55);
  if (vMat == M_WING) {
    float x = abs(p.x);
    float le = p.y > 1.0 ? p.z - 6.42 - x * 0.23 : p.z + (x < 2.4 ? 1.42 - x * 0.225 : 1.378 - x * 0.2077);
    c = mix(c, vec3(0.56, 0.58, 0.6), step(p.y, 1.0) * 0.6);
    vMetal = fill(le - 0.09);
    c = mix(c, vec3(0.75), vMetal);
    lines(min(abs(le - 0.09), min(abs(fract(x * 0.8) - 0.5) / 0.8, abs(le - 0.42 + x * 0.02))), c);
    if (p.y < 1.0) c *= 1.0 - 0.93 * uGear * fill(box(vec2(x - 1.4, p.z - 0.66), vec2(0.5, 0.22), 0.1)) * step(n.y, 0.0);
  }
}`,
}

const shadeGLSL = `
uniform sampler2D uAtlas;
uniform highp sampler2DShadow uMap;
uniform vec3 uMapInfo; // texel size, 1 = self shadow available, spare
in vec3 vP;
in vec3 vL;
in vec3 vN;
in vec3 vRel;
in vec3 vMap;
in float vAo;
flat in int vMat;
out vec4 oColor;
vec3 mirror(vec3 r, float rough) {
  vec3 sky = skyRadiance(normalize(vec3(r.x, max(r.y, 0.015), r.z)));
  vec3 land = uSkyDown.rgb * 0.8 + 0.12 * sky;
  float w = 0.03 + rough * 0.7;
  return mix(land, sky, smoothstep(-w, w, r.y));
}
float ggx(float nh, float rough) {
  float a = rough * rough;
  float d = nh * nh * (a * a - 1.0) + 1.0;
  return a * a / (d * d);
}
float lit() {
  float s = sunlight(vRel);
#ifdef SELF
  if (uMapInfo.y > 0.5 && all(lessThan(abs(vMap.xy - 0.5), vec2(0.49)))) {
    vec3 m = vec3(vMap.xy, min(vMap.z, 0.9999));
    float t = uMapInfo.x;
    s *= 0.25 * (texture(uMap, m + vec3(-0.5, -1.0, 0.0) * t) + texture(uMap, m + vec3(1.0, -0.5, 0.0) * t)
      + texture(uMap, m + vec3(0.5, 1.0, 0.0) * t) + texture(uMap, m + vec3(-1.0, 0.5, 0.0) * t));
  }
#endif
  return s;
}
`

export const paintFS = (id: AircraftId) =>
  atmosphereGLSL +
  materials +
  shadeGLSL +
  shapeGLSL +
  windows[id] +
  `
uniform float uInside;
uniform float uGear;
uniform vec4 uPanel;   // centre x, y, dial radius
uniform vec4 uDials;   // airspeed angle, altimeter long, short, pitch
uniform vec2 uBank;    // sin, cos
const vec3 RED = vec3(0.43, 0.008, 0.013);
const vec3 WHITE = vec3(0.82, 0.83, 0.84);
const vec3 CABIN = vec3(0.30, 0.29, 0.275);
const vec3 GREY = vec3(0.07, 0.075, 0.085);
float vRough = 0.4;
float vMetal = 0.0;
float vCoat = 0.0;
float fill(float d) { return clamp(0.5 - d / max(fwidth(d), 1e-5), 0.0, 1.0); }
float box(vec2 p, vec2 h, float r) { p = abs(p) - h; return length(max(p, 0.0)) + min(max(p.x, p.y), 0.0) - r; }
float slot(vec2 p, vec2 h, float r) { return box(p, h, r); }
float text(vec2 p, float h) {
  vec2 uv = p / h * vec2(0.15625, 1.0) + 0.5;
  float inside = step(abs(uv.x - 0.5), 0.5) * step(abs(uv.y - 0.5), 0.49);
  return inside * texture(uAtlas, vec2(uv.x, (1.0 - uv.y) * 0.3125)).r;
}
void inlet(float d, inout vec3 c) {
  float in0 = fill(d);
  c = mix(c * smoothstep(-0.01, 0.03, d + 0.012), vec3(0.012), in0);
  vCoat *= 1.0 - in0;
  if (d < 0.0) vRough = 0.9;
}
void lines(float d, inout vec3 c) {
#ifdef DETAIL
  float w = max(fwidth(d), 1e-5);
  c *= 1.0 - 0.45 * clamp(1.0 - d / (w + 0.003), 0.0, 1.0) * min(1.0, 0.006 / w);
#endif
}
void tail(vec3 p, vec2 at, float size, inout vec3 c, float limit) {
  c = mix(c, RED, 1.0 - fill(limit));
  vec2 d = abs(p.zy - at);
  d = d.x > d.y ? d : d.yx;
  c = mix(c, WHITE, fill(max(d.x - size, d.y - size * 0.31)));
}
` +
  liveries[id] +
  `
float hand(vec2 p, float a, float l, float w) {
  float s = sin(a), k = cos(a);
  p = vec2(p.x * k - p.y * s, p.x * s + p.y * k);
  return max(abs(p.x) - w * (1.0 - 0.6 * max(p.y, 0.0) / l), max(p.y - l, -p.y - l * 0.18));
}
// Three round instruments: airspeed, attitude, altitude.
vec3 dials(vec2 p, out float glow) {
  float r = uPanel.z;
  float i = clamp(round(p.x / (r * 2.3)), -1.0, 1.0);
  vec2 q = (p - vec2(i * r * 2.3, 0.0)) / r;
  float d = length(q);
  glow = 0.0;
  vec3 c = vec3(0.085, 0.087, 0.092);
  vec2 s = vec2(abs(abs(p.x) - r * 1.15 * 1.0), 0.0);
  c = mix(c, vec3(0.10), fill(abs(box(p, vec2(r * 3.35, r * 1.1), r * 0.12)) - r * 0.012));
  // Navigation screen with range rings where the panel has room.
  vec2 g = p / r - vec2(6.3, 0.0);
  float bezel = box(g, vec2(2.1, 0.98), 0.12);
  if (abs(g.x) < 2.6 && abs(g.y) < 1.4) {
    c = mix(c, vec3(0.03), fill(bezel - 0.1));
    if (bezel < 0.0) {
      glow = 1.0;
      vec2 o = g + vec2(0.0, 0.75);
      float ring = min(abs(length(o) - 0.8), min(abs(length(o) - 1.6), max(abs(o.x), 0.2 - o.y)));
      c = mix(vec3(0.012, 0.03, 0.045), vec3(0.06, 0.30, 0.34), fill(ring - 0.012) * step(bezel, -0.04));
      c = mix(c, vec3(0.9, 0.55, 0.05), fill(max(abs(o.x) + o.y * 0.5 - 0.1, -0.1 - o.y)) * step(bezel, -0.04));
    }
    return c;
  }
  if (d > 1.12) return c;
  c = mix(vec3(0.015), vec3(0.16) * (0.6 + 0.4 * q.y), smoothstep(1.0, 1.05, d) * smoothstep(1.12, 1.09, d));
  if (d > 1.0) return c;
  glow = 1.0;
  if (i == 0.0) {
    vec2 b = vec2(q.x * uBank.y - q.y * uBank.x, q.x * uBank.x + q.y * uBank.y);
    float y = b.y + uDials.w * 1.9;
    c = mix(vec3(0.055, 0.24, 0.62), vec3(0.20, 0.095, 0.035), fill(y));
    c = mix(c, vec3(0.85), fill(abs(y) - 0.012));
    float step10 = round(y / 0.3316);
    float ladder = abs(y - step10 * 0.3316);
    float wide = mod(abs(step10), 2.0) > 0.5 ? 0.12 : 0.24;
    if (step10 != 0.0 && abs(step10) < 5.0) c = mix(c, vec3(0.8), fill(max(ladder - 0.008, abs(b.x) - wide)) * step(d, 0.8));
    float a = atan(b.x, b.y);
    float tick = abs(a - clamp(round(a / 0.5236), -2.0, 2.0) * 0.5236) * d;
    c = mix(c, vec3(0.85), fill(max(tick - 0.012, abs(d - 0.89) - 0.05)));
    c = mix(c, vec3(1.0, 0.45, 0.03), fill(min(max(abs(q.x) * 1.0 + q.y * 0.6 - 0.44, 0.72 - q.y), min(length(q) - 0.03, max(abs(q.y) - 0.022, abs(abs(q.x) - 0.42) - 0.17)))));
  } else {
    vec2 uv = vec2(i < 0.0 ? 0.171875 : 0.515625, 0.65625) + vec2(q.x * 0.171875, -q.y * 0.34375) * 0.98;
    c += texture(uAtlas, uv).r * vec3(0.85);
    if (i < 0.0) c = mix(c, vec3(0.95), fill(hand(q, uDials.x, 0.74, 0.035)));
    else {
      c = mix(c, vec3(0.95), fill(hand(q, uDials.z, 0.45, 0.06)));
      c = mix(c, vec3(0.95), fill(hand(q, uDials.y, 0.78, 0.035)));
    }
    c = mix(c, vec3(0.03), fill(d - 0.09));
  }
  c *= smoothstep(1.02, 0.86, d) * 0.5 + 0.5;
  // Cover glass: soft window reflection.
  c += 0.035 * smoothstep(-0.2, 0.9, q.y + q.x * 0.4) * smoothstep(1.0, 0.9, d);
  return c;
}
void main() {
  bool front = gl_FrontFacing;
  vec3 n = normalize(vN) * (front ? 1.0 : -1.0);
  vec3 v = -normalize(vRel);
  vec3 c = WHITE;
  float glow = 0.0;
  float ao = vAo;
  float cabin = 0.0;
  int m = vMat;
  bool paint = m == M_SKIN || m == M_WING || m == M_FIN || m == M_NACELLE || m == M_FAIRING;
  if (paint) {
    float g = 1.0;
    if (m == M_SKIN) {
      g = glassD(vP);
      if (g < 0.0) discard;
    }
    if (front) {
      vCoat = 1.0;
      livery(vP, vL, c);
      float rim = fill(g - 0.016);
      c = mix(c, vec3(0.012), rim);
      vCoat *= 1.0 - 0.7 * rim;
      if (vMetal > 0.5) { vCoat = 0.0; vRough = 0.22; }
    } else {
      c = mix(CABIN, vec3(0.02), fill(g - 0.012));
      vRough = 0.8;
      cabin = 1.0;
      ao = 0.75;
    }
  } else if (m == M_METAL) { c = vec3(0.55, 0.56, 0.58); vRough = 0.38; vMetal = 1.0; }
  else if (m == M_CHROME) { c = vec3(0.86, 0.87, 0.88); vRough = 0.14; vMetal = 1.0; }
  else if (m == M_RUBBER) { c = vec3(0.022); vRough = 0.75; }
  else if (m == M_BLACK) { c = vec3(0.025); vRough = 0.45; }
  else if (m == M_CLOTH) { c = vec3(0.045, 0.046, 0.05); vRough = 0.95; cabin = 1.0; }
  else if (m == M_PERSON) { c = vP.y > uPanel.w ? vec3(0.09, 0.05, 0.03) : vec3(0.48, 0.27, 0.18); vRough = 0.7; }
  else if (m == M_FAN) {
    vec2 q = vec2(abs(vP.x) - 1.42, vP.y - 0.72);
    c = vec3(0.32, 0.33, 0.35) * (0.45 + 0.55 * smoothstep(0.12, 0.2, length(q)));
    vRough = 0.35; vMetal = 1.0;
  }
  else if (m == M_PANEL) {
    c = vec3(0.085, 0.087, 0.092); vRough = 0.7; cabin = 1.0;
    if (vL.z > 0.7) c = dials(vP.xy - uPanel.xy, glow);
  }
  else if (m == M_RED) { c = vec3(0.6, 0.01, 0.01); vRough = 0.15; vCoat = 1.0; glow = 3.0; }
  else if (m == M_GREEN) { c = vec3(0.01, 0.45, 0.12); vRough = 0.15; vCoat = 1.0; glow = 3.0; }
  else if (m == M_LAMP) { c = vec3(0.9); vRough = 0.15; vCoat = 1.0; glow = 1.5; }

  float sun = lit();
#ifndef SELF
  sun *= mix(1.0, 0.25, cabin);
#endif
  float nv = clamp(dot(n, v), 0.02, 1.0);
  float nl = max(dot(n, uSun.xyz), 0.0);
  vec3 h = normalize(v + uSun.xyz);
  float nh = max(dot(n, h), 0.0);
  float vh = max(dot(v, h), 0.0);
  vec3 key = uSunColor.rgb * nl * sun;
  vec3 r = reflect(-v, n);
  float edge = pow(1.0 - nv, 5.0);
  float open = clamp(ao * 1.25 - 0.1, 0.0, 1.0) * mix(1.0, 0.25, cabin);
  vec3 f0 = mix(vec3(0.04), c, vMetal);
  vec3 lo = c * (1.0 - vMetal) * (key + ambient(n) * ao * mix(1.0, 0.85, cabin));
  // Base layer: rough highlight, for metals also the mirrored surroundings.
  float gv = 1.0 / (nl + nv + 0.1);
  if (vCoat < 0.5) {
    vec3 f = f0 + (1.0 - f0) * pow(1.0 - vh, 5.0);
    lo += key * f * min(ggx(nh, vRough), 40.0) * gv * 0.5;
    f = f0 + (max(vec3(1.0 - vRough), f0) - f0) * edge;
    lo += f * mirror(r, vRough) * open;
  } else {
    // Clear coat.
    float f = 0.045 + 0.955 * edge;
    lo = lo * (1.0 - f * 0.8) + f * mirror(r, 0.06) * open;
    lo += key * (0.045 + 0.955 * pow(1.0 - vh, 5.0)) * (min(ggx(nh, 0.13), 900.0) + 0.25 * min(ggx(nh, 0.4), 40.0)) * gv * 0.5;
  }
  lo += c * glow * mix(0.32, 0.1, uSun.w) / max(uSunColor.w, 0.02);
  oColor = uInside > 0.5 ? encode(lo) : finish(lo, vRel);
}`

export const glassFS = (id: AircraftId) =>
  atmosphereGLSL +
  shadeGLSL +
  shapeGLSL +
  windows[id] +
  `
uniform float uInside;
void main() {
  if (vMat != 0 || glassD(vP) > 0.004) discard;
  vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 v = -normalize(vRel);
  float nv = clamp(dot(n, v), 0.0, 1.0);
  float f = 0.05 + 0.95 * pow(1.0 - nv, 5.0);
  if (uInside > 0.5) {
    float a = f * 0.35;
    oColor = vec4(encode(uSkyUp.rgb * 0.15 * a).rgb, a * 0.4 + 0.03);
    return;
  }
  f = min(1.0, f * 1.8);
  vec3 h = normalize(v + uSun.xyz);
  vec3 c = f * mirror(reflect(-v, n), 0.02) + vec3(0.004, 0.006, 0.007);
  c += uSunColor.rgb * lit() * 0.09 * min(ggx(max(dot(n, h), 0.0), 0.12), 900.0) * step(0.0, dot(n, uSun.xyz));
  oColor = vec4(finish(c, vRel).rgb, clamp(f + TINT, 0.0, 1.0));
}`

/** Lights (six vertices each) and the propeller disc, from gl_VertexID. */
export const glowVS =
  atmosphereGLSL +
  `
uniform vec4 uRot;
uniform vec3 uPos;
uniform vec4 uSpot[8]; // body position, radius in metres
uniform vec4 uTint[8];
uniform float uDisc;
uniform float uInside;
out vec2 vUv;
out vec3 vRel;
flat out vec4 vTint;
vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
void main() {
  int k = gl_VertexID % 6;
  vUv = vec2(k == 1 || k == 2 || k == 4 ? 1.0 : -1.0, k == 2 || k == 4 || k == 5 ? 1.0 : -1.0);
  vec4 s = uSpot[gl_VertexID / 6];
  vTint = uTint[gl_VertexID / 6];
  if (uDisc > 0.5) vRel = uPos + turn(uRot, s.xyz + vec3(vUv * s.w, 0.0));
  else {
    vRel = uPos + turn(uRot, s.xyz);
    vec3 d = normalize(vRel);
    vec3 r = normalize(cross(d, vec3(0.0, 1.0, 0.001)));
    vRel += (vUv.x * r + vUv.y * cross(r, d)) * s.w - d * 0.25;
  }
  vRel = curve(vRel);
  gl_Position = uViewProj * vec4(vRel, 1.0);
  if (uInside > 0.5) gl_Position.z = (gl_Position.w * 60.05 - 6.0) / 59.95;
}`
export const glowFS =
  atmosphereGLSL +
  `
uniform float uDisc;
uniform float uInside;
uniform vec3 uBlades; // count, angle, opacity
in vec2 vUv;
in vec3 vRel;
flat in vec4 vTint;
out vec4 oColor;
void main() {
  float d = length(vUv);
  if (d > 1.0) discard;
  if (uDisc > 0.5) {
    float w = fwidth(d);
    float a = atan(vUv.y, vUv.x) * uBlades.x - uBlades.y;
    float streak = 0.55 + 0.45 * pow(0.5 + 0.5 * cos(a), 3.0);
    float tip = smoothstep(0.90, 0.90 + w, d) * smoothstep(0.96, 0.96 - w, d);
    float alpha = uBlades.z * smoothstep(1.0, 1.0 - 2.0 * w, d) * mix(0.34, 0.1, smoothstep(0.1, 0.75, d)) * streak;
    alpha = max(alpha, tip * mix(0.11, 0.05, uInside) * uBlades.z);
    vec3 c = mix(vec3(0.03), vec3(0.75), tip) * (uSunColor.rgb * 0.35 * sunlight(vRel) + uSkyUp.rgb);
    oColor = vec4(encode(c).rgb * alpha, alpha);
    return;
  }
  float g = exp(-d * d * 60.0) * 3.0 + pow(1.0 - d, 3.0) * 0.35;
  oColor = vec4(encode(vTint.rgb / max(uSunColor.w, 0.02)).rgb * g * vTint.w, 0.0);
}`

export const groundVS =
  atmosphereGLSL +
  `
layout(location = 0) in vec3 aRel;
uniform vec4 uLight[3]; // world offset to shadow map
uniform vec3 uPos;
out vec3 vRel;
out vec3 vMap;
void main() {
  vRel = curve(aRel);
  vec4 h = vec4(aRel - uPos, 1.0);
  vMap = vec3(dot(uLight[0], h), dot(uLight[1], h), dot(uLight[2], h));
  // Pulled towards the eye: the rendered terrain differs slightly from the sampled one.
  gl_Position = uViewProj * vec4(vRel * (1.0 - 0.02 - 0.3 / (length(vRel) + 1.0)), 1.0);
}`
export const groundFS =
  atmosphereGLSL +
  `
uniform highp sampler2DShadow uMap;
uniform vec4 uSoft; // blur radius in map units, strength, contact strength, wing half span
uniform vec4 uFlat; // heading axis x, z, contact fade, length
uniform vec3 uPos;
in vec3 vRel;
in vec3 vMap;
out vec4 oColor;
void main() {
  float hit = 0.0;
  float spin = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2832;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996 + spin;
    hit += texture(uMap, vec3(vMap.xy + vec2(cos(a), sin(a)) * uSoft.x * sqrt((float(i) + 0.5) / 12.0), 0.9999));
  }
  float s = (1.0 - hit / 12.0) * step(max(abs(vMap.x - 0.5), abs(vMap.y - 0.5)), 0.5) * uSoft.y * sunlight(vRel);
  vec2 d = vRel.xz - uPos.xz;
  vec2 q = vec2(dot(d, vec2(-uFlat.y, uFlat.x)), dot(d, uFlat.xy));
  float body = exp(-dot(q / vec2(0.9, uFlat.w * 0.28), q / vec2(0.9, uFlat.w * 0.28)));
  float wing = exp(-dot(q / vec2(uSoft.w * 0.7, 1.1), q / vec2(uSoft.w * 0.7, 1.1)));
  s = 1.0 - (1.0 - s) * (1.0 - uSoft.z * max(body, wing));
  oColor = vec4(0.0, 0.0, 0.0, s * exp(-length(vRel) * 0.0004));
}`
