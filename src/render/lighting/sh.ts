// Pure CPU helpers (unit-tested) mirroring GLSL math of the lighting stage:
//  - order-2 real spherical harmonics (9 coeffs) used for the directional sky irradiance
//    (SKYSH_FS projects the sky-view LUT, LIGHTING_FS evaluates shIrradiance()),
//  - the light-path segment through the cumulus layer used by the volumetric cloud shadow,
//  - the "opposite slope" normal used for the directional terrain bounce.
// World frame: +Y up. The basis is the standard real SH basis with the zonal axis on +Y.

/** Real SH basis Y_i(d), i = 0..8, for a unit direction (x, y, z). Mirrors shBasis() in SKYSH_FS. */
export function shBasis(out: number[], x: number, y: number, z: number): number[] {
  out[0] = 0.282095;
  out[1] = 0.488603 * x;
  out[2] = 0.488603 * y;
  out[3] = 0.488603 * z;
  out[4] = 1.092548 * x * y;
  out[5] = 1.092548 * y * z;
  out[6] = 0.315392 * (3 * y * y - 1);
  out[7] = 1.092548 * x * z;
  out[8] = 0.546274 * (x * x - z * z);
  return out;
}

/** Cosine-lobe convolution factors per band (Ramamoorthi & Hanrahan 2001). */
export const SH_BAND_IRRADIANCE = [Math.PI, (2 * Math.PI) / 3, Math.PI / 4] as const;
const BAND = [0, 1, 1, 1, 2, 2, 2, 2, 2];

/** Same quadrature as SKYSH_FS (upper hemisphere only, mid-point rule in theta/phi). */
export const SKY_SH_THETA_STEPS = 16;
export const SKY_SH_PHI_STEPS = 32;

/**
 * Project a scalar radiance function over the UPPER hemisphere onto SH (radiance below the
 * horizon = 0 – the terrain bounce is handled separately). Mirrors SKYSH_FS.
 */
export function projectUpperHemisphere(radiance: (x: number, y: number, z: number) => number, nt = SKY_SH_THETA_STEPS, np = SKY_SH_PHI_STEPS): number[] {
  const c = new Array(9).fill(0);
  const Y: number[] = new Array(9);
  const dT = Math.PI / 2 / nt, dP = (2 * Math.PI) / np;
  for (let a = 0; a < nt; a++) {
    const th = (a + 0.5) * dT, st = Math.sin(th), ct = Math.cos(th);
    const w = st * dT * dP;
    for (let b = 0; b < np; b++) {
      const ph = (b + 0.5) * dP;
      const x = st * Math.cos(ph), y = ct, z = st * Math.sin(ph);
      const L = radiance(x, y, z) * w;
      shBasis(Y, x, y, z);
      for (let i = 0; i < 9; i++) c[i] += L * Y[i];
    }
  }
  return c;
}

/** Irradiance E(n) of SH radiance coefficients on a surface with unit normal n (clamped ≥ 0). Mirrors shIrradiance(). */
export function shIrradiance(c: ArrayLike<number>, nx: number, ny: number, nz: number): number {
  const Y: number[] = new Array(9);
  shBasis(Y, nx, ny, nz);
  let e = 0;
  for (let i = 0; i < 9; i++) e += SH_BAND_IRRADIANCE[BAND[i]] * c[i] * Y[i];
  return Math.max(0, e);
}

/**
 * Segment [t0, t1] (m along the light direction) of a ray starting at altitude y that lies inside
 * the cloud layer [base, top]; light elevation is clamped to minLy and the segment to maxLen.
 * Returns null when the point is above the layer (no shadow). Mirrors cloudShadowVolume().
 */
export function cloudLayerSegment(y: number, ly: number, base: number, top: number, minLy = 0.02, maxLen = 24000): [number, number] | null {
  top = Math.max(top, base + 50);
  if (y >= top) return null;
  const L = Math.max(ly, minLy);
  const t0 = Math.max(base - y, 0) / L;
  const t1 = Math.min((top - y) / L, t0 + maxLen);
  return [t0, t1];
}

/**
 * Normal of the terrain a surface with normal n "looks at" (the opposite slope across a valley,
 * or the ground below for downward normals): mirrored horizontally and tilted towards +Y. Mirrors
 * the GLSL in LIGHTING_FS (k = BOUNCE_TILT).
 */
export const BOUNCE_TILT = 0.8;
export function oppositeSlopeNormal(out: number[], nx: number, _ny: number, nz: number, k = BOUNCE_TILT): number[] {
  const x = -nx * k, y = 1, z = -nz * k;
  const l = Math.hypot(x, y, z);
  out[0] = x / l; out[1] = y / l; out[2] = z / l;
  return out;
}

/** Multi-bounce AO approximation (Jimenez et al. 2016, GTAO). Mirrors aoMultiBounce(). */
export function aoMultiBounce(ao: number, albedo: number) {
  const a = 2.0404 * albedo - 0.3324;
  const b = -4.7951 * albedo + 0.6417;
  const c = 2.7552 * albedo + 0.6903;
  return Math.max(ao, ((ao * a + b) * ao + c) * ao);
}

/** SSAO world radius (m) at view distance dist. Mirrors SSAO_FS. */
export function ssaoRadius(dist: number, nearScale = 1, farFraction = 0.02) {
  return Math.max(Math.min(Math.max(dist * 0.05 * nearScale, 0.12), 3.0), dist * farFraction);
}
