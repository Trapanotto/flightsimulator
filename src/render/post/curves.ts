// Pure CPU mirrors (unit-tested) of the tone-curve / bloom math in shaders.ts. Keep in sync.

/** AgX log2 encoding range (Troy Sobotka / Wrensch fit). */
export const AGX_MIN_EV = -12.47393;
export const AGX_MAX_EV = 4.026069;
/** Position of scene middle grey (0.18) in AgX's normalised log space. */
export const AGX_PIVOT = (Math.log2(0.18) - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV);

/**
 * Soft-knee limiter for the bloom input (exposed luminance): identity below `knee`, then an
 * exponential shoulder that approaches `max` (C1-continuous). Mirrors bloomLimit() in DOWN_FS.
 */
export function bloomSoftKnee(l: number, knee: number, max: number) {
  if (l <= knee) return l;
  const r = Math.max(max - knee, 1e-4);
  return knee + r * (1 - Math.exp(-(l - knee) / r));
}

/**
 * Mid-tone contrast in AgX log space: a Gaussian-windowed linear stretch around the middle-grey
 * pivot. Identity at both ends (no clipping of snow / deep shadows), slope = contrast at the pivot.
 * Monotonic for contrast < ~3.2. Mirrors agxMidContrast() in TONEMAP_FS.
 */
export function agxMidContrast(v: number, contrast: number, sigma = 0.2, pivot = AGX_PIVOT) {
  const x = v - pivot;
  return v + (contrast - 1) * x * Math.exp(-(x * x) / (sigma * sigma));
}

/**
 * Local-contrast gain in stops for a pixel `d` stops brighter than its blurred neighbourhood:
 * strongest around ±σ, fading for large differences (silhouettes → no halos). Mirrors TONEMAP_FS.
 */
export function localContrastStops(d: number, strength: number, sigma = 1.25) {
  const dc = Math.max(-4, Math.min(4, d));
  return strength * dc * Math.exp(-(dc * dc) / (2 * sigma * sigma));
}

/** Saturation weight of the AgX look: full in the mid-tones, 0 in deep shadows and highlights. */
export function midSaturationMask(l: number) {
  const s = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  return s(0.02, 0.18, l) * (1 - s(0.6, 0.95, l));
}

// ------------------------------------------------------------------ white balance (Bradford CAT)
const M_RGB2XYZ = [0.4124, 0.3576, 0.1805, 0.2126, 0.7152, 0.0722, 0.0193, 0.1192, 0.9505];
const M_XYZ2RGB = [3.2406, -1.5372, -0.4986, -0.9689, 1.8758, 0.0415, 0.0557, -0.204, 1.057];
const M_BFD = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
const M_BFD_INV = [0.9869929, -0.1470543, 0.1599627, 0.4323053, 0.5183603, 0.0492912, -0.0085287, 0.0400428, 0.9684867];
/** Row-major 3x3 product a·b. */
function mul3(a: number[], b: number[]): number[] {
  const o = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return o;
}
function apply3(m: ArrayLike<number>, v: ArrayLike<number>): number[] {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}
const BASE_IN = mul3(M_BFD, M_RGB2XYZ);
const BASE_OUT = mul3(M_XYZ2RGB, M_BFD_INV);
const lumRgb = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * Camera white balance: Bradford chromatic adaptation (linear sRGB, D65 white) from the scene
 * illuminant `illum` to white, applied with degree 0..1 (incomplete adaptation keeps a hint of the
 * illuminant – sunlit grey stays neutral-to-slightly-warm). Luminance of the illuminant is preserved.
 * Writes a ROW-major 3x3 into `out` (upload with transpose / as GLSL mat3 column-major of the transpose).
 */
export function whiteBalanceMatrix(out: number[] | Float32Array, illum: ArrayLike<number>, degree: number) {
  const Y = lumRgb(illum);
  const d = Math.min(1, Math.max(0, degree));
  if (!(Y > 1e-9) || d <= 0) { for (let i = 0; i < 9; i++) out[i] = i % 4 === 0 ? 1 : 0; return out; }
  const src = apply3(BASE_IN, [illum[0] / Y, illum[1] / Y, illum[2] / Y]);
  const dst = apply3(BASE_IN, [1, 1, 1]);
  const D = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 3; i++) D[i * 4] = d * (dst[i] / Math.max(src[i], 1e-6)) + (1 - d);
  const m = mul3(BASE_OUT, mul3(D, BASE_IN));
  const k = Y / Math.max(lumRgb(apply3(m, illum)), 1e-9);
  for (let i = 0; i < 9; i++) out[i] = m[i] * k;
  return out;
}
export const applyMatrix3 = apply3;

// ------------------------------------------------------------------ AgX mirror (display-encoded sRGB-ish output)
const AGX_IN = [0.842479062253094, 0.0784335999999992, 0.0792237451477643, 0.0423282422610123, 0.878468636469772, 0.0791661274605434, 0.0423756549057051, 0.0784336, 0.879142973793104];
const AGX_OUT = [1.19687900512017, -0.0980208811401368, -0.0990297440797205, -0.0528968517574562, 1.15190312990417, -0.0989611768448433, -0.0529716355144438, -0.0980434501171241, 1.15107367264116];
function agxPoly(x: number) {
  const x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
/** Full tone curve of TONEMAP_FS for an exposed linear rgb (no grading/vignette): returns sRGB-encoded 0..1. */
export function toneMap(rgb: ArrayLike<number>, o: { midContrast: number; midWidth: number; saturation: number; power: number; blackPoint: number; night?: number; scotopic?: number; nightHighlightSlope?: number }) {
  const night = o.night ?? 0;
  const inp = night > 0 ? nightVision(rgb, night, o.scotopic ?? NIGHT_LOOK.scotopic, o.nightHighlightSlope ?? NIGHT_LOOK.highlightSlope) : Array.from(rgb);
  let v = apply3(AGX_IN, inp).map((c) => {
    const e = Math.min(AGX_MAX_EV, Math.max(AGX_MIN_EV, Math.log2(Math.max(c, 1e-10))));
    const n = (e - AGX_MIN_EV) / (AGX_MAX_EV - AGX_MIN_EV);
    return agxPoly(Math.min(1, Math.max(0, agxMidContrast(n, o.midContrast, o.midWidth))));
  });
  const l = lumRgb(v);
  v = v.map((c) => Math.pow(Math.max(c, 0), o.power));
  const lp = Math.pow(Math.max(l, 0), o.power);
  const sat = 1 + (o.saturation - 1) * midSaturationMask(lp);
  v = v.map((c) => lp + sat * (c - lp));
  v = apply3(AGX_OUT, v);
  return v.map((c) => {
    let t = Math.pow(Math.min(1, Math.max(0, c)), 2.2);
    const bp = o.blackPoint * (1 - NIGHT_LOOK.blackPointFade * night);
    t = Math.max(t - bp, 0) / (1 - bp);
    return t <= 0.0031308 ? t * 12.92 : 1.055 * Math.pow(t, 1 / 2.4) - 0.055;
  });
}

// ------------------------------------------------------------------ exposure model (ADAPT_FS)
/**
 * Steady-state exposure for a metered log-average luminance `avg` and linear mean `mean`
 * (engine radiance units). Mirrors ADAPT_FS: highlight cap, range clamp, key/compensation, ceiling.
 */
export function steadyExposure(avg: number, mean: number, s: ExposureCurve & { minLuminance: number; maxLuminance: number; highlightCapStops: number }) {
  let L = Math.log2(avg);
  L = Math.max(L, Math.log2(Math.max(mean, 1e-9)) - s.highlightCapStops);
  L = Math.min(Math.log2(s.maxLuminance), Math.max(Math.log2(s.minLuminance), L));
  return exposureFromLog2(L, s);
}

export interface ExposureCurve { exposureKey: number; exposureCompensation: number; nightCompensation: number; nightKneeLog2: number; maxExposure: number }
/**
 * Exposure for an adapted log2 luminance: key / L^c (c < 1: bright scenes stay brighter than grey,
 * dark ones darker). Below the night knee the slope steepens to `nightCompensation` (dark
 * adaptation lifts the night more, but a moonless night stays ≈ 3.5 stops below day middle grey).
 * Continuous at the knee; ceiling maxExposure. Mirrors ADAPT_FS.
 */
export function exposureFromLog2(L: number, s: ExposureCurve) {
  const lk = s.nightKneeLog2;
  const logE = L >= lk ? -s.exposureCompensation * L : -s.exposureCompensation * lk - s.nightCompensation * (L - lk);
  return Math.min(s.maxExposure, s.exposureKey * Math.pow(2, logE));
}

/** Adaptation rate (1/s) towards a target `d` stops away (ADAPT_FS): large jumps converge much faster. */
export function adaptRate(d: number, up: number, down: number) {
  return d > 0 ? up * (1 + Math.max(0, d - 1.5)) : down * (1 + 0.5 * Math.max(0, -d - 2));
}

// ------------------------------------------------------------------ histogram meter (ADAPT_FS)
/** Log-luminance histogram of the exposure meter: 48 bins of 0.75 stops over [−20, 16] (log2 L). */
export const METER = { bins: 48, minLog2: -20, maxLog2: 16 } as const;

/**
 * Percentile-band meter (mirrors ADAPT_FS): weighted log2-luminance samples are binned; the band
 * between the `low` and `high` weight fractions (e.g. 0.3 … 0.9) is averaged – the darkest 30 %
 * (deep shadow, black sky) and the brightest 10 % (lamps, sun disc, emissive signs) are ignored.
 * Each bin keeps its exact log and linear sums, so the result is exact up to the partial bins.
 * Returns the band's log-average (linear) and its linear mean (for the highlight cap).
 */
export function meterBand(log2L: ArrayLike<number>, weight: ArrayLike<number>, low: number, high: number) {
  const B = METER.bins, invW = B / (METER.maxLog2 - METER.minLog2);
  const hw = new Float64Array(B), hl = new Float64Array(B), hm = new Float64Array(B);
  let total = 0;
  for (let i = 0; i < log2L.length; i++) {
    const w = weight[i], l = log2L[i];
    const b = Math.min(B - 1, Math.max(0, Math.floor((l - METER.minLog2) * invW)));
    hw[b] += w; hl[b] += w * l; hm[b] += w * Math.pow(2, l); total += w;
  }
  const lo = low * total, hi = high * total;
  let cum = 0, sw = 0, sl = 0, sm = 0;
  for (let b = 0; b < B; b++) {
    const w = hw[b];
    const take = Math.min(w, Math.max(0, Math.min(cum + w, hi) - Math.max(cum, lo)));
    if (take > 0) { const f = take / w; sw += take; sl += hl[b] * f; sm += hm[b] * f; }
    cum += w;
  }
  return { avg: sw > 0 ? Math.pow(2, sl / sw) : 1, mean: sw > 0 ? sm / sw : 1 };
}

// ------------------------------------------------------------------ night vision (TONEMAP_FS)
/**
 * Dark adaptation look. `night` (0..1) follows the ADAPTED log2 luminance: 0 above `high`
 * (twilight), 1 below `low` (moonless night). Then
 *  - highlights more than `knee` stops above middle grey are compressed to `highlightSlope`
 *    stops per stop (the eye adapts locally to lamps: floodlights keep their colour, the dark
 *    scene keeps its exposure),
 *  - dim parts are seen by the rods (mesopic): desaturated towards the scotopic luminance (reds
 *    darken – Purkinje shift) with a slight blue cast; bright parts stay photopic (cones).
 */
export const NIGHT_LOOK = {
  low: -13, high: -9, scotopic: 0.95, knee: 2, highlightSlope: 0.4,
  /** Fraction of the display black point removed at full night (the toe holds the night scene). */
  blackPointFade: 0.85,
  /** Scotopic luminous efficiency V'(λ) projected on linear sRGB, normalised (white → 1). */
  rod: [-0.071, 0.645, 0.427] as const,
  /** Luminance-normalised blue cast of rod vision. */
  tint: [0.894, 1.009, 1.209] as const,
  /** Exposed luminance range over which vision goes from rods (below) to cones (above). */
  mesopic: [0.03, 0.5] as const,
} as const;

/** Night factor from the adapted log2 luminance (TONEMAP_FS). */
export function nightAmount(adaptedLog2: number, low: number = NIGHT_LOOK.low, high: number = NIGHT_LOOK.high) {
  const t = Math.min(1, Math.max(0, (adaptedLog2 - low) / (high - low)));
  return 1 - t * t * (3 - 2 * t);
}

/** Highlight compression + mesopic vision for an EXPOSED linear rgb (TONEMAP_FS nightVision()). */
export function nightVision(rgb: ArrayLike<number>, night: number, scotopic: number = NIGHT_LOOK.scotopic, slope: number = NIGHT_LOOK.highlightSlope): number[] {
  const N = NIGHT_LOOK;
  let c = [rgb[0], rgb[1], rgb[2]];
  let l = lumRgb(c);
  const e = Math.log2(Math.max(l, 1e-10) / 0.18) - N.knee;
  if (e > 0) {
    const k = Math.pow(2, e * ((1 + (slope - 1) * night) - 1));
    c = c.map((x) => x * k); l *= k;
  }
  const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const m = scotopic * night * (1 - sm(N.mesopic[0], N.mesopic[1], l));
  const rod = Math.max(0, N.rod[0] * c[0] + N.rod[1] * c[1] + N.rod[2] * c[2]);
  return c.map((x, i) => x + (rod * N.tint[i] - x) * m);
}

