// Cascaded shadow map fitting (pure CPU math, unit-tested).
// Cascades are bounding spheres of frustum slices (rotation invariant → stable),
// snapped to the shadow texel grid in WORLD space (double precision) and turned
// into camera-relative (rel space, no curvature) view-projection matrices.

/** Persistent state of one cascade: everything needed to rebuild its matrix for any camera position. */
export interface CascadeState {
  /** Sphere centre (world, metres, doubles). */
  center: Float64Array;
  /** Light basis: right, up, towards-light (unit, world). */
  right: Float64Array;
  up: Float64Array;
  light: Float64Array;
  /** Half extent of the ortho box (m). */
  radius: number;
  /** Extension of the box towards the light (m) – catches tall casters outside the sphere. */
  extTowardsLight: number;
  /** Shadow map resolution (px). */
  size: number;
}

export function createCascadeState(size: number): CascadeState {
  return {
    center: new Float64Array(3), right: new Float64Array([1, 0, 0]), up: new Float64Array([0, 1, 0]),
    light: new Float64Array([0, 0, 1]), radius: 1, extTowardsLight: 1, size,
  };
}

export interface CascadeFitInput {
  /** Camera world position (doubles). */
  camPos: ArrayLike<number>;
  /** Unit camera forward (world). */
  forward: ArrayLike<number>;
  tanHalfX: number;
  tanHalfY: number;
  /** Slice distances along the view axis (m). */
  near: number;
  far: number;
  /** Unit vector TOWARDS the light (world). */
  lightDir: ArrayLike<number>;
  /** Max caster height above receivers (m) used to extend the box towards a low light. Default 5000. */
  casterHeight?: number;
  /** Cap for the extension towards the light (m). Default 250 km. */
  maxExtension?: number;
}

/** Bounding sphere of a symmetric frustum slice: returns [centre distance along forward, radius]. */
export function sliceBoundingSphere(near: number, far: number, tanX: number, tanY: number): [number, number] {
  const k2 = tanX * tanX + tanY * tanY;
  let d = ((far + near) * (1 + k2)) / 2;
  if (d > far) d = far;
  const r = Math.sqrt((d - near) * (d - near) + near * near * k2);
  const rFar = Math.sqrt((far - d) * (far - d) + far * far * k2);
  return [d, Math.max(r, rFar)];
}

/** Fit a cascade (updates `s` in place). */
export function fitCascade(s: CascadeState, inp: CascadeFitInput) {
  const [d, r0] = sliceBoundingSphere(inp.near, inp.far, inp.tanHalfX, inp.tanHalfY);
  // Quantise radius (1/8 octave steps) so it only changes when fov changes noticeably.
  const radius = Math.pow(2, Math.ceil(Math.log2(r0 * 1.01) * 8) / 8);
  const L = inp.lightDir;
  const ll = Math.hypot(L[0], L[1], L[2]) || 1;
  const lx = L[0] / ll, ly = L[1] / ll, lz = L[2] / ll;
  // Up reference: world Y unless the light is near the zenith.
  let ux = 0, uy = 1, uz = 0;
  if (Math.abs(ly) > 0.995) { ux = 0; uy = 0; uz = -1; }
  // right = normalize(upRef × L)
  let rx = uy * lz - uz * ly, ry = uz * lx - ux * lz, rz = ux * ly - uy * lx;
  const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
  // up = L × right
  const vx = ly * rz - lz * ry, vy = lz * rx - lx * rz, vz = lx * ry - ly * rx;
  s.light[0] = lx; s.light[1] = ly; s.light[2] = lz;
  s.right[0] = rx; s.right[1] = ry; s.right[2] = rz;
  s.up[0] = vx; s.up[1] = vy; s.up[2] = vz;
  s.radius = radius;
  const H = inp.casterHeight ?? 5000;
  const maxExt = inp.maxExtension ?? 250_000;
  s.extTowardsLight = Math.min(maxExt, Math.max(radius, H / Math.max(ly, 0.02) + radius * 0.25));

  const cp = inp.camPos, f = inp.forward;
  let cx = cp[0] + f[0] * d, cy = cp[1] + f[1] * d, cz = cp[2] + f[2] * d;
  // Snap the centre to the world-space texel grid of the light basis.
  const texel = (2 * radius) / s.size;
  const px = cx * rx + cy * ry + cz * rz;
  const py = cx * vx + cy * vy + cz * vz;
  const dx = Math.round(px / texel) * texel - px;
  const dy = Math.round(py / texel) * texel - py;
  cx += rx * dx + vx * dy; cy += ry * dx + vy * dy; cz += rz * dx + vz * dy;
  // Snap the depth too (keeps depth values of static casters constant while the camera moves).
  const pz = cx * lx + cy * ly + cz * lz;
  const dz = Math.round(pz / texel) * texel - pz;
  cx += lx * dz; cy += ly * dz; cz += lz * dz;
  s.center[0] = cx; s.center[1] = cy; s.center[2] = cz;
  return s;
}

/** Build the rel-space (world − camPos, no curvature) → shadow clip matrix of a cascade. */
export function cascadeViewProj(out: Float32Array, s: CascadeState, camPos: ArrayLike<number>) {
  const r = s.right, u = s.up, l = s.light;
  const cx = s.center[0] - camPos[0], cy = s.center[1] - camPos[1], cz = s.center[2] - camPos[2];
  const tx = -(r[0] * cx + r[1] * cy + r[2] * cz);
  const ty = -(u[0] * cx + u[1] * cy + u[2] * cz);
  const tz = -(l[0] * cx + l[1] * cy + l[2] * cz);
  // ortho: x,y in [-R, R]; view z in [-R (away from light), +ext (towards light)] → NDC z [1, -1]
  const R = s.radius, n = -s.extTowardsLight, f = R;
  const sx = 1 / R, sy = 1 / R, sz = -2 / (f - n), oz = -(f + n) / (f - n);
  // out = Ortho * View (column-major)
  out[0] = sx * r[0]; out[1] = sy * u[0]; out[2] = sz * l[0]; out[3] = 0;
  out[4] = sx * r[1]; out[5] = sy * u[1]; out[6] = sz * l[1]; out[7] = 0;
  out[8] = sx * r[2]; out[9] = sy * u[2]; out[10] = sz * l[2]; out[11] = 0;
  out[12] = sx * tx; out[13] = sy * ty; out[14] = sz * tz + oz; out[15] = 1;
  return out;
}

/** World-space size of one shadow texel (m). */
export const cascadeTexelSize = (s: CascadeState) => (2 * s.radius) / s.size;
/** Light-space depth range (m) covered by [0,1] depth. */
export const cascadeDepthRange = (s: CascadeState) => s.extTowardsLight + s.radius;

// ------------------------------------------------------------------ receiver bias (mirrors <shadows>)

/**
 * Receiver-side shadow bias, all in units of the cascade's texel size (so every cascade gets the
 * same bias in texels – a 0.1 m texel near cascade and a 100 m texel far cascade behave alike).
 *
 * - normal offset  `texel · (normalBase + normalSlope · sinθ)` along the GEOMETRIC normal: lifts the
 *   lookup point off the surface; for a plane this buys `offset / cosθ` of depth margin.
 * - constant + slope-scaled depth bias `texel · (depthBase + depthSlope · tanθ)`: covers the
 *   bilinear (2×2) compare footprint, whose texel centres sit up to one texel from the tap.
 * - receiver-plane depth bias: every PCF tap compares against the receiver plane extrapolated to
 *   the tap (`dz/duv` from the normal in light space), so the PCF radius adds NO acne on slopes.
 * θ = angle between the geometric normal and the light; tanθ is clamped to `maxTan`.
 */
export const SHADOW_BIAS = {
  normalBase: 0.5,
  normalSlope: 1.4,
  depthBase: 0.3,
  depthSlope: 0.25,
  maxTan: 6,
  /** Poisson PCF radius (texels). */
  pcfRadius: 1.6,
} as const;

/** Result of shadowLookup: light-space uv + depth (0..1) and the receiver-plane depth gradient. */
export interface ShadowLookup {
  u: number; v: number; z: number;
  /** d(depth01)/du, d(depth01)/dv of the receiver plane. */
  dzdu: number; dzdv: number;
}

/**
 * CPU mirror of `shadowCoord()` in the <shadows> chunk (src/render/lighting/chunks.ts).
 * @param mat  cascadeViewProj() matrix (rel → shadow clip)
 * @param s    cascade state (texel size, depth range, radius)
 * @param rel  flat rel-space receiver position
 * @param n    unit GEOMETRIC normal of the receiver
 * @param L    unit direction towards the light
 */
export function shadowLookup(out: ShadowLookup, mat: ArrayLike<number>, s: CascadeState, rel: ArrayLike<number>, n: ArrayLike<number>, L: ArrayLike<number>): ShadowLookup {
  const B = SHADOW_BIAS;
  const texel = cascadeTexelSize(s), range = cascadeDepthRange(s);
  const ndl = Math.min(1, Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]));
  const sinT = Math.sqrt(Math.max(1 - ndl * ndl, 0));
  const nlc = Math.max(ndl, 1 / Math.sqrt(1 + B.maxTan * B.maxTan));
  const tanT = Math.min(sinT / nlc, B.maxTan);
  const off = texel * (B.normalBase + B.normalSlope * sinT);
  const px = rel[0] + n[0] * off, py = rel[1] + n[1] * off, pz = rel[2] + n[2] * off;
  const m = mat;
  out.u = (m[0] * px + m[4] * py + m[8] * pz + m[12]) * 0.5 + 0.5;
  out.v = (m[1] * px + m[5] * py + m[9] * pz + m[13]) * 0.5 + 0.5;
  out.z = (m[2] * px + m[6] * py + m[10] * pz + m[14]) * 0.5 + 0.5 - (texel * (B.depthBase + B.depthSlope * tanT)) / range;
  // receiver plane: (m · (n, 0)).xy = (n·right, n·up) / R  →  d(depth01)/duv = 2R/range · (n·right, n·up) / (n·L)
  const R = s.radius;
  const nr = (m[0] * n[0] + m[4] * n[1] + m[8] * n[2]) * R;
  const nu = (m[1] * n[0] + m[5] * n[1] + m[9] * n[2]) * R;
  const k = (2 * R) / range / nlc;
  out.dzdu = nr * k;
  out.dzdv = nu * k;
  return out;
}
