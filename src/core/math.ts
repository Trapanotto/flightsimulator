// Minimal math library. Vectors/quaternions are Float64Array (CPU precision for
// world coordinates), matrices are column-major Float32Array (GPU upload format).
// All functions write into `out` and return it; `out` may alias inputs unless noted.

export type Vec3 = Float64Array;
export type Quat = Float64Array; // [x, y, z, w]
export type Mat4 = Float32Array; // column-major 4x4

export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;

export const clamp = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const saturate = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = saturate((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Wrap angle to (-PI, PI]. */
export const wrapPi = (a: number) => {
  a = (a + Math.PI) % (2 * Math.PI);
  if (a <= 0) a += 2 * Math.PI;
  return a - Math.PI;
};

// ---------------------------------------------------------------- vec3
export const v3 = (x = 0, y = 0, z = 0): Vec3 => {
  const v = new Float64Array(3);
  v[0] = x; v[1] = y; v[2] = z;
  return v;
};
export const v3set = (out: Vec3, x: number, y: number, z: number) => { out[0] = x; out[1] = y; out[2] = z; return out; };
export const v3copy = (out: Vec3, a: ArrayLike<number>) => { out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; return out; };
export const v3add = (out: Vec3, a: Vec3, b: Vec3) => { out[0] = a[0] + b[0]; out[1] = a[1] + b[1]; out[2] = a[2] + b[2]; return out; };
export const v3sub = (out: Vec3, a: Vec3, b: Vec3) => { out[0] = a[0] - b[0]; out[1] = a[1] - b[1]; out[2] = a[2] - b[2]; return out; };
export const v3scale = (out: Vec3, a: Vec3, s: number) => { out[0] = a[0] * s; out[1] = a[1] * s; out[2] = a[2] * s; return out; };
/** out = a + b * s */
export const v3addScaled = (out: Vec3, a: Vec3, b: Vec3, s: number) => { out[0] = a[0] + b[0] * s; out[1] = a[1] + b[1] * s; out[2] = a[2] + b[2] * s; return out; };
export const v3dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const v3len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const v3dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const v3cross = (out: Vec3, a: Vec3, b: Vec3) => {
  const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  out[0] = x; out[1] = y; out[2] = z;
  return out;
};
export const v3normalize = (out: Vec3, a: Vec3) => {
  const l = Math.hypot(a[0], a[1], a[2]);
  const s = l > 1e-300 ? 1 / l : 0;
  out[0] = a[0] * s; out[1] = a[1] * s; out[2] = a[2] * s;
  return out;
};
export const v3lerp = (out: Vec3, a: Vec3, b: Vec3, t: number) => {
  out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t; out[2] = a[2] + (b[2] - a[2]) * t;
  return out;
};

// ---------------------------------------------------------------- quat
export const quat = (x = 0, y = 0, z = 0, w = 1): Quat => {
  const q = new Float64Array(4);
  q[0] = x; q[1] = y; q[2] = z; q[3] = w;
  return q;
};
export const qcopy = (out: Quat, a: ArrayLike<number>) => { out[0] = a[0]; out[1] = a[1]; out[2] = a[2]; out[3] = a[3]; return out; };
export const qidentity = (out: Quat) => { out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 1; return out; };
export const qfromAxisAngle = (out: Quat, axis: ArrayLike<number>, angle: number) => {
  const s = Math.sin(angle * 0.5);
  out[0] = axis[0] * s; out[1] = axis[1] * s; out[2] = axis[2] * s; out[3] = Math.cos(angle * 0.5);
  return out;
};
/** out = a * b (apply b first, then a). */
export const qmul = (out: Quat, a: Quat, b: Quat) => {
  const ax = a[0], ay = a[1], az = a[2], aw = a[3], bx = b[0], by = b[1], bz = b[2], bw = b[3];
  out[0] = aw * bx + ax * bw + ay * bz - az * by;
  out[1] = aw * by - ax * bz + ay * bw + az * bx;
  out[2] = aw * bz + ax * by - ay * bx + az * bw;
  out[3] = aw * bw - ax * bx - ay * by - az * bz;
  return out;
};
export const qconj = (out: Quat, a: Quat) => { out[0] = -a[0]; out[1] = -a[1]; out[2] = -a[2]; out[3] = a[3]; return out; };
export const qnormalize = (out: Quat, a: Quat) => {
  const l = Math.hypot(a[0], a[1], a[2], a[3]) || 1;
  out[0] = a[0] / l; out[1] = a[1] / l; out[2] = a[2] / l; out[3] = a[3] / l;
  return out;
};
/** Rotate vector v by quaternion q. */
export const qrotate = (out: Vec3, q: Quat, v: ArrayLike<number>) => {
  const x = v[0], y = v[1], z = v[2], qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
  out[0] = x + qw * tx + (qy * tz - qz * ty);
  out[1] = y + qw * ty + (qz * tx - qx * tz);
  out[2] = z + qw * tz + (qx * ty - qy * tx);
  return out;
};
export const qslerp = (out: Quat, a: Quat, b: Quat, t: number) => {
  let bx = b[0], by = b[1], bz = b[2], bw = b[3];
  let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let s0: number, s1: number;
  if (1 - cos > 1e-6) {
    const om = Math.acos(cos), sn = Math.sin(om);
    s0 = Math.sin((1 - t) * om) / sn; s1 = Math.sin(t * om) / sn;
  } else { s0 = 1 - t; s1 = t; }
  out[0] = s0 * a[0] + s1 * bx; out[1] = s0 * a[1] + s1 * by; out[2] = s0 * a[2] + s1 * bz; out[3] = s0 * a[3] + s1 * bw;
  return out;
};

const _AX = [1, 0, 0], _AY = [0, 1, 0], _AZ = [0, 0, 1];
const _q1 = quat(), _q2 = quat();
/**
 * Orientation (body -> world) from aviation angles, radians.
 * World: +X east, +Y up, +Z south. Body: +X right wing, +Y up, -Z nose.
 * heading: 0 = north, clockwise positive (east = +90deg). pitch: nose up positive.
 * roll: right wing down positive.
 */
export const qfromHPR = (out: Quat, heading: number, pitch: number, roll: number) => {
  qfromAxisAngle(out, _AY, -heading);
  qmul(out, out, qfromAxisAngle(_q1, _AX, pitch));
  qmul(out, out, qfromAxisAngle(_q2, _AZ, -roll));
  return out;
};
/** Inverse of qfromHPR. Returns [heading 0..2PI, pitch, roll]. */
export const qtoHPR = (q: Quat): [number, number, number] => {
  const f = qrotate(v3(), q, [0, 0, -1]); // nose
  const r = qrotate(v3(), q, [1, 0, 0]); // right wing
  const u = qrotate(v3(), q, [0, 1, 0]);
  let heading = Math.atan2(f[0], -f[2]);
  if (heading < 0) heading += 2 * Math.PI;
  const pitch = Math.asin(clamp(f[1], -1, 1));
  const roll = Math.atan2(-r[1], u[1]);
  return [heading, pitch, roll];
};

// ---------------------------------------------------------------- mat4
export const m4 = (): Mat4 => {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
};
export const m4identity = (out: Mat4) => { out.fill(0); out[0] = out[5] = out[10] = out[15] = 1; return out; };
export const m4copy = (out: Mat4, a: Mat4) => { out.set(a); return out; };
export const m4mul = (out: Mat4, a: Mat4, b: Mat4) => {
  const r = _mtmp;
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
    r[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    r[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    r[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    r[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  out.set(r);
  return out;
};
const _mtmp = new Float32Array(16);
/** Standard OpenGL perspective (clip z in -1..1). Depth precision is handled by log depth. */
export const m4perspective = (out: Mat4, fovY: number, aspect: number, near: number, far: number) => {
  const f = 1 / Math.tan(fovY / 2), nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect; out[5] = f; out[10] = (far + near) * nf; out[11] = -1; out[14] = 2 * far * near * nf;
  return out;
};
export const m4ortho = (out: Mat4, l: number, r: number, b: number, t: number, n: number, f: number) => {
  out.fill(0);
  out[0] = 2 / (r - l); out[5] = 2 / (t - b); out[10] = -2 / (f - n);
  out[12] = -(r + l) / (r - l); out[13] = -(t + b) / (t - b); out[14] = -(f + n) / (f - n); out[15] = 1;
  return out;
};
/** Rotation (+ optional translation, scale) matrix from quaternion. */
export const m4fromQuatPos = (out: Mat4, q: Quat, px = 0, py = 0, pz = 0, s = 1) => {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  out[0] = (1 - 2 * (yy + zz)) * s; out[1] = 2 * (xy + wz) * s; out[2] = 2 * (xz - wy) * s; out[3] = 0;
  out[4] = 2 * (xy - wz) * s; out[5] = (1 - 2 * (xx + zz)) * s; out[6] = 2 * (yz + wx) * s; out[7] = 0;
  out[8] = 2 * (xz + wy) * s; out[9] = 2 * (yz - wx) * s; out[10] = (1 - 2 * (xx + yy)) * s; out[11] = 0;
  out[12] = px; out[13] = py; out[14] = pz; out[15] = 1;
  return out;
};
export const m4translation = (out: Mat4, x: number, y: number, z: number) => { m4identity(out); out[12] = x; out[13] = y; out[14] = z; return out; };
export const m4scaling = (out: Mat4, x: number, y: number, z: number) => { m4identity(out); out[0] = x; out[5] = y; out[10] = z; return out; };
export const m4rotationAxis = (out: Mat4, axis: ArrayLike<number>, angle: number) => m4fromQuatPos(out, qfromAxisAngle(_q1, axis, angle));
/** View matrix looking from eye to target (right-handed, -Z forward). */
export const m4lookAt = (out: Mat4, eye: ArrayLike<number>, target: ArrayLike<number>, up: ArrayLike<number>) => {
  let zx = eye[0] - target[0], zy = eye[1] - target[1], zz = eye[2] - target[2];
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
};
/** General 4x4 inverse. Returns false if singular. */
export const m4invert = (out: Mat4, m: Mat4): boolean => {
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3], a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11], a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return false;
  det = 1 / det;
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det; out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det; out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det; out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det; out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det; out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det; out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det; out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det; out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return true;
};
/** Transform point (w=1); returns out (xyz, no perspective divide). */
export const m4transformPoint = (out: Vec3, m: Mat4, p: ArrayLike<number>) => {
  const x = p[0], y = p[1], z = p[2];
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  return out;
};
export const m4transformDir = (out: Vec3, m: Mat4, p: ArrayLike<number>) => {
  const x = p[0], y = p[1], z = p[2];
  out[0] = m[0] * x + m[4] * y + m[8] * z;
  out[1] = m[1] * x + m[5] * y + m[9] * z;
  out[2] = m[2] * x + m[6] * y + m[10] * z;
  return out;
};

// ---------------------------------------------------------------- frustum
/** Extract 6 normalized planes [a,b,c,d]*6 from a (camera-relative) view-projection matrix. */
export const frustumPlanes = (out: Float32Array, vp: Mat4) => {
  const r = (i: number, a: number, b: number, c: number, d: number) => {
    const l = Math.hypot(a, b, c) || 1;
    out[i * 4] = a / l; out[i * 4 + 1] = b / l; out[i * 4 + 2] = c / l; out[i * 4 + 3] = d / l;
  };
  r(0, vp[3] + vp[0], vp[7] + vp[4], vp[11] + vp[8], vp[15] + vp[12]); // left
  r(1, vp[3] - vp[0], vp[7] - vp[4], vp[11] - vp[8], vp[15] - vp[12]); // right
  r(2, vp[3] + vp[1], vp[7] + vp[5], vp[11] + vp[9], vp[15] + vp[13]); // bottom
  r(3, vp[3] - vp[1], vp[7] - vp[5], vp[11] - vp[9], vp[15] - vp[13]); // top
  r(4, vp[3] + vp[2], vp[7] + vp[6], vp[11] + vp[10], vp[15] + vp[14]); // near
  r(5, vp[3] - vp[2], vp[7] - vp[6], vp[11] - vp[10], vp[15] - vp[14]); // far
  return out;
};
/** Sphere (camera-relative center) vs frustum planes. skipFar ignores the far plane. */
export const sphereInFrustum = (planes: Float32Array, cx: number, cy: number, cz: number, radius: number, skipFar = true) => {
  const n = skipFar ? 5 : 6;
  for (let i = 0; i < n; i++) {
    if (planes[i * 4] * cx + planes[i * 4 + 1] * cy + planes[i * 4 + 2] * cz + planes[i * 4 + 3] < -radius) return false;
  }
  return true;
};
/** AABB (camera-relative min/max) vs frustum planes. */
export const aabbInFrustum = (planes: Float32Array, minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, skipFar = true) => {
  const n = skipFar ? 5 : 6;
  for (let i = 0; i < n; i++) {
    const a = planes[i * 4], b = planes[i * 4 + 1], c = planes[i * 4 + 2];
    const d = a * (a > 0 ? maxX : minX) + b * (b > 0 ? maxY : minY) + c * (c > 0 ? maxZ : minZ) + planes[i * 4 + 3];
    if (d < 0) return false;
  }
  return true;
};

// ---------------------------------------------------------------- random / noise helpers
/** Deterministic PRNG (mulberry32). */
export const makeRng = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
export const hash2 = (x: number, y: number) => {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
