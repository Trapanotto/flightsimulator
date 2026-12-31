export type Vec3 = [number, number, number]
/** Quaternion x, y, z, w. */
export type Quat = [number, number, number, number]
/** Column-major 4x4 matrix. */
export type Mat4 = Float32Array

export const DEG = Math.PI / 180
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
/** Frame-rate independent approach factor. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)

export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
export function cross(out: Vec3, a: Vec3, b: Vec3): Vec3 {
  const x = a[1] * b[2] - a[2] * b[1]
  const y = a[2] * b[0] - a[0] * b[2]
  const z = a[0] * b[1] - a[1] * b[0]
  out[0] = x
  out[1] = y
  out[2] = z
  return out
}
export function normalize(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1
  v[0] /= l
  v[1] /= l
  v[2] /= l
  return v
}

export function quatMul(out: Quat, a: Quat, b: Quat): Quat {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  out[0] = aw * bx + ax * bw + ay * bz - az * by
  out[1] = aw * by - ax * bz + ay * bw + az * bx
  out[2] = aw * bz + ax * by - ay * bx + az * bw
  out[3] = aw * bw - ax * bx - ay * by - az * bz
  return out
}
export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  q[0] /= l
  q[1] /= l
  q[2] /= l
  q[3] /= l
  return q
}
/** Rotates v by q (body to world for an attitude quaternion). */
export function rotate(out: Vec3, q: Quat, v: Vec3): Vec3 {
  const [x, y, z, w] = q
  const [vx, vy, vz] = v
  const tx = 2 * (y * vz - z * vy)
  const ty = 2 * (z * vx - x * vz)
  const tz = 2 * (x * vy - y * vx)
  out[0] = vx + w * tx + y * tz - z * ty
  out[1] = vy + w * ty + z * tx - x * tz
  out[2] = vz + w * tz + x * ty - y * tx
  return out
}
/** Rotates v by the inverse of q (world to body). */
export function unrotate(out: Vec3, q: Quat, v: Vec3): Vec3 {
  return rotate(out, [-q[0], -q[1], -q[2], q[3]], v)
}
/**
 * Attitude from heading (0 = north/-z, clockwise), pitch (nose up positive)
 * and bank (right wing down positive), all in radians.
 * Body axes: nose -z, right wing +x, up +y.
 */
export function quatFromEuler(out: Quat, heading: number, pitch: number, bank: number): Quat {
  const h = -heading / 2
  const p = pitch / 2
  const b = -bank / 2
  const yaw: Quat = [0, Math.sin(h), 0, Math.cos(h)]
  const pit: Quat = [Math.sin(p), 0, 0, Math.cos(p)]
  const rol: Quat = [0, 0, Math.sin(b), Math.cos(b)]
  quatMul(out, yaw, pit)
  return quatMul(out, out, rol)
}
/** Inverse of quatFromEuler: [heading 0..2pi, pitch, bank]. */
export function eulerFromQuat(q: Quat): Vec3 {
  const f = rotate([0, 0, 0], q, [0, 0, -1])
  const r = rotate([0, 0, 0], q, [1, 0, 0])
  const u = rotate([0, 0, 0], q, [0, 1, 0])
  let heading = Math.atan2(f[0], -f[2])
  if (heading < 0) heading += Math.PI * 2
  return [heading, Math.asin(clamp(f[1], -1, 1)), Math.atan2(-r[1], u[1])]
}

export function perspective(out: Mat4, fovY: number, aspect: number, near: number, far: number) {
  const f = 1 / Math.tan(fovY / 2)
  out.fill(0)
  out[0] = f / aspect
  out[5] = f
  out[10] = (far + near) / (near - far)
  out[11] = -1
  out[14] = (2 * far * near) / (near - far)
  return out
}
/** Rotation-only view matrix from a camera attitude quaternion (camera looks along -z). */
export function viewFromQuat(out: Mat4, q: Quat): Mat4 {
  const r = rotate([0, 0, 0], q, [1, 0, 0])
  const u = rotate([0, 0, 0], q, [0, 1, 0])
  const b = rotate([0, 0, 0], q, [0, 0, 1])
  out.set([r[0], u[0], b[0], 0, r[1], u[1], b[1], 0, r[2], u[2], b[2], 0, 0, 0, 0, 1])
  return out
}
export function modelMatrix(out: Mat4, q: Quat, t: Vec3, s = 1): Mat4 {
  const r = rotate([0, 0, 0], q, [s, 0, 0])
  const u = rotate([0, 0, 0], q, [0, s, 0])
  const b = rotate([0, 0, 0], q, [0, 0, s])
  out.set([...r, 0, ...u, 0, ...b, 0, ...t, 1])
  return out
}
export function mul4(out: Mat4, a: Mat4, b: Mat4): Mat4 {
  for (let c = 0; c < 16; c += 4) {
    const x = b[c]
    const y = b[c + 1]
    const z = b[c + 2]
    const w = b[c + 3]
    for (let r = 0; r < 4; r++) out[c + r] = a[r] * x + a[r + 4] * y + a[r + 8] * z + a[r + 12] * w
  }
  return out
}
export function invert4(out: Mat4, m: Mat4): Mat4 {
  const [a, b, c, d, e, f, g, h, i, j, k, l, n, o, p, q] = m
  const b0 = a * f - b * e
  const b1 = a * g - c * e
  const b2 = a * h - d * e
  const b3 = b * g - c * f
  const b4 = b * h - d * f
  const b5 = c * h - d * g
  const b6 = i * o - j * n
  const b7 = i * p - k * n
  const b8 = i * q - l * n
  const b9 = j * p - k * o
  const b10 = j * q - l * o
  const b11 = k * q - l * p
  const det = 1 / (b0 * b11 - b1 * b10 + b2 * b9 + b3 * b8 - b4 * b7 + b5 * b6)
  out[0] = (f * b11 - g * b10 + h * b9) * det
  out[1] = (c * b10 - b * b11 - d * b9) * det
  out[2] = (o * b5 - p * b4 + q * b3) * det
  out[3] = (k * b4 - j * b5 - l * b3) * det
  out[4] = (g * b8 - e * b11 - h * b7) * det
  out[5] = (a * b11 - c * b8 + d * b7) * det
  out[6] = (p * b2 - n * b5 - q * b1) * det
  out[7] = (i * b5 - k * b2 + l * b1) * det
  out[8] = (e * b10 - f * b8 + h * b6) * det
  out[9] = (b * b8 - a * b10 - d * b6) * det
  out[10] = (n * b4 - o * b2 + q * b0) * det
  out[11] = (j * b2 - i * b4 - l * b0) * det
  out[12] = (f * b7 - e * b9 - g * b6) * det
  out[13] = (a * b9 - b * b7 + c * b6) * det
  out[14] = (o * b1 - n * b3 - p * b0) * det
  out[15] = (i * b3 - j * b1 + k * b0) * det
  return out
}
