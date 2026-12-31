import { atmosphereGLSL } from '../render/atmosphere.ts'

// Instance attributes, see Terrain.emit():
//   iPlace   corner relative to the snapped camera in node sizes x, z, size, minimum morph
//   iHeight  height layer, samples per patch, first sample x, z
//   iSurface the coarser surface it morphs to: layer, scale, x, z
//   iImage   image layer (-1 = none), scale, x, y
//   iBack    coarser image (-1 = none), scale, x, y
//   iMisc    image fade, 1 = blend image with distance, shore units of both surfaces
//   iNoise   world x, z of the corner modulo NOISE_PERIOD
export const FLOATS = 26
export const NOISE_PERIOD = 4096

export const terrainVS =
  atmosphereGLSL +
  `
layout(location = 0) in vec4 aGrid;
layout(location = 1) in vec4 iPlace;
layout(location = 2) in vec4 iHeight;
layout(location = 3) in vec4 iSurface;
layout(location = 4) in vec4 iImage;
layout(location = 5) in vec4 iBack;
layout(location = 6) in vec4 iMisc;
layout(location = 7) in vec2 iNoise;
uniform sampler2DArray uHeights;
uniform vec3 uLod; // quads per edge, end and 1 / width of the morph range in node sizes
uniform vec2 uShift; // snapped minus true camera position
out vec3 vRel;
out vec2 vUv;
out vec2 vNoise;
out vec2 vMix; // morph, share of the coarser image
flat out vec4 vHeight;
flat out vec4 vSurface;
flat out vec4 vImage;
flat out vec4 vBack;
flat out vec2 vShore;
float at(ivec2 p) { return texelFetch(uHeights, ivec3(p, int(iHeight.x)), 0).r; }
void main() {
  vec2 p = iHeight.zw + aGrid.xy / uLod.x * iHeight.y;
  float rough = at(ivec2(p + 0.5));
  // Exact in float32, so that neighbours agree bit by bit and no pixel cracks open.
  vec2 xz = (iPlace.xy + aGrid.xy / uLod.x) * iPlace.z + uShift;
  float d = length(vec3(xz, rough - uCam.y)) / iPlace.z;
  float morph = clamp(1.0 + (d - uLod.y) * uLod.z, 0.0, 1.0);
  vMix = vec2(morph, max(morph * iMisc.y, 1.0 - iMisc.x));
  morph = max(morph, iPlace.w);
  vMix.x = morph;
  vUv = (aGrid.xy - mod(aGrid.xy, 2.0) * morph) / uLod.x;
  p = iHeight.zw + vUv * iHeight.y;
  ivec2 i = min(ivec2(p), ivec2(255));
  vec2 f = p - vec2(i);
  float h = mix(mix(at(i), at(i + ivec2(1, 0)), f.x), mix(at(i + ivec2(0, 1)), at(i + ivec2(1, 1)), f.x), f.y);
  vRel = vec3((iPlace.xy + vUv) * iPlace.z + uShift, h - uCam.y).xzy;
  vNoise = iNoise + vUv * iPlace.z;
  vHeight = iHeight;
  vSurface = iSurface;
  vImage = iImage;
  vBack = iBack;
  vShore = iMisc.zw;
  vec3 w = curve(vRel);
  w.y -= aGrid.z * min(iPlace.z * 0.05, 500.0);
  gl_Position = uViewProj * vec4(w, 1.0);
}`

export const terrainFS =
  atmosphereGLSL +
  `
uniform sampler2DArray uSurfaces;
uniform sampler2DArray uImages;
uniform sampler2D uOverview;
uniform vec4 uOverviewBox; // rel corner, 1 / size
uniform float uHasOverview;
#if TIER > 0
uniform sampler2D uDetail;
#endif
in vec3 vRel;
in vec2 vUv;
in vec2 vNoise;
in vec2 vMix;
flat in vec4 vHeight;
flat in vec4 vSurface;
flat in vec4 vImage;
flat in vec4 vBack;
flat in vec2 vShore;
out vec4 fragColor;

float lum(vec3 c) { return dot(c, vec3(0.25, 0.65, 0.10)); }

// Ground color where no picture exists.
vec3 painted(float h, float up) {
  vec3 c = mix(vec3(0.075, 0.125, 0.03), vec3(0.11, 0.12, 0.05), smoothstep(1300.0, 2200.0, h));
  c = mix(c, vec3(0.20, 0.19, 0.17), max(smoothstep(2100.0, 2600.0, h), smoothstep(0.82, 0.62, up)));
  return mix(c, vec3(0.78, 0.82, 0.88), smoothstep(2700.0, 3150.0, h) * smoothstep(0.55, 0.75, up));
}
vec3 far(vec2 rel, float h, float up) {
  vec3 c = painted(h, up);
  if (uHasOverview > 0.0) c = mix(c, textureLod(uOverview, (rel - uOverviewBox.xy) * uOverviewBox.zw, 0.0).rgb, uHasOverview);
  return c;
}
// The pictures contain their own sun: lift and neutralise their blue shadows.
vec3 albedo(vec3 c, float h) {
  float l = lum(c);
  // Lowland pictures date from early spring: put leaves on the bare brown woods.
  float warm = (c.r - c.g) / (l + 0.004);
  float bare = smoothstep(0.10, 0.34, (c.r - c.b) / (l + 0.004)) * smoothstep(-0.04, 0.05, warm)
    * (1.0 - smoothstep(0.5, 0.8, warm)) * (1.0 - smoothstep(0.05, 0.16, l)) * (1.0 - smoothstep(1500.0, 1900.0, h));
  c = mix(c, l * vec3(0.80, 1.13, 0.42), bare);
  // and give the pale meadows some green.
  float dry = smoothstep(0.2, 0.5, (c.r - c.b) / (l + 0.004)) * smoothstep(-0.12, 0.0, warm) * (1.0 - smoothstep(0.1, 0.25, warm)) * (1.0 - smoothstep(700.0, 1100.0, h));
  c *= mix(vec3(1.0), vec3(0.80, 1.05, 0.72), dry);
  float dark = 1.0 - smoothstep(0.0, 0.11, l);
  float blue = clamp((c.b - c.r) / (l + 0.02), 0.0, 1.0);
  // Violet never belongs to dark ground.
  blue = max(blue, clamp((max(c.b, c.r * 0.85) - c.g * 0.93) / (l + 0.01) * 2.5, 0.0, 1.0) * (1.0 - smoothstep(0.12, 0.3, l)));
  c = mix(c, l * mix(vec3(0.9, 1.06, 0.72), vec3(1.05, 1.0, 0.88), smoothstep(1700.0, 2400.0, h)), blue * 0.9);
  c *= 1.0 + dark * (1.0 + 1.6 * blue);
  return clamp(mix(vec3(l), c, 1.08), 0.004, 0.86);
}

#if TIER > 0
vec3 water(vec3 view, vec3 base, float metres, float dist, float sun) {
  float t = uCam.w;
  vec2 p = vNoise;
  float calm = 1.0 / (1.0 + dist * 0.0011);
  vec2 s = (texture(uDetail, p / 512.0 + vec2(t * 0.0021, -t * 0.0013)).rg - 0.5) * 0.5;
  s += (texture(uDetail, p.yx / 128.0 + vec2(-t * 0.0062, t * 0.0051)).rg - 0.5) * 0.7 * calm;
  s += (texture(uDetail, p / 32.0 + vec2(t * 0.017, t * 0.021)).rg - 0.5) * calm;
#if TIER > 1
  s += (texture(uDetail, p.yx / 8.0 + vec2(t * 0.06, -t * 0.047)).rg - 0.5) * smoothstep(900.0, 60.0, dist);
#endif
#else
vec3 water(vec3 view, vec3 base, float metres, float dist, float sun) {
  // Four crossing wave trains without a texture; wave numbers are multiples of 2 pi / 4096.
  vec2 p = vNoise * 0.00153398;
  float t = uCam.w;
  vec4 w = sin(vec4(dot(p, vec2(19.0, 7.0)), dot(p, vec2(-11.0, 29.0)), dot(p, vec2(53.0, -37.0)), dot(p, vec2(41.0, 83.0))) + t * vec4(0.5, 0.7, 1.1, 1.3));
  w *= w.yzwx * 0.5 + 0.5;
  vec2 s = (w.xy + w.zw / (1.0 + dist * 0.002)) * 0.1 / (1.0 + dist * 0.0006);
#endif
  vec3 n = normalize(vec3(s.x * 0.11, 1.0, s.y * 0.11));
  float cosine = max(dot(-view, n), 0.03);
  float fresnel = 0.02 + 0.98 * pow(1.0 - cosine, 5.0);
  fresnel *= 1.0 - 0.35 * smoothstep(0.2, 0.0, cosine);
  vec3 r = reflect(view, n);
  r.y = max(r.y, 0.015);
  vec3 mirror = skyRadiance(r);
#ifdef REFLECTIONS
  if (uReliefBox.w > 0.5) {
    vec3 q = normalize(vec3(r.x, max(r.y, 0.004), r.z));
    float span = 80.0;
    float walked = 30.0 * (0.6 + 0.4 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584)))));
    float y0 = vRel.y + uCam.y;
    for (int i = 0; i < 44; i++) {
      vec3 at = vRel + q * walked;
      vec2 uv = (at.xz - uReliefBox.xy) * uReliefBox.z;
      if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 || y0 + q.y * walked > 4700.0) break;
      vec2 g = textureLod(uRelief, uv, 0.0).rg;
      if (g.r > y0 + q.y * walked + 1.0) {
        // Refine, then shade the hit with a normal from the map.
        for (int k = 0; k < 3; k++) {
          span *= 0.5;
          vec2 uvb = (vRel.xz + q.xz * (walked - span) - uReliefBox.xy) * uReliefBox.z;
          if (textureLod(uRelief, uvb, 0.0).r > y0 + q.y * (walked - span)) { walked -= span; uv = uvb; }
        }
        const float e = 1.0 / 512.0;
        float hx = textureLod(uRelief, uv + vec2(e, 0.0), 0.0).r - textureLod(uRelief, uv - vec2(e, 0.0), 0.0).r;
        float hz = textureLod(uRelief, uv + vec2(0.0, e), 0.0).r - textureLod(uRelief, uv - vec2(0.0, e), 0.0).r;
        vec3 m = normalize(vec3(-hx, 2.0 * e / uReliefBox.z, -hz));
        vec3 hit = vRel + q * walked;
        float lit = smoothstep(g.g - 40.0, g.g + 25.0, g.r) * max(dot(m, uSun.xyz), 0.0);
        vec3 c = albedo(far(hit.xz, g.r, m.y), g.r) * (uSunColor.rgb * lit + ambient(m));
        mirror = aerial(mix(vec3(lum(c)), c, 0.8) * 0.65, hit);
        break;
      }
      // Larger steps high above the ground, small ones near it.
      span = max((y0 + q.y * walked - g.r) * 0.75, 70.0 + walked * 0.03);
      walked += span;
    }
  }
#endif
  mirror = mix(mirror, vec3(lum(mirror)), 0.15);
  // Turquoise shallows from the picture, darker and clearer towards the middle.
  float l = lum(base);
  vec3 body = mix(vec3(0.004, 0.028, 0.036), base * vec3(0.45, 0.62, 0.62), 0.55);
  body = mix(body, base * 0.8, exp(-metres * 0.09));
  body *= uSunColor.rgb * sun * uSun.y * 0.55 + uSkyUp.rgb * 0.8;
  vec3 half_ = normalize(uSun.xyz - view);
  float rough = mix(420.0, 60.0, smoothstep(200.0, 9000.0, dist));
  float glint = pow(max(dot(n, half_), 0.0), rough) * (rough + 8.0) * 0.04;
  float edge = 0.02 + 0.98 * pow(1.0 - max(dot(-view, half_), 0.0), 5.0);
  return mix(body, mirror, fresnel) + uSunColor.rgb * sun * min(glint * edge * 2.0, 3.0);
}

void main() {
  float dist = length(vRel);
  vec3 view = vRel / dist;
  float height = vRel.y + uCam.y;
  vec4 s = texture(uSurfaces, vec3((vHeight.zw + vUv * vHeight.y + 0.5) / 257.0, vHeight.x));
  float metres = (s.z * 255.0 - 128.0) * vShore.x;
#if TIER > 0
  if (vMix.x > 0.0 && vSurface.x >= 0.0) {
    vec4 c = texture(uSurfaces, vec3((vSurface.zw + vUv * vSurface.y + 0.5) / 257.0, vSurface.x));
    metres = mix(metres, (c.z * 255.0 - 128.0) * vShore.y, vMix.x);
    s = mix(s, c, vMix.x);
  }
#endif
  vec3 n;
  n.xz = s.xy * 2.0 - 1.0;
  n.y = sqrt(max(1.0 - dot(n.xz, n.xz), 0.02));

  vec2 dx = dFdx(vUv);
  vec2 dy = dFdy(vUv);
#if TIER > 1
  // The picture is stretched on cliffs: blur the streaks, the pattern below replaces them.
  float steep = smoothstep(0.66, 0.4, n.y);
  float blur = 1.0 + 5.0 * steep * smoothstep(1600.0, 200.0, dist);
  dx *= blur;
  dy *= blur;
#endif
  vec3 photo;
  if (vImage.x < 0.0) photo = far(vRel.xz, height, n.y);
  else photo = textureGrad(uImages, vec3(vImage.zw + vUv * vImage.y, vImage.x), dx * vImage.y, dy * vImage.y).rgb;
  if (vMix.y > 0.0) {
    vec3 back = vBack.x < 0.0 ? far(vRel.xz, height, n.y)
      : textureGrad(uImages, vec3(vBack.zw + vUv * vBack.y, vBack.x), dx * vBack.y, dy * vBack.y).rgb;
    photo = mix(photo, back, vMix.y);
  }
  float sun = sunlight(vRel);
  float wet = 0.0;
  if (metres > -3.0) {
    float soft = max(fwidth(metres), 0.6);
    wet = smoothstep(-soft, soft, metres - 0.3);
  }
  vec3 color = vec3(0.0);
  if (wet < 1.0) {
    vec3 a = albedo(photo, height);
    float open = s.w * 2.0;
#if TIER > 0
    float l = lum(photo);
    float grey = 1.0 - smoothstep(0.10, 0.32, (max(photo.r, max(photo.g, photo.b)) - min(photo.r, min(photo.g, photo.b))) / (l + 0.03));
    float snow = smoothstep(0.36, 0.58, l) * grey * smoothstep(1500.0, 2300.0, height);
    float rock = (1.0 - snow) * max(grey * smoothstep(0.03, 0.12, l), smoothstep(0.75, 0.55, n.y));
    float near1 = smoothstep(2600.0, 300.0, dist);
    if (near1 > 0.0) {
      vec4 d1 = texture(uDetail, vNoise / 64.0);
#if TIER > 1
      // Steep faces take the pattern from the side.
      if (steep > 0.0) {
        float east = smoothstep(0.42, 0.58, abs(n.x) / (abs(n.x) + abs(n.z)));
        vec3 side = vec3(vNoise, height * 0.6);
        vec4 wall = mix(texture(uDetail, side.xz / 64.0), texture(uDetail, side.yz / 64.0), east);
        vec4 broad = mix(texture(uDetail, side.xz / 512.0), texture(uDetail, side.yz / 512.0), east);
        d1 = mix(d1, wall * 0.55 + broad * 0.45, steep);
        a *= 1.0 + (broad.a - 0.6 + wall.a - 0.6) * 0.55 * steep * near1;
      }
      float near2 = smoothstep(420.0, 40.0, dist);
      if (near2 > 0.0) {
        vec4 d2 = texture(uDetail, vNoise / 8.0);
        d1 = mix(d1, d1 * 0.5 + d2 * 0.5, near2);
      }
#endif
      float amount = near1 * (0.35 + 0.65 * rock) * (1.0 - 0.7 * snow);
      n.xz += (0.5 - d1.rg) * amount * 1.1;
      n = normalize(n);
      a *= 1.0 + (d1.b - 0.5) * near1 * mix(0.55, 0.12, snow);
      a *= 1.0 - (1.0 - d1.a) * 0.35 * rock * near1;
    }
#endif
    // Woods and houses stand upright: flat ground catches more of a low sun than a plane would.
    float ndl = max((dot(n, uSun.xyz) + 0.12) / 1.12, 0.0);
    vec3 direct = uSunColor.rgb * sun * ndl;
#if TIER > 0
    direct *= mix(1.0, clamp(open, 0.6, 1.15), 0.6);
#endif
    color = a * (direct + ambient(n) * clamp(open, 0.35, 1.25));
#if TIER > 1
    if (snow > 0.0 && dist < 500.0) {
      vec2 cell = floor(vNoise * 14.0);
      float r = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
      vec3 facet = normalize(n + (vec3(r, fract(r * 57.3), fract(r * 131.7)) - 0.5) * 0.9);
      float spark = pow(max(dot(facet, normalize(uSun.xyz - view)), 0.0), 500.0);
      color += uSunColor.rgb * sun * spark * snow * smoothstep(500.0, 30.0, dist) * 0.8;
    }
#endif
  }
  if (wet > 0.0) color = mix(color, water(view, albedo(photo, height), max(metres, 0.0), dist, sun), wet);
  fragColor = finish(color, vRel);
}`
