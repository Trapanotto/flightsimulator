import { PI, clamp, mix } from '../engine/math.js'

// All stations are in aircraft metres [z, half width, keel, roof, exponent].
// A rectangular shoulder keeps the axes of the door hinges, sill, instrument
// deck and high wing consistent with the four-place room behind the glass.
const stations = [
  [-3.72, 0.245, -0.26, 0.256, 1],
  [-3.58, 0.392, -0.39, 0.35, 0.85],
  [-3.38, 0.481, -0.428, 0.451, 0.78],
  [-2.98, 0.516, -0.45, 0.529, 0.64],
  [-2.62, 0.56, -0.45, 0.596, 0.52],
  [-2.495, 0.61, -0.444, 0.64, 0.42],
  [-2.11, 0.64, -0.428, 1.057, 0.22],
  [-1.975, 0.64, -0.421, 1.158, 0.2],
  [-1.08, 0.64, -0.419, 1.16, 0.2],
  [-0.69, 0.636, -0.414, 1.15, 0.24],
  [-0.225, 0.622, -0.385, 1.074, 0.29],
  [0.074, 0.591, -0.344, 0.924, 0.35],
  [0.41, 0.506, -0.302, 0.643, 0.49],
  [1.18, 0.33, -0.225, 0.395, 0.79],
  [3.01, 0.148, -0.047, 0.283, 0.96],
  [3.86, 0.081, 0.066, 0.231, 1],
  [4.131, 0.044, 0.095, 0.211, 1],
]
export function station172(z) {
  let i = 0
  while (i + 2 < stations.length && stations[i + 1][0] < z) i++
  const a = stations[i],
    b = stations[i + 1],
    h = clamp((z - a[0]) / (b[0] - a[0]))
  return a.map((v, j) => mix(v, b[j], h))
}
export function skin172(z, y) {
  const [, r, lo, hi, e] = station172(z)
  const q = clamp(Math.abs((2 * (y - lo)) / (hi - lo) - 1))
  return r * Math.pow(1 - q ** (2 / e), e * 0.5)
}
export function hull172(body, paint, uv) {
  const pos = (u, v) => {
    const i = Math.min(stations.length - 2, Math.floor(u * (stations.length - 1)))
    const z = mix(stations[i][0], stations[i + 1][0], u * (stations.length - 1) - i)
    const [, r, lo, hi, e] = station172(z)
    const sin = Math.sin(2 * PI * v),
      cos = Math.cos(2 * PI * v)
    const R = (Math.abs(sin) ** (2 / e) + Math.abs(cos) ** (2 / e)) ** (-e / 2)
    return [r * sin * R, mix(lo, hi, 0.5 + 0.5 * R * cos), z]
  }
  body.surface((stations.length - 1) * 4, 128, pos, paint, uv)
  // Reuse the exact skin coordinates on the hinged door. This keeps the
  // stripes, panel joints and rivets continuous at the moving seam.
  const leaf = (u, v) => {
    const z = -2.081 + u,
      y = -0.207 + 0.7 * v
    return [-skin172(z, y) - 0.001, y, z]
  }
  body.surface(24, 30, leaf, [1, 1, 1, 12], uv)
  const ivory = [0.95, 0.956, 0.966],
    navy = [0.06, 0.079, 0.102],
    silver = [0.61, 0.63, 0.69, 3]
  // Two fixed textured treads, mounted ahead of the gear legs.
  for (const side of [-1, 1]) {
    const step = (x, y, z) => [side * x, y, z]
    for (const z of [-1.66, -1.34]) {
      body.tube(step(0.467, -0.32, z), step(0.907, -0.696, z), 0.036, ivory, 0.023)
      body.tube(step(0.51, -0.349, z + 0.034), step(0.683, -0.686, z), 0.018, silver)
      body.tube(step(0.681, -0.695, z), step(0.946, -0.695, z), 0.026, navy)
    }
    body.surface(1, 1, (u, v) => step(0.685 + u * 0.263, -0.677, -1.683 + v * 0.369), navy)
    for (let k = 0; k < 10; k++) {
      const x = 0.689 + k * 0.028
      body.tube(step(x, -0.67, -1.68), step(x, -0.67, -1.32), 0.006, silver, 0.006, 7)
    }
    body.tube(step(0.941, -0.685, -1.68), step(0.941, -0.685, -1.32), 0.017, ivory)
    for (const z of [-2.37, -2.245]) {
      body.tube(step(0.598, 0.22, z), step(0.618, 0.474, z), 0.005, silver)
    }
    // Door rails and latch for the simpler closed-door chase-view skin.
    for (const z of [-2.081, -1.082]) {
      for (let i = 0; i < 20; i++) {
        const p = (k) => step(skin172(z, -0.204 + 0.061 * k) + 0.003, -0.204 + 0.061 * k, z)
        body.tube(p(i), p(i + 1), 0.0038, navy, 0.0038, 6)
      }
    }
  }
}
export const windows172 = `
float port172(vec2 p,vec2 extent) {
  vec2 d=abs(p)-extent+.064;
  return length(max(d,vec2(0.)))+min(0.,max(d.x,d.y))-.064;
}
`
