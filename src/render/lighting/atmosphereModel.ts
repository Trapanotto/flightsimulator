// CPU side of the physically based atmosphere (Hillaire 2020 style medium).
// Mirrors the GLSL medium in chunks.ts (<atmo_medium>) so env.sunColor / ambient
// computed here match what the LUT shaders render. All distances in km.

export const ATM_RG = 6371; // planet radius (km) – matches EARTH_R in <frame>
export const ATM_RT = 6471; // top of atmosphere (km)
export const RAYLEIGH_SCAT = [5.802e-3, 13.558e-3, 33.1e-3] as const; // 1/km at sea level
export const RAYLEIGH_H = 8; // km
export const OZONE_ABS = [0.65e-3, 1.881e-3, 0.085e-3] as const; // 1/km at the layer peak
export const OZONE_CENTER = 25; // km
export const OZONE_HALF_WIDTH = 15; // km
/**
 * Aerosol asymmetry. 0.7 = continental/rural boundary-layer aerosol (OPAC, AERONET climatology);
 * 0.8 (Hillaire's default) under-estimates side/back scattering ~1.75x, which left the low-level
 * haze dominated by Rayleigh blue instead of the neutral-whitish Mie haze seen on clear days.
 */
export const MIE_G = 0.7;
/** Top-of-atmosphere sun illuminance in engine radiometric units (noon sunColor ≈ 10 after extinction). */
export const SUN_E0 = [11.0, 11.0, 11.0] as const;
/**
 * Night radiometry (engine unit ≈ 10.9 klx). Real: civil twilight at −4° ≈ 30–40 lx, full moon
 * ≈ 0.25 lx, starlight + airglow ≈ 0.002 lx – far beyond what RGBA16F and an eye-adaptation curve
 * can show side by side. Moon and night floor are boosted (≈ ×100 / ×2500) but keep the ORDER and
 * the essential ratios: twilight (−4°) > full moon (≈ 2.6e-3 direct at 35°, moonlight ≈ 2:1 over its
 * sky → readable shadows) > moonless floor (5e-4, ≈ 2.5 stops below the full moon). The eye
 * adaptation (post: dark adaptation up to maxExposure) brings these levels onto the screen.
 * Full-moon illuminance at the top of the atmosphere, bluish tint.
 */
export const MOON_E0 = [0.006 * 0.78, 0.006 * 0.88, 0.006 * 1.0] as const;
/** Starlight + airglow irradiance floor (moonless night), bluish. */
export const NIGHT_FLOOR = [0.00039, 0.0005, 0.00078] as const;
/** Average ground albedo used for bounce light and the hazy-ground fallback. */
export const GROUND_ALBEDO = [0.11, 0.125, 0.085] as const;
/** Approximate multiple-scattering gain on top of single scattering (CPU irradiance only). */
const MS_GAIN = 1.35;
/**
 * Chroma calibration of the clear-sky diffuse irradiance (daytime only). The 3-ring single-scattering
 * integration has no spectral multiple scattering, no ground–atmosphere interreflection and no
 * terrain in the upper hemisphere, so its colour is that of the deep-blue sky dome (~12–13 kK).
 * Measured clear-sky DIFFUSE HORIZONTAL irradiance is ~8–11 kK; we pull the chroma half-way to
 * CIE daylight SKY_REF_CCT. Luminance is untouched (direct:diffuse ratio stays physical).
 */
export const SKY_CHROMA_CAL = 0.65;
export const SKY_REF_CCT = 7500;

export interface AtmoMedium {
  /** Mie scattering at sea level (1/km). */
  mieScat: number;
  /** Mie extinction at sea level (1/km). */
  mieExt: number;
  /** Mie (aerosol) scale height (km). */
  mieH: number;
}

/**
 * Aerosol density from meteorological visibility. WMO meteorological optical range (5 % contrast
 * threshold): β = 2.996 / V (the older 2 % Koschmieder constant 3.912 made near haze ~30 % too dense).
 * Visibility is taken as observed at ~500 m AMSL (Swiss plateau), Rayleigh's share removed.
 */
/** -ln(0.05): extinction · visibility for the WMO 5 % contrast threshold. */
export const MOR_CONTRAST_LN = 2.996;

export function mediumFromVisibility(visibilityM: number, out?: AtmoMedium): AtmoMedium {
  const vKm = Math.min(400, Math.max(0.05, visibilityM / 1000));
  const mieH = 0.7 + 0.5 * smooth(2, 25, vKm); // low visibility = haze concentrated in a shallower layer
  const total = MOR_CONTRAST_LN / vKm;
  const atObserver = Math.max(0.0015, total - 0.0116);
  const mieExt = Math.min(60, atObserver / Math.exp(-0.5 / mieH));
  const o = out ?? { mieScat: 0, mieExt: 0, mieH: 1.2 };
  o.mieExt = mieExt;
  o.mieScat = mieExt * 0.9;
  o.mieH = mieH;
  return o;
}

function smooth(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Distance from radius r along a ray with zenith cosine mu to the top of the atmosphere. */
export function distToTop(r: number, mu: number) {
  const disc = r * r * (mu * mu - 1) + ATM_RT * ATM_RT;
  return Math.max(0, -r * mu + Math.sqrt(Math.max(disc, 0)));
}

/** Smooth visibility of a direction (zenith cosine mu) from radius r against the planet (sun-disc sized). */
export function planetShadow(r: number, mu: number) {
  const muH = -Math.sqrt(Math.max(0, 1 - (ATM_RG / r) * (ATM_RG / r)));
  return smooth(-0.0055, 0.0055, mu - muH);
}

/** Extinction (rgb) at altitude h (km). */
function extinctionAt(h: number, m: AtmoMedium, out: number[]) {
  h = Math.max(0, h);
  const dR = Math.exp(-h / RAYLEIGH_H);
  const dM = Math.exp(-h / m.mieH);
  const dO = Math.max(0, 1 - Math.abs(h - OZONE_CENTER) / OZONE_HALF_WIDTH);
  for (let c = 0; c < 3; c++) out[c] = RAYLEIGH_SCAT[c] * dR + m.mieExt * dM + OZONE_ABS[c] * dO;
}

const _ext = [0, 0, 0];
/** Optical depth (rgb) from radius r along zenith cosine mu to the atmosphere top (quadratic step distribution). */
export function opticalDepth(out: number[], r: number, mu: number, m: AtmoMedium, steps = 40) {
  const tMax = distToTop(r, mu);
  out[0] = out[1] = out[2] = 0;
  for (let i = 0; i < steps; i++) {
    const s0 = i / steps, s1 = (i + 1) / steps;
    const sm = (s0 + s1) * 0.5;
    const t = tMax * sm * sm, dt = tMax * (s1 * s1 - s0 * s0);
    const h = Math.sqrt(t * t + 2 * r * mu * t + r * r) - ATM_RG;
    extinctionAt(h, m, _ext);
    out[0] += _ext[0] * dt; out[1] += _ext[1] * dt; out[2] += _ext[2] * dt;
  }
  return out;
}

const _od = [0, 0, 0];
/** Transmittance (rgb) to a light with zenith cosine mu at altitude hM (metres), including the planet shadow. */
export function lightTransmittance(out: ArrayLike<number> & { [i: number]: number }, hM: number, mu: number, m: AtmoMedium) {
  const r = cameraRadiusKm(hM);
  opticalDepth(_od, r, mu, m);
  const vis = planetShadow(r, mu);
  out[0] = Math.exp(-_od[0]) * vis; out[1] = Math.exp(-_od[1]) * vis; out[2] = Math.exp(-_od[2]) * vis;
  return out;
}

export function cameraRadiusKm(hM: number) {
  return ATM_RG + Math.min(ATM_RT - ATM_RG - 1, Math.max(0.001, hM / 1000));
}

/** Direct sun radiance scale at altitude hM for sun zenith cosine sunY (= env.sunColor). */
export function computeSunColor(out: ArrayLike<number> & { [i: number]: number }, hM: number, sunY: number, m: AtmoMedium) {
  lightTransmittance(out, hM, sunY, m);
  out[0] *= SUN_E0[0]; out[1] *= SUN_E0[1]; out[2] *= SUN_E0[2];
  return out;
}

/** Moon illuminance at the top of the atmosphere for phase 0 (new) .. 1 (full). */
export function moonIlluminance(out: number[], phase: number) {
  const k = Math.pow(Math.min(1, Math.max(0, phase)), 1.5);
  out[0] = MOON_E0[0] * k; out[1] = MOON_E0[1] * k; out[2] = MOON_E0[2] * k;
  return out;
}

const phaseRayleigh = (c: number) => (3 / (16 * Math.PI)) * (1 + c * c);
const phaseMie = (c: number, g: number) => {
  const g2 = g * g;
  return (3 / (8 * Math.PI)) * ((1 - g2) * (1 + c * c)) / ((2 + g2) * Math.pow(Math.max(1e-6, 1 + g2 - 2 * g * c), 1.5));
};

// Ring layout for hemispherical cosine-weighted irradiance integration.
const RINGS = [
  { theta: (15 * Math.PI) / 180, w: (Math.PI * (0.25 - 0)) / 8 },
  { theta: (45 * Math.PI) / 180, w: (Math.PI * (0.75 - 0.25)) / 8 },
  { theta: (75 * Math.PI) / 180, w: (Math.PI * (1 - 0.75)) / 8 },
];
const AZ = 8;
const _odS = [0, 0, 0];

/**
 * Sky irradiance on an upward-facing horizontal surface at altitude hM, per unit
 * top-of-atmosphere light illuminance, for a light with zenith cosine lightY.
 * Single scattering (12×12 steps) + a constant multiple-scattering gain. ~3k exp() calls.
 */
export function skyIrradianceUnit(out: number[], hM: number, lightY: number, m: AtmoMedium) {
  out[0] = out[1] = out[2] = 0;
  const r0 = cameraRadiusKm(hM);
  const ly = Math.min(1, Math.max(-1, lightY));
  const lx = Math.sqrt(1 - ly * ly);
  const STEPS = 12;
  for (const ring of RINGS) {
    const st = Math.sin(ring.theta), ct = Math.cos(ring.theta);
    for (let a = 0; a < AZ; a++) {
      const phi = ((a + 0.5) / AZ) * 2 * Math.PI;
      const dx = st * Math.cos(phi), dy = ct, dz = st * Math.sin(phi);
      const cosVL = dx * lx + dy * ly;
      const pr = phaseRayleigh(cosVL), pm = phaseMie(cosVL, MIE_G);
      const tMax = distToTop(r0, ct);
      let T0 = 1, T1 = 1, T2 = 1, L0 = 0, L1 = 0, L2 = 0;
      for (let i = 0; i < STEPS; i++) {
        const s0 = i / STEPS, s1 = (i + 1) / STEPS, sm = (s0 + s1) * 0.5;
        const t = tMax * sm * sm, dt = tMax * (s1 * s1 - s0 * s0);
        const px = dx * t, py = r0 + dy * t, pz = dz * t;
        const r = Math.sqrt(px * px + py * py + pz * pz);
        const h = Math.max(0, r - ATM_RG);
        const muS = (px * lx + py * ly) / r;
        const vis = planetShadow(r, muS);
        let ts0 = 0, ts1 = 0, ts2 = 0;
        if (vis > 0) {
          opticalDepth(_odS, r, muS, m, 12);
          ts0 = Math.exp(-_odS[0]) * vis; ts1 = Math.exp(-_odS[1]) * vis; ts2 = Math.exp(-_odS[2]) * vis;
        }
        const dR = Math.exp(-h / RAYLEIGH_H), dM = Math.exp(-h / m.mieH);
        const dO = Math.max(0, 1 - Math.abs(h - OZONE_CENTER) / OZONE_HALF_WIDTH);
        const sM = m.mieScat * dM * pm;
        for (let c = 0; c < 3; c++) {
          const ext = RAYLEIGH_SCAT[c] * dR + m.mieExt * dM + OZONE_ABS[c] * dO;
          const S = (RAYLEIGH_SCAT[c] * dR * pr + sM) * (c === 0 ? ts0 : c === 1 ? ts1 : ts2);
          const Ts = Math.exp(-ext * dt);
          const Sint = (S - S * Ts) / Math.max(ext, 1e-9);
          if (c === 0) { L0 += T0 * Sint; T0 *= Ts; } else if (c === 1) { L1 += T1 * Sint; T1 *= Ts; } else { L2 += T2 * Sint; T2 *= Ts; }
        }
      }
      out[0] += L0 * ring.w; out[1] += L1 * ring.w; out[2] += L2 * ring.w;
    }
  }
  out[0] *= MS_GAIN; out[1] *= MS_GAIN; out[2] *= MS_GAIN;
  return out;
}

/** Ambient result of computeAmbient(). */
export interface AmbientResult {
  /** Clear-sky irradiance from the upper hemisphere (incl. night floor). */
  skyClear: number[];
  /** Overcast (under the cloud deck) irradiance from the upper hemisphere (incl. night floor). */
  skyOvercast: number[];
  /** 0..1 overcast strength under the cloud deck. */
  overcast: number;
}

const _u = [0, 0, 0];
const _ref = [0, 0, 0];

/**
 * Linear-sRGB colour (luminance Y = 1) of CIE daylight D_T for 4000 K ≤ T ≤ 25000 K
 * (CIE 15 daylight locus). daylightRgb(6504) ≈ (1, 1, 1).
 */
export function daylightRgb(out: number[], cct: number): number[] {
  const T = Math.min(25000, Math.max(4000, cct));
  const x = T <= 7000
    ? -4.607e9 / T ** 3 + 2.9678e6 / T ** 2 + 0.09911e3 / T + 0.244063
    : -2.0064e9 / T ** 3 + 1.9018e6 / T ** 2 + 0.24748e3 / T + 0.23704;
  const y = -3 * x * x + 2.87 * x - 0.275;
  return xyToRgb(out, x, y);
}
/** Chromaticity (x, y) → linear sRGB with Y = 1. */
export function xyToRgb(out: number[], x: number, y: number): number[] {
  const X = x / y, Y = 1, Z = (1 - x - y) / y;
  out[0] = 3.2406 * X - 1.5372 * Y - 0.4986 * Z;
  out[1] = -0.9689 * X + 1.8758 * Y + 0.0415 * Z;
  out[2] = 0.0557 * X - 0.204 * Y + 1.057 * Z;
  return out;
}
/** Correlated colour temperature (K, McCamy 1992) of a linear-sRGB colour – for tests / diagnostics. */
export function rgbToCct(r: number, g: number, b: number): number {
  const X = 0.4124 * r + 0.3576 * g + 0.1805 * b;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
  const sum = X + Y + Z;
  const x = X / sum, y = Y / sum;
  const n = (x - 0.332) / (0.1858 - y);
  return 449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33;
}

/**
 * Single-scattered in-scattering (rgb radiance per unit TOA sun illuminance) and transmittance
 * along a horizontal view ray of length distKm at altitude hM, with the sun at zenith cosine sunY
 * and scattering angle cosine cosTheta. CPU reference for the aerial perspective (tests).
 */
export function aerialSingleScatter(hM: number, distKm: number, sunY: number, cosTheta: number, m: AtmoMedium, steps = 32) {
  const r0 = cameraRadiusKm(hM), h = r0 - ATM_RG;
  const pr = phaseRayleigh(cosTheta), pm = phaseMie(cosTheta, MIE_G);
  const ts = [0, 0, 0];
  lightTransmittance(ts, hM, sunY, m);
  const dR = Math.exp(-h / RAYLEIGH_H), dM = Math.exp(-h / m.mieH);
  const L = [0, 0, 0], T = [1, 1, 1];
  const dt = distKm / steps;
  for (let c = 0; c < 3; c++) {
    const ext = RAYLEIGH_SCAT[c] * dR + m.mieExt * dM;
    const S = (RAYLEIGH_SCAT[c] * dR * pr + m.mieScat * dM * pm) * ts[c];
    for (let i = 0; i < steps; i++) {
      const Ts = Math.exp(-ext * dt);
      L[c] += T[c] * (S - S * Ts) / ext;
      T[c] *= Ts;
    }
  }
  return { inscatter: L, transmittance: T };
}
/**
 * Sky irradiance for sun + moon at altitude hM. sunColor/moonColor are the
 * transmitted direct radiance scales at that altitude (env.sunColor / env.moonColor).
 */
export function computeAmbient(
  out: AmbientResult, hM: number, sunY: number, moonY: number, moonE: ArrayLike<number>,
  sunColor: ArrayLike<number>, coverage: number, precipitation: number, m: AtmoMedium,
) {
  const s = out.skyClear;
  skyIrradianceUnit(_u, hM, sunY, m);
  s[0] = _u[0] * SUN_E0[0]; s[1] = _u[1] * SUN_E0[1]; s[2] = _u[2] * SUN_E0[2];
  if (moonE[0] + moonE[1] + moonE[2] > 1e-7 && moonY > -0.1) {
    skyIrradianceUnit(_u, hM, moonY, m);
    s[0] += _u[0] * moonE[0]; s[1] += _u[1] * moonE[1]; s[2] += _u[2] * moonE[2];
  }
  // daytime chroma calibration (twilight keeps its blue-hour colour)
  const cal = SKY_CHROMA_CAL * smooth(0.05, 0.3, sunY);
  if (cal > 0) {
    const L = 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
    if (L > 1e-9) {
      daylightRgb(_ref, SKY_REF_CCT);
      for (let c = 0; c < 3; c++) s[c] = L * ((s[c] / L) * (1 - cal) + _ref[c] * cal);
    }
  }
  // Overcast: grey diffuse irradiance ≈ 32 % of the clear-sky global horizontal irradiance.
  const lum = (c: ArrayLike<number>) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const global = lum(sunColor) * Math.max(0, sunY) + lum(s);
  const og = global * 0.32 * (1 - 0.35 * Math.min(1, Math.max(0, precipitation)));
  const o = out.skyOvercast;
  o[0] = og * 0.93; o[1] = og * 0.98; o[2] = og * 1.06;
  for (let c = 0; c < 3; c++) { s[c] += NIGHT_FLOOR[c]; o[c] += NIGHT_FLOOR[c]; }
  out.overcast = smooth(0.2, 1.0, coverage);
  return out;
}
