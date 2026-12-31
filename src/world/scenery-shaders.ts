import { atmosphereGLSL } from '../render/atmosphere.ts'

const common = `
float hash1(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y);
}
`

export const buildingVS =
  atmosphereGLSL +
  common +
  `
uniform vec4 uOrigin;  // camera-relative corner, w = metres covered by the quantised range
uniform vec4 uRange;   // range m, metres of range per metre of building, growth 0..1
uniform sampler2D uTable; // anchor height, packed drop and size, roof rgb, wall rgb
layout(location = 0) in uvec4 aPos;
layout(location = 1) in vec2 aNormal;
layout(location = 2) in float aU;
out vec3 vRel;
out vec3 vNormal;
out vec3 vWall;           // window cell, height above the anchor, metres above the ground
flat out vec3 vColor;
flat out vec2 vInfo;      // seed, kind: 0 roof, 1 plaster, 2 timber
out float vSun;
vec3 unpack(float v) { return vec3(floor(v / 65536.0), mod(floor(v / 256.0), 256.0), mod(v, 256.0)) / 255.0; }
void main() {
  int id = int(aPos.w);
  vec4 t = texelFetch(uTable, ivec2(id & 255, id >> 8), 0);
  float size = floor(t.y / 1024.0), drop = mod(t.y, 1024.0) * 0.1;
  float h = aPos.z == 0u ? -drop : float(aPos.z) * 0.01;
  vec3 rel = vec3(vec2(aPos.xy) / 65535.0 * uOrigin.w + uOrigin.xz, 0.0).xzy;
  // Houses sink into the photo at the end of their range instead of popping.
  float range = min(uRange.x, size * uRange.y);
  float show = (1.0 - smoothstep(0.8, 1.0, length(vec3(rel.x, t.x + uOrigin.y, rel.z)) / range)) * uRange.z;
  rel.y = t.x + uOrigin.y + h - (1.0 - show) * (max(h, 0.0) + 2.0);
  rel = curve(rel);
  bool roof = aU < -30000.0;
  vec3 n = vec3(aNormal.x, 0.0, aNormal.y);
  if (roof) n.y = sqrt(max(0.0, 1.0 - dot(n, n)));
  vNormal = normalize(n);
  vRel = rel;
  vWall = vec3(roof ? 0.0 : aU / 128.0, h, h + drop);
  vec3 c = unpack(roof ? t.z : abs(t.w));
  vColor = c * c * (0.4 * c + 0.6) * (roof ? 1.25 : 0.8);
  vInfo = vec2(hash1(t.z * 0.001 + float(id % 97)), roof ? 0.0 : t.w < 0.0 ? 2.0 : 1.0);
  vSun = sunlight(rel);
  gl_Position = show < 0.001 ? vec4(2.0, 2.0, 2.0, 1.0) : uViewProj * vec4(rel, 1.0);
}`

export const buildingFS =
  atmosphereGLSL +
  common +
  `
in vec3 vRel;
in vec3 vNormal;
in vec3 vWall;
flat in vec3 vColor;
flat in vec2 vInfo;
in float vSun;
out vec4 fragColor;
// Box filtered repeating bar from a to b within every unit cell.
float bar(float x, float a, float b, float w) {
  float p = x + w * 0.5, q = x - w * 0.5, d = b - a;
  return (floor(p) * d + clamp(fract(p) - a, 0.0, d) - floor(q) * d - clamp(fract(q) - a, 0.0, d)) / w;
}
void main() {
  vec3 n = normalize(vNormal);
  vec3 c = vColor;
  vec3 glow = vec3(0.0);
  float spec = 0.0;
  float dist = length(vRel);
  if (vInfo.y > 0.5) {
    vec2 p = vec2(vWall.x, (vWall.y - 0.25) / 2.9);
    vec2 w = max(fwidth(p), vec2(1e-4));
    float lod = 1.0 - smoothstep(0.35, 0.9, max(w.x, w.y));
    float upper = step(0.0, p.y) * step(0.02, abs(vWall.x));
    float seed = vInfo.x;
    if (vInfo.y > 1.5) {
      // Plastered ground floor below a timber house, planks close by
      c = mix(vec3(0.56, 0.52, 0.45), c, smoothstep(0.98, 1.0, p.y));
      c *= 1.0 - 0.3 * step(1.0, p.y) * bar(vWall.y / 0.22, 0.0, 0.12, max(w.y * 13.0, 1e-4)) * (1.0 - smoothstep(30.0, 90.0, dist));
    }
    c *= 0.94 + 0.12 * noise(vec2(vWall.x * 1.7 + seed * 90.0, vWall.y * 0.4));
    float wide = 0.13 + 0.07 * seed;
    float row = bar(p.y, 0.30, 0.79, w.y);
    float glass = bar(p.x, 0.5 - wide, 0.5 + wide, w.x) * row * upper;
    float frame = bar(p.x, 0.47 - wide, 0.53 + wide, w.x) * bar(p.y, 0.26, 0.82, w.y) * upper;
    float shut = (bar(p.x, 0.30 - wide, 0.47 - wide, w.x) + bar(p.x, 0.53 + wide, 0.70 + wide, w.x)) * row * upper;
    float tone = hash1(seed * 71.0);
    vec3 shutter = tone < 0.3 ? vec3(0.05, 0.13, 0.07) : tone < 0.5 ? vec3(0.22, 0.05, 0.035) : tone < 0.7 ? vec3(0.13, 0.08, 0.05) : vec3(0.30, 0.31, 0.31);
    c = mix(c, vec3(0.72), frame * 0.6);
    if (tone < 0.8) c = mix(c, shutter, shut * 0.9);
    c = mix(c, vec3(0.028, 0.034, 0.042), glass * 0.92);
    // Lamps come on one after the other in the evening
    float night = 1.0 - smoothstep(-0.05, 0.17, uSun.y);
    if (night > 0.0) {
      float r = hash2(floor(p) + seed * 57.0);
      float lit = mix(0.24, smoothstep(0.0, 0.08, 0.36 * night - r), lod);
      vec3 lamp = mix(vec3(1.0, 0.52, 0.20), vec3(1.0, 0.78, 0.50), hash1(r * 91.0));
      glow = lamp * glass * lit * night * 0.75 / max(uSunColor.w, 0.02);
    }
    spec = glass * lod;
    // Contact shade
    c *= 0.62 + 0.38 * smoothstep(0.0, 4.0, vWall.z);
  } else {
    // Tile rows on pitched roofs, gravel on flat ones
    vec2 world = vRel.xz + uCam.xz;
    float close = 1.0 - smoothstep(60.0, 260.0, dist);
    c *= 0.90 + 0.2 * noise(world * 0.7);
    if (n.y < 0.98) {
      float rows = vWall.y / 0.19;
      c *= 1.0 - 0.28 * close * bar(rows, 0.0, 0.3, max(fwidth(rows), 1e-4));
    } else c *= 1.0 + (noise(world * 5.0) - 0.5) * 0.25 * close;
    c *= 1.18;
  }
  float ndl = max(dot(n, uSun.xyz), 0.0);
  vec3 color = c * (uSunColor.rgb * ndl * vSun + ambient(n) * (n.y > 0.1 ? vec3(1.0, 0.94, 0.84) : vec3(1.02, 0.90, 0.76)));
  if (spec > 0.01) {
    vec3 v = vRel / dist;
    vec3 r = reflect(v, n);
    float f = 0.06 + 0.94 * pow(1.0 - max(dot(-v, n), 0.0), 5.0);
    r.y = abs(r.y);
    color += spec * f * skyRadiance(normalize(r)) * 0.8;
    color += spec * uSunColor.rgb * vSun * pow(max(dot(r, uSun.xyz), 0.0), 400.0) * 6.0;
  }
  fragColor = finish(color + glow, vRel);
}`

// NEAR: real meshes gathered around the camera. Otherwise a cone or dome of 4 to 15 triangles.
export const treeVS =
  atmosphereGLSL +
  common +
  `
uniform vec4 uOrigin;     // camera-relative corner, w = scale of aXZ
uniform vec4 uRange;      // range, near range, growth 0..1
layout(location = 0) in vec4 aMesh;  // near: position, shade; far: cos, profile step, sin, shade
layout(location = 1) in vec2 aXZ;
layout(location = 2) in float aY;    // floor(height * 8) * 2 + broadleaf, 0 = not placed
layout(location = 3) in vec4 aShape; // height, spin, bias, rank
layout(location = 4) in vec4 aTint;
out vec3 vRel;
// Centroid: extrapolation at the rim of tiny triangles gives black and white specks.
centroid out vec3 vColor;
centroid out vec3 vAmbient;
out vec3 vLocal;
#ifdef NEAR
out vec3 vNormal;
out float vSun;
#endif
void main() {
  float leafy = mod(aY, 2.0);
  vec3 base = vec3(aXZ.x * uOrigin.w + uOrigin.x, (aY - leafy) * 0.0625 + uOrigin.y, aXZ.y * uOrigin.w + uOrigin.z);
  float d = length(base);
  float swap = uRange.y * (0.8 + 0.2 * aTint.w);
  float reach = uRange.x * min(1.0, 1.3 - aShape.w);
  float show = (1.0 - smoothstep(0.82, 1.0, d / reach)) * uRange.z;
#ifdef NEAR
  bool gone = d >= swap;
#else
  bool gone = d < swap;
#endif
  if (gone || show < 0.02 || aY < 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float height = aShape.x * mix(42.5, 34.0, leafy) * mix(0.35, 1.0, show);
  float radius = height * mix(0.17 + 0.05 * aTint.w, 0.30 + 0.12 * aTint.w, leafy);
  // Fewer trees far away, so each one covers more ground.
  radius *= (1.0 + 0.55 * smoothstep(0.15, 0.9, d / uRange.x)) * mix(0.3, 1.0, show);
  float a = aShape.y * 6.2832, ca = cos(a), sa = sin(a);
#ifdef NEAR
  vec3 m = aMesh.xyz;
#else
  int k = int(aMesh.y + 0.5);
  vec2 cone = k == 0 ? vec2(0.0, 1.0) : k == 1 ? vec2(0.52, 0.52) : k == 2 ? vec2(1.0, 0.10) : vec2(0.95, 0.08);
  vec2 dome = k == 0 ? vec2(0.0, 1.0) : k == 1 ? vec2(0.80, 0.78) : k == 2 ? vec2(0.92, 0.30) : vec2(1.0, 0.22);
  vec2 q = mix(cone, dome, leafy);
  vec3 m = vec3(aMesh.x * q.x, q.y, aMesh.z * q.x);
#endif
  vec3 n = leafy > 0.5 ? normalize(vec3(m.x, (m.y - 0.45) * 1.1 + 0.12, m.z)) : normalize(vec3(m.x, 0.10 + 0.34 * length(m.xz), m.z) + vec3(0.0, 0.0001, 0.0));
  m.xz = mat2(ca, sa, -sa, ca) * m.xz;
  n.xz = mat2(ca, sa, -sa, ca) * n.xz;
  vec3 rel = base + vec3(m.x * radius, m.y * height - 0.4, m.z * radius);
  rel = curve(rel);
  vRel = rel;
  vec3 tint = aTint.rgb * aTint.rgb * (0.4 * aTint.rgb + 0.6);
  // Keep the photo's hue, but not its hard shadows.
  float lum = dot(tint, vec3(0.25, 0.65, 0.1));
  tint *= clamp(mix(0.040, lum, 0.75) / max(lum, 0.004), 0.5, 3.0);
  tint = mix(tint, vec3(0.034, 0.052, 0.020), 0.3) * (0.80 + 0.4 * hash1(aShape.y * 37.0 + aTint.w));
  tint *= mix(vec3(0.86, 0.95, 0.95), vec3(0.98, 1.10, 0.86), leafy);
  float sun = sunlight(rel);
  vAmbient = ambient(n) * mix(0.45, 1.0, aMesh.w);
  vLocal = vec3(m.x * radius, m.y * height, m.z * radius) + aTint.w * 40.0;
#ifdef NEAR
  vNormal = n;
  vSun = sun * mix(0.35, 1.0, aMesh.w);
  // The trunk is marked by a negative shade
  vColor = aMesh.w < 0.0 ? vec3(0.055, 0.042, 0.032) : tint * 1.6;
#else
  float light = max(0.0, dot(n, uSun.xyz) * 0.8 + 0.2);
  vColor = tint * 1.6 * (uSunColor.rgb * light * sun * mix(0.45, 1.0, aMesh.w) + vAmbient);
#endif
  gl_Position = uViewProj * vec4(rel, 1.0);
}`

export const treeFS =
  atmosphereGLSL +
  common +
  `
in vec3 vRel;
centroid in vec3 vColor;
centroid in vec3 vAmbient;
in vec3 vLocal;
#ifdef NEAR
in vec3 vNormal;
in float vSun;
float noise3(vec3 p) {
  float z = floor(p.z), f = p.z - z;
  return mix(noise(p.xy + z * vec2(37.0, 17.0)), noise(p.xy + (z + 1.0) * vec2(37.0, 17.0)), f * f * (3.0 - 2.0 * f));
}
#endif
out vec4 fragColor;
void main() {
  float dist = length(vRel);
#ifdef NEAR
  vec3 q = vLocal;
  float fade = 1.0 - smoothstep(150.0, 480.0, dist);
  vec2 s = vec2(q.x * 0.9 + q.z * 1.2, q.y * 1.3 + q.x * 0.6 - q.z * 0.3);
#if DETAIL
  float clump = noise3(q * 0.75), leaf = noise3(q * 2.9);
#else
  float clump = noise(s * 0.8), leaf = noise(s * 3.1 + 9.0);
#endif
  float tuft = clump * 0.55 + leaf * 0.45;
  vec3 v = vRel / dist;
  vec3 n = normalize(vNormal);
#if DETAIL
  // Crowns dissolve into leaves along their outline.
  if (vColor.g > vColor.r * 1.02 && abs(dot(n, v)) < (0.95 - tuft) * 0.85 * fade * smoothstep(6.0, 40.0, dist)) discard;
#endif
  n = normalize(n + (vec3(clump, tuft, noise(s.yx * 1.1 + 7.0)) - 0.5) * 1.3 * fade);
  float light = max(0.0, dot(n, uSun.xyz) * 0.85 + 0.15);
  // Sun shining through the crown
  float through = pow(max(dot(v, uSun.xyz), 0.0), 6.0) * 0.5;
  vec3 c = vColor * mix(1.0, 0.35 + 1.3 * tuft, fade);
  vec3 color = c * (uSunColor.rgb * vSun * (light + through) + vAmbient);
#else
  vec3 color = vColor;
#if DETAIL
  float fade = 1.0 - smoothstep(600.0, 1600.0, dist);
  if (fade > 0.0) {
    float tuft = noise(vec2(vLocal.x * 0.7 + vLocal.z * 0.9, vLocal.y * 0.9 + vLocal.x * 0.4));
    color *= 1.0 + (tuft - 0.5) * 1.1 * fade;
  }
#endif
#endif
  fragColor = finish(color, vRel);
}`
