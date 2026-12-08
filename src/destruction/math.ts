// Small double-precision helpers for the debris solver (column-major 4×4, quaternions [x,y,z,w]).
// Everything writes into caller-provided outputs: no allocations in hot paths.

export type D16 = Float64Array;

/** Deterministic xorshift-style RNG (0..1). Seeded per crash so breakups are reproducible. */
export class Rng {
  private s: number;
  constructor(seed: number) { this.s = (seed >>> 0) || 0x2545f491; }
  seed(seed: number) { this.s = (seed >>> 0) || 0x2545f491; }
  next(): number {
    let x = this.s;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    this.s = x;
    return x / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  /** Signed −1..1. */
  sgn() { return this.next() * 2 - 1; }
}

/** Hash a few floats into a 32-bit seed. */
export function seedFrom(...v: number[]): number {
  let h = 0x811c9dc5;
  for (const x of v) {
    const k = Math.floor(x * 1000) | 0;
    h ^= k; h = Math.imul(h, 0x01000193) >>> 0;
    h ^= h >>> 15;
  }
  return h >>> 0;
}

export function m4Identity(o: D16): D16 { o.fill(0); o[0] = o[5] = o[10] = o[15] = 1; return o; }

/** o = a · b (o may alias neither). */
export function m4Mul(o: D16, a: ArrayLike<number>, b: ArrayLike<number>): D16 {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    o[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    o[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    o[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    o[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return o;
}

/** Inverse of a rigid transform (rotation + translation). */
export function m4InvRigid(o: D16, m: ArrayLike<number>): D16 {
  const tx = m[12], ty = m[13], tz = m[14];
  o[0] = m[0]; o[1] = m[4]; o[2] = m[8]; o[3] = 0;
  o[4] = m[1]; o[5] = m[5]; o[6] = m[9]; o[7] = 0;
  o[8] = m[2]; o[9] = m[6]; o[10] = m[10]; o[11] = 0;
  o[12] = -(o[0] * tx + o[4] * ty + o[8] * tz);
  o[13] = -(o[1] * tx + o[5] * ty + o[9] * tz);
  o[14] = -(o[2] * tx + o[6] * ty + o[10] * tz);
  o[15] = 1;
  return o;
}

/** General 4×4 inverse (affine matrices from animation may carry scale). Returns false if singular. */
export function m4Invert(o: D16, m: ArrayLike<number>): boolean {
  // affine inverse: [A t]^-1 = [A^-1, -A^-1 t]
  const a00 = m[0], a01 = m[4], a02 = m[8], a10 = m[1], a11 = m[5], a12 = m[9], a20 = m[2], a21 = m[6], a22 = m[10];
  const c00 = a11 * a22 - a12 * a21, c01 = a02 * a21 - a01 * a22, c02 = a01 * a12 - a02 * a11;
  const det = a00 * c00 + a10 * c01 + a20 * c02;
  if (Math.abs(det) < 1e-12) return false;
  const id = 1 / det;
  const i00 = c00 * id, i01 = c01 * id, i02 = c02 * id;
  const i10 = (a12 * a20 - a10 * a22) * id, i11 = (a00 * a22 - a02 * a20) * id, i12 = (a02 * a10 - a00 * a12) * id;
  const i20 = (a10 * a21 - a11 * a20) * id, i21 = (a01 * a20 - a00 * a21) * id, i22 = (a00 * a11 - a01 * a10) * id;
  const tx = m[12], ty = m[13], tz = m[14];
  o[0] = i00; o[1] = i10; o[2] = i20; o[3] = 0;
  o[4] = i01; o[5] = i11; o[6] = i21; o[7] = 0;
  o[8] = i02; o[9] = i12; o[10] = i22; o[11] = 0;
  o[12] = -(i00 * tx + i01 * ty + i02 * tz);
  o[13] = -(i10 * tx + i11 * ty + i12 * tz);
  o[14] = -(i20 * tx + i21 * ty + i22 * tz);
  o[15] = 1;
  return true;
}

/** Rigid pose matrix from quaternion + translation. */
export function m4FromQuatPos(o: D16, q: ArrayLike<number>, x: number, y: number, z: number): D16 {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2, wx = qw * x2, wy = qw * y2, wz = qw * z2;
  o[0] = 1 - (yy + zz); o[1] = xy + wz; o[2] = xz - wy; o[3] = 0;
  o[4] = xy - wz; o[5] = 1 - (xx + zz); o[6] = yz + wx; o[7] = 0;
  o[8] = xz + wy; o[9] = yz - wx; o[10] = 1 - (xx + yy); o[11] = 0;
  o[12] = x; o[13] = y; o[14] = z; o[15] = 1;
  return o;
}

/** Rotation part of a (possibly slightly scaled) matrix → unit quaternion. */
export function m4ToQuat(o: Float64Array, m: ArrayLike<number>, off = 0): Float64Array {
  // normalise columns to strip scale
  const sx = Math.hypot(m[0], m[1], m[2]) || 1, sy = Math.hypot(m[4], m[5], m[6]) || 1, sz = Math.hypot(m[8], m[9], m[10]) || 1;
  const m00 = m[0] / sx, m10 = m[1] / sx, m20 = m[2] / sx;
  const m01 = m[4] / sy, m11 = m[5] / sy, m21 = m[6] / sy;
  const m02 = m[8] / sz, m12 = m[9] / sz, m22 = m[10] / sz;
  const tr = m00 + m11 + m22;
  let x: number, y: number, z: number, w: number;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = 0.25 * s; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s; x = 0.25 * s; y = (m01 + m10) / s; z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s; x = (m01 + m10) / s; y = 0.25 * s; z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = 0.25 * s;
  }
  const l = Math.hypot(x, y, z, w) || 1;
  o[off] = x / l; o[off + 1] = y / l; o[off + 2] = z / l; o[off + 3] = w / l;
  return o;
}

/** o = M · p (point). */
export function m4Point(o: Float64Array, m: ArrayLike<number>, x: number, y: number, z: number, off = 0): Float64Array {
  o[off] = m[0] * x + m[4] * y + m[8] * z + m[12];
  o[off + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  o[off + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  return o;
}

/** o = q ⊗ v ⊗ q* (rotate vector). */
export function qRot(o: Float64Array, q: ArrayLike<number>, x: number, y: number, z: number, off = 0): Float64Array {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  o[off] = x + qw * tx + (qy * tz - qz * ty);
  o[off + 1] = y + qw * ty + (qz * tx - qx * tz);
  o[off + 2] = z + qw * tz + (qx * ty - qy * tx);
  return o;
}
/** Rotate by the conjugate (world → body). */
export function qRotInv(o: Float64Array, q: ArrayLike<number>, x: number, y: number, z: number, off = 0): Float64Array {
  const qx = -q[0], qy = -q[1], qz = -q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  o[off] = x + qw * tx + (qy * tz - qz * ty);
  o[off + 1] = y + qw * ty + (qz * tx - qx * tz);
  o[off + 2] = z + qw * tz + (qx * ty - qy * tx);
  return o;
}

/** Integrate orientation by world angular velocity w over dt (q ← exp(w dt/2) q). */
export function qIntegrate(q: Float64Array, wx: number, wy: number, wz: number, dt: number) {
  const ang = Math.hypot(wx, wy, wz) * dt;
  if (ang < 1e-12) return;
  const s = Math.sin(ang * 0.5) / (ang / dt), c = Math.cos(ang * 0.5);
  const ax = wx * s, ay = wy * s, az = wz * s;
  const x = q[0], y = q[1], z = q[2], w = q[3];
  q[0] = c * x + ax * w + ay * z - az * y;
  q[1] = c * y - ax * z + ay * w + az * x;
  q[2] = c * z + ax * y - ay * x + az * w;
  q[3] = c * w - ax * x - ay * y - az * z;
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
}

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const saturate = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smooth = (a: number, b: number, x: number) => { const t = saturate((x - a) / (b - a)); return t * t * (3 - 2 * t); };
