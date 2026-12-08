// Time-of-day / season / weather activity curves. Pure functions, unit tested.
import { sstep } from './util';

const gauss = (x: number, mu: number, sigma: number) => Math.exp(-0.5 * ((x - mu) / sigma) ** 2);
/** Circular hour distance (0..12). */
const hdist = (a: number, b: number) => { const d = Math.abs(a - b) % 24; return d > 12 ? 24 - d : d; };
const hg = (h: number, mu: number, s: number) => Math.exp(-0.5 * (hdist(h, mu) / s) ** 2);

/**
 * Relative road traffic density 0..1 for local time `hour` (0..24): night minimum ~0.06,
 * morning rush ~07:30 and evening rush ~17:30 reach 1, daytime plateau ~0.65.
 * Weekends are not modelled. `heavy` = trucks (flatter, more at night, less in the evening).
 */
export function trafficDensity(hour: number, heavy = false): number {
  const h = ((hour % 24) + 24) % 24;
  if (heavy) {
    const day = sstep(4.5, 7, h) * (1 - sstep(19, 22.5, h));
    return Math.min(1, 0.18 + 0.72 * day + 0.1 * hg(h, 10, 2));
  }
  const day = sstep(5, 7.5, h) * (1 - sstep(20, 23.5, h));
  const rush = 0.38 * hg(h, 7.5, 1.0) + 0.4 * hg(h, 17.5, 1.3) + 0.08 * hg(h, 12.2, 0.8);
  return Math.min(1, 0.06 + 0.56 * day + rush);
}

/** Fraction of the year spent in "summer" 0..1 (day of year 1..365): ~0 Dec–Feb, 1 Jun–Aug. */
export function summerFactor(dayOfYear: number): number {
  // peak ~ day 200 (mid July), cosine shaped
  return 0.5 - 0.5 * Math.cos(((dayOfYear - 20) / 365) * 2 * Math.PI);
}

/** Leisure boating activity 0..1 (season × daytime). */
export function boatingActivity(dayOfYear: number, hour: number): number {
  const s = sstep(0.2, 0.85, summerFactor(dayOfYear));
  const d = sstep(8, 10.5, hour) * (1 - sstep(19, 21.5, hour));
  return s * d;
}

/** Scheduled passenger ships: run year round but fewer in winter; 06:30 .. 22:30. */
export function ferryActivity(dayOfYear: number, hour: number): number {
  const s = 0.35 + 0.65 * summerFactor(dayOfYear);
  const d = sstep(6, 7, hour) * (1 - sstep(21.5, 22.5, hour));
  return s * d;
}

/** Thermal strength 0..1 (paragliders, eagles, gliders): sunny season, midday. */
export function thermalActivity(dayOfYear: number, hour: number, cloudCoverage = 0, precipitation = 0): number {
  const s = sstep(0.15, 0.7, summerFactor(dayOfYear));
  const d = gauss(hour, 14, 2.6) * sstep(9.5, 11, hour) * (1 - sstep(18.5, 20, hour));
  return s * d * (1 - 0.6 * cloudCoverage) * (1 - precipitation);
}

/** Hot-air balloon weather window 0..1: calm wind, morning (6–10) or evening (17–20.5), dry. */
export function balloonWindow(hour: number, windSpeed: number, precipitation: number, sunElev: number): number {
  const morning = sstep(5.8, 6.6, hour) * (1 - sstep(9.5, 10.5, hour));
  const evening = sstep(16.5, 17.2, hour) * (1 - sstep(20, 20.8, hour));
  const calm = 1 - sstep(5, 9, windSpeed);
  const light = sstep(-0.06, 0.02, sunElev);
  return Math.max(morning, evening) * calm * (1 - sstep(0.05, 0.3, precipitation)) * light;
}

/**
 * Lights-on factor 0..1 from the sun elevation sine (sunDir.y) and a per-light random 0..1 that spreads the
 * switch-on moment over ~ civil twilight (sun between +3° and -4°).
 */
export function lightsOn(sunY: number, rnd = 0.5): number {
  const thr = 0.05 - rnd * 0.1; // sin(+3°) .. sin(-3°)
  return sstep(thr + 0.012, thr - 0.012, sunY);
}

/** Cows on pastures: grazing season (valley pastures from ~ mid April, alpine summer pastures June .. September) and daytime. */
export function pastureSeason(dayOfYear: number, hour: number): number {
  const s = sstep(110, 135, dayOfYear) * (1 - sstep(285, 300, dayOfYear));
  return s * sstep(5.5, 7, hour) * (1 - sstep(20.5, 21.5, hour));
}

/** Heating smoke probability 0..1: cold season and cold hours. */
export function heatingSmoke(dayOfYear: number, hour: number, snowLine: number): number {
  const winter = 1 - sstep(0.35, 0.75, summerFactor(dayOfYear));
  const cold = 1 - sstep(1200, 2600, snowLine);
  const hours = 0.6 + 0.4 * Math.max(hg(hour, 7.5, 2), hg(hour, 19, 2.5));
  return Math.max(winter, cold * 0.8) * hours;
}

/** Swiss National Day fireworks: 1 August (day 213, 214 in leap years ignored) from 21:30 to 00:30. */
export function fireworksActive(dayOfYear: number, hour: number): number {
  if (dayOfYear === 213 && hour >= 21.5) return sstep(21.5, 21.8, hour);
  if (dayOfYear === 214 && hour < 0.5) return 1 - sstep(0.2, 0.5, hour);
  return 0;
}

/** Birds are active by day; returns 0..1. */
export function birdActivity(hour: number, sunY: number): number {
  return sstep(-0.05, 0.08, sunY) * (0.6 + 0.4 * Math.max(hg(hour, 8, 2), hg(hour, 18, 2)));
}
