// International Standard Atmosphere (ICAO Doc 7488, 0..32 km) + air-data conversions.
// All SI: metres, Kelvin, Pascal, kg/m^3, m/s.

export const G0 = 9.80665;
export const R_AIR = 287.05287;
export const GAMMA_AIR = 1.4;
export const T0 = 288.15;
export const P0 = 101325;
export const RHO0 = 1.225;
export const A0 = 340.294;
export const RHO_WATER = 1000;
export const KT = 0.514444; // m/s per knot

export interface Atmosphere {
  temperature: number;
  pressure: number;
  density: number;
  speedOfSound: number;
}

export function createAtmosphere(): Atmosphere {
  return { temperature: T0, pressure: P0, density: RHO0, speedOfSound: A0 };
}

/** ISA at geopotential altitude h (m). dT = temperature deviation from ISA (K), pressure unchanged. */
export function isa(h: number, out: Atmosphere, dT = 0): Atmosphere {
  h = Math.max(-1000, Math.min(32000, h));
  let T: number, p: number;
  if (h <= 11000) {
    T = T0 - 0.0065 * h;
    p = P0 * Math.pow(T / T0, 5.255877);
  } else if (h <= 20000) {
    T = 216.65;
    p = 22632.06 * Math.exp((-G0 * (h - 11000)) / (R_AIR * 216.65));
  } else {
    T = 216.65 + 0.001 * (h - 20000);
    p = 5474.889 * Math.pow(216.65 / T, 34.16319);
  }
  T += dT;
  out.temperature = T;
  out.pressure = p;
  out.density = p / (R_AIR * T);
  out.speedOfSound = Math.sqrt(GAMMA_AIR * R_AIR * T);
  return out;
}

/** Pitot impact pressure qc (Pa) for Mach M at static pressure p (Rayleigh pitot formula above M1). */
export function impactPressure(M: number, p: number): number {
  if (M <= 1) return p * (Math.pow(1 + 0.2 * M * M, 3.5) - 1);
  return p * ((166.9215801 * Math.pow(M, 7)) / Math.pow(7 * M * M - 1, 2.5) - 1);
}

/** Calibrated airspeed from impact pressure (sea-level standard reference). */
export function casFromImpact(qc: number): number {
  const r = qc / P0 + 1;
  const sub = A0 * Math.sqrt(Math.max(0, 5 * (Math.pow(r, 2 / 7) - 1)));
  if (sub <= A0) return sub;
  // supersonic CAS: solve r = 166.92 x^7 / (7x^2-1)^2.5, x = Vc/a0 (fixed point, converges fast)
  let x = sub / A0;
  for (let i = 0; i < 8; i++) x = 0.881284 * Math.sqrt(r * Math.pow(1 - 1 / (7 * x * x), 2.5));
  return x * A0;
}

/** CAS (≈ IAS, no position error modelled) from true airspeed. */
export function casFromTas(tas: number, atm: Atmosphere): number {
  return casFromImpact(impactPressure(tas / atm.speedOfSound, atm.pressure));
}

/** True airspeed for a calibrated airspeed at altitude h (bisection; tools/tests, not hot path). */
export function tasFromCas(cas: number, h: number, dT = 0): number {
  const atm = isa(h, createAtmosphere(), dT);
  let lo = 0, hi = 2000;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (casFromTas(mid, atm) < cas) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}
