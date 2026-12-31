import type { GL } from './gl.ts'

/** Tiling noise helpers; every lattice wraps at an integer period. */
export const noiseGLSL = `
uvec3 pcg(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash3(ivec3 p, ivec3 period) {
  p = ((p % period) + period) % period;
  return vec3(pcg(uvec3(p) + uvec3(period) * 7u) >> 8u) / 16777216.0;
}
vec3 hash3(ivec3 p, int period) { return hash3(p, ivec3(period)); }
float gradient(vec3 p, ivec3 period) {
  ivec3 i = ivec3(floor(p));
  vec3 f = p - floor(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n = 0.0;
  for (int k = 0; k < 8; k++) {
    ivec3 c = ivec3(k & 1, (k >> 1) & 1, k >> 2);
    vec3 w = mix(1.0 - u, u, vec3(c));
    n += w.x * w.y * w.z * dot(hash3(i + c, period) * 2.0 - 1.0, f - vec3(c));
  }
  return n;
}
float gradient(vec3 p, int period) { return gradient(p, ivec3(period)); }
// Inverted cellular noise: 1 in the cell centres.
float cells(vec3 p, int period) {
  ivec3 i = ivec3(floor(p));
  vec3 f = p - floor(p);
  float m = 1.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = vec3(x, y, z), d = c + hash3(i + ivec3(x, y, z), period) - f;
    m = min(m, dot(d, d));
  }
  return 1.0 - sqrt(m);
}
`

/** True when RGBA16F can be rendered to. */
export function halfFloatTargets(gl: GL): boolean {
  return !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
}
