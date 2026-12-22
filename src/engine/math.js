export const PI = Math.PI,
  RAD = PI / 180,
  DEG = 180 / PI
export const clamp = (v, low = 0, high = 1) => Math.max(low, Math.min(high, v))
export const mix = (a, b, t) => a + (b - a) * t
export const damp = (a, b, rate, dt) => mix(a, b, 1 - Math.exp(-rate * dt))
export const angle = (a) => Math.atan2(Math.sin(a), Math.cos(a))
/** @param {ArrayLike<number>} a @param {ArrayLike<number>} b @returns {[number, number, number]} */
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
/** @param {ArrayLike<number>} a @param {ArrayLike<number>} b @returns {[number, number, number]} */
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
/** @param {ArrayLike<number>} v @param {number} s @returns {[number, number, number]} */
export const mul = (v, s) => [v[0] * s, v[1] * s, v[2] * s]
/** @param {ArrayLike<number>} a @param {ArrayLike<number>} b @returns {number} */
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
/** @param {ArrayLike<number>} a @param {ArrayLike<number>} b @returns {[number, number, number]} */
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
/** @param {ArrayLike<number>} a @returns {[number, number, number]} */
export const norm = (a) => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1))
export function basis(heading, pitch = 0, roll = 0) {
  const h = Math.sin(heading),
    c = Math.cos(heading),
    s = Math.sin(pitch),
    p = Math.cos(pitch)
  const right = [c, 0, h],
    up = [-h * s, p, c * s],
    front = [p * h, s, -c * p]
  const a = Math.cos(roll),
    b = Math.sin(roll)
  return { r: add(mul(right, a), mul(up, -b)), u: add(mul(up, a), mul(right, b)), f: front }
}
/** @param {{ r: number[], u: number[], f: number[] }} b @param {ArrayLike<number>} v @returns {[number, number, number]} */
export const orient = (b, v) => add(add(mul(b.r, v[0]), mul(b.u, v[1])), mul(b.f, -v[2]))
export const cameraMatrix = ({ r, u, f }) => [r[0], u[0], f[0], r[1], u[1], f[1], r[2], u[2], f[2]]
export const modelMatrix = ({ r, u, f }) => [...r, ...u, ...mul(f, -1)]
export const step = (z) => 180 / 2 ** z
export function localGrid(lon, lat) {
  const east = 111320 * Math.cos(lat * RAD),
    north = 111150
  return {
    east,
    north,
    lon,
    lat,
    pos: (lng, lt, y = 0) => [(lng - lon) * east, y, (lat - lt) * north],
    geo: ([x, _y, z]) => [lon + x / east, lat - z / north],
    tile(z, x, y) {
      const d = step(z)
      return {
        x0: (x * d - 180 - lon) * east,
        z0: (lat - 90 + y * d) * north,
        w: d * east,
        h: d * north,
      }
    },
  }
}
