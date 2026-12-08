// Small math helpers for the character system (doubles, allocation-free where it matters).
import { qnormalize, type Quat, type Vec3 } from '../core/math';

/** Quaternion from an orthonormal basis (columns = images of body X, Y, Z). */
export function qFromBasis(out: Quat, x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>): Quat {
  const m00 = x[0], m10 = x[1], m20 = x[2];
  const m01 = y[0], m11 = y[1], m21 = y[2];
  const m02 = z[0], m12 = z[1], m22 = z[2];
  const tr = m00 + m11 + m22;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    out[3] = 0.25 * s; out[0] = (m21 - m12) / s; out[1] = (m02 - m20) / s; out[2] = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    out[3] = (m21 - m12) / s; out[0] = 0.25 * s; out[1] = (m01 + m10) / s; out[2] = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    out[3] = (m02 - m20) / s; out[0] = (m01 + m10) / s; out[1] = 0.25 * s; out[2] = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    out[3] = (m10 - m01) / s; out[0] = (m02 + m20) / s; out[1] = (m12 + m21) / s; out[2] = 0.25 * s;
  }
  return qnormalize(out, out);
}

/** Integrate an orientation by a WORLD-frame angular velocity w over dt. */
export function qIntegrateWorld(q: Quat, w: ArrayLike<number>, dt: number): Quat {
  const hx = 0.5 * dt * w[0], hy = 0.5 * dt * w[1], hz = 0.5 * dt * w[2];
  const x = q[0], y = q[1], z = q[2], qw = q[3];
  // dq = (w,0) * q  (world-frame rotation is a left multiplication)
  q[0] = x + hx * qw + hy * z - hz * y;
  q[1] = y + hy * qw + hz * x - hx * z;
  q[2] = z + hz * qw + hx * y - hy * x;
  q[3] = qw - hx * x - hy * y - hz * z;
  return qnormalize(q, q);
}

/** Rotation vector (axis * angle, world frame) taking orientation a to b: b = R * a. */
export function qErrorWorld(out: Vec3 | number[], a: Quat, b: Quat): Vec3 | number[] {
  // R = b * conj(a)
  const ax = -a[0], ay = -a[1], az = -a[2], aw = a[3];
  let x = b[3] * ax + b[0] * aw + b[1] * az - b[2] * ay;
  let y = b[3] * ay - b[0] * az + b[1] * aw + b[2] * ax;
  let z = b[3] * az + b[0] * ay - b[1] * ax + b[2] * aw;
  let w = b[3] * aw - b[0] * ax - b[1] * ay - b[2] * az;
  if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
  const s = Math.hypot(x, y, z);
  if (s < 1e-9) { out[0] = 2 * x; out[1] = 2 * y; out[2] = 2 * z; return out; }
  const ang = 2 * Math.atan2(s, w);
  out[0] = (x / s) * ang; out[1] = (y / s) * ang; out[2] = (z / s) * ang;
  return out;
}

/** Heading (0 = north/−Z, clockwise, rad) of a horizontal direction. */
export function headingOf(dx: number, dz: number): number {
  return Math.atan2(dx, -dz);
}

/** Heading of the body −Z axis of q (figure/aircraft convention). */
export function qHeading(q: Quat): number {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  // rotate (0,0,-1)
  const fx = -(2 * (x * z + w * y));
  const fz = -(1 - 2 * (x * x + y * y));
  return Math.atan2(fx, -fz);
}

/** Quaternion for a pure heading (rotation about +Y; heading clockwise from north). */
export function qYaw(out: Quat, heading: number): Quat {
  out[0] = 0; out[1] = Math.sin(-heading / 2); out[2] = 0; out[3] = Math.cos(-heading / 2);
  return out;
}

export function wrapAngle(a: number): number {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a < 0) a += 2 * Math.PI;
  return a - Math.PI;
}

/** Exponential approach factor for a time constant. */
export const approach = (dt: number, tau: number) => (tau <= 0 ? 1 : 1 - Math.exp(-dt / tau));

/** Move x towards target at a maximum rate (units/s). */
export function moveTowards(x: number, target: number, rate: number, dt: number): number {
  const d = target - x, s = rate * dt;
  return Math.abs(d) <= s ? target : x + Math.sign(d) * s;
}
