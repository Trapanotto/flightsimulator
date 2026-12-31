import { frameGLSL } from './frame.ts'

/** Size of the sky-view LUT; the mapping below must match the generator in sky.ts. */
export const SKY_W = 192
export const SKY_H = 160

/**
 * AgX (Troy Sobotka, polynomial fit by Benjamin Wrensch) with a little extra
 * contrast and saturation. Takes exposed linear colour, returns display values.
 */
export const tonemapGLSL = `
vec3 tonemap(vec3 c) {
  c = mat3(0.842479, 0.042328, 0.042376, 0.078434, 0.878469, 0.078434, 0.079224, 0.079166, 0.879143) * c;
  c = clamp((log2(max(c, 1e-6)) + 12.47393) / 16.5, 0.0, 1.0);
  vec3 c2 = c * c, c4 = c2 * c2;
  c = 15.5 * c4 * c2 - 40.14 * c4 * c + 31.96 * c4 - 6.868 * c2 * c + 0.4298 * c2 + 0.1191 * c - 0.00232;
  c = pow(max(c, 0.0), vec3(1.33));
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.3);
  c = mat3(1.196879, -0.052897, -0.052972, -0.098021, 1.151903, -0.098043, -0.09903, -0.098961, 1.151074) * c;
  return clamp(c, 0.0, 1.0);
}
`

/** Ray against the curved cloud slab; x = entry, y = exit distance, empty when x >= y. */
export const cloudSlabGLSL = `
vec2 cloudSlab(vec3 d) {
  float k = dot(d.xz, d.xz) / (2.0 * 6371000.0);
  float lo = uCam.y - uWeather4.y, hi = uCam.y - uWeather4.z;
  // Roots of k t^2 + d.y t + c = 0 in the numerically stable form.
  float dl = d.y * d.y - 4.0 * k * lo, dh = d.y * d.y - 4.0 * k * hi;
  float outTop = -1.0, inTop = -1.0;
  if (dh > 0.0) {
    float s = sqrt(dh);
    if (hi < 0.0) outTop = -2.0 * hi / (d.y + s);
    else if (d.y < 0.0) { inTop = 2.0 * hi / (s - d.y); outTop = (s - d.y) / (2.0 * k + 1e-12); }
  }
  if (hi >= 0.0) {
    if (inTop < 0.0) return vec2(0.0);
    float o = dl > 0.0 ? 2.0 * lo / (sqrt(dl) - d.y) : outTop;
    return vec2(inTop, o);
  }
  if (lo >= 0.0) return vec2(0.0, d.y < 0.0 && dl > 0.0 ? 2.0 * lo / (sqrt(dl) - d.y) : outTop);
  return vec2(-2.0 * lo / (d.y + sqrt(max(dl, 0.0))), outTop);
}
`

/**
 * Shared shading chunk. Include exactly once, first, in vertex and fragment
 * shaders: provides the Frame block plus
 *   vec3 skyRadiance(vec3 dir)              linear HDR sky without the sun disc
 *   float cloudShadow(vec3 rel)             0..1 sunlight through the clouds
 *   float terrainShadow(vec3 rel)           0..1 sunlight past the mountains
 *   float sunlight(vec3 rel)                product of both
 *   vec3 ambient(vec3 normal)               sky/ground irradiance
 *   vec3 aerial(vec3 color, vec3 rel)       aerial perspective
 *   vec4 finish(vec3 color, vec3 rel)       aerial + output encoding; ALWAYS the last step
 *   vec4 encode(vec3 color)                 output encoding only
 * and for the sky modules: cloudField, airTransmittance, airLight.
 */
export const atmosphereGLSL =
  frameGLSL +
  tonemapGLSL +
  `
uniform sampler2D uRelief;  // r ground height m, g height below which terrain blocks the sun
uniform sampler2D uSky;     // square root of radiance; x = sin(half azimuth to the sun), y = signed sqrt(dir.y)
uniform sampler2D uWeather; // r cumulus field, g cloud height, b cirrus, a detail
// az = cosine of the azimuth to the sun, y = sine of the elevation
vec3 skyLookup(float az, float y) {
  vec2 uv = vec2(sqrt(max(0.5 - 0.5 * az, 0.0)), 0.5 + 0.5 * sign(y) * sqrt(abs(y)));
  const vec2 size = vec2(${SKY_W}.0, ${SKY_H}.0);
  vec3 s = textureLod(uSky, (uv * (size - 1.0) + 0.5) / size, 0.0).rgb;
  return s * s;
}
vec2 sunHeading() { return normalize(uSun.xz + vec2(1e-5, 0.0)); }
vec3 skyRadiance(vec3 d) {
  return skyLookup(dot(d.xz, sunHeading()) / max(length(d.xz), 1e-4), d.y);
}
// x = cumulus amount 0..1, y = relative height 0..1 at a world position.
vec2 cloudFieldAt(vec4 w, float broad) {
  float edge = 0.98 - uWeather4.x * 0.95 + (broad - 0.5) * 0.3;
  return vec2(clamp((w.r - edge) * 3.6, 0.0, 1.0), w.g);
}
vec2 cloudUv(vec2 xz) { return (xz + uCam.w * vec2(-7.0, 3.0)) / 38000.0; }
vec2 cloudField(vec2 xz) {
  vec2 uv = cloudUv(xz);
#ifdef HDR
  // A rotated second scale hides the repetition when seen from high up.
  return cloudFieldAt(texture(uWeather, uv), texture(uWeather, mat2(0.31, 0.17, -0.17, 0.31) * uv).g);
#else
  return cloudFieldAt(texture(uWeather, uv), 0.5);
#endif
}
vec2 cloudFieldLod(vec2 xz, float lod) {
  vec2 uv = cloudUv(xz);
#ifdef HDR
  return cloudFieldAt(textureLod(uWeather, uv, lod), textureLod(uWeather, mat2(0.31, 0.17, -0.17, 0.31) * uv, lod).g);
#else
  return cloudFieldAt(textureLod(uWeather, uv, lod), 0.5);
#endif
}
float cloudShadow(vec3 rel) {
  float y = rel.y + uCam.y;
  float above = mix(uWeather4.y, uWeather4.z, 0.25) - y;
  if (above <= 0.0) return 1.0;
  float amount = cloudField(rel.xz + uCam.xz + uSun.xz * (above / max(uSun.y, 0.12))).x;
  return 1.0 - 0.8 * smoothstep(0.12, 0.6, amount) * smoothstep(0.0, 300.0, above) * smoothstep(0.0, 0.15, uSun.y);
}
float terrainShadow(vec3 rel) {
  if (uReliefBox.w < 0.5) return 1.0;
  vec2 uv = (rel.xz - uReliefBox.xy) * uReliefBox.z;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 1.0;
  float ceiling = texture(uRelief, uv).g;
  return smoothstep(ceiling - 40.0, ceiling + 25.0, rel.y + uCam.y);
}
float sunlight(vec3 rel) { return terrainShadow(rel) * cloudShadow(rel); }
vec3 ambient(vec3 n) { return mix(uSkyDown.rgb, uSkyUp.rgb, n.y * 0.5 + 0.5); }
// Mean density of an exponential layer between two heights (in scale heights).
float layerMean(float a, float b) {
  float d = b - a;
  return abs(d) < 0.01 ? exp(-a) : (exp(-a) - exp(-b)) / d;
}
vec3 airTransmittance(vec3 rel) {
  float dist = length(rel);
  float y0 = max(uCam.y, 0.0), y1 = max(rel.y + uCam.y, 0.0);
  float air = layerMean(y0 / 8000.0, y1 / 8000.0) * dist;
  float mist = layerMean(y0 / 1100.0, y1 / 1100.0) * dist;
#ifdef HDR
  float edge = dist / 145000.0;
#else
  float edge = dist / 78000.0;
#endif
  edge *= edge * edge;
  return exp(-(vec3(5.8e-6, 13.5e-6, 29e-6) * air + mist * (1.2e-5 + 7e-5 * uWeather4.w) + edge * edge));
}
// Radiance an infinitely deep layer of air shows in this direction: the sky at the horizon.
// The azimuth is deliberately not normalised, so the glow fades when looking down.
vec3 airLight(vec3 d) { return skyLookup(dot(d.xz, sunHeading()), abs(d.y) / (1.0 + 65.0 * abs(d.y))); }
vec3 aerial(vec3 color, vec3 rel) {
  vec3 d = rel / max(length(rel), 1.0), t = airTransmittance(rel);
  // Sunlit mist in front of the mountains; vanishes at the horizon, where the sky takes over.
  float glow = max(dot(d, uSun.xyz), 0.0);
  glow *= glow * glow;
  return color * t + (1.0 - t) * (airLight(d) + uSunColor.rgb * t * (0.12 * glow * glow));
}
vec4 encode(vec3 c) {
#ifdef HDR
  return vec4(min(c, 200.0), 1.0);
#else
  return vec4(tonemap(c * uSunColor.w), 1.0);
#endif
}
vec4 finish(vec3 c, vec3 rel) { return encode(aerial(c, rel)); }
`
