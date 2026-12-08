import { v3, v3set } from '../core/math';
import type { Environment } from './types';

const D2R = Math.PI / 180;
/** Reference location for sun/moon geometry (centre of Switzerland). */
const LAT = 46.8 * D2R;
const LON_DEG = 8.2;

export function createEnvironment(): Environment {
  return {
    dayOfYear: 172, timeOfDay: 10.5, timeScale: 1,
    sunDir: v3(0, 1, 0), moonDir: v3(0, -1, 0), moonPhase: 0.8,
    sunColor: v3(10, 10, 10), moonColor: v3(0.01, 0.012, 0.016),
    ambientSky: v3(1.2, 1.6, 2.4), ambientGround: v3(0.4, 0.38, 0.3),
    cloudCoverage: 0.35, cloudBase: 3700, cloudTop: 5400, cloudDensity: 1, cirrus: 0.3,
    visibility: 80_000, precipitation: 0, turbulence: 0.15,
    wind: v3(4, 0, 1.5), gustiness: 0.2,
    snowLine: 2700, snowAmount: 0.5, wetness: 0,
    exposure: 1,
  };
}

/** Direction (world: +X east, +Y up, +Z south) from azimuth (from north, clockwise) and elevation. */
function azElToDir(out: Float64Array, az: number, el: number) {
  const c = Math.cos(el);
  return v3set(out, Math.sin(az) * c, Math.sin(el), -Math.cos(az) * c);
}

/** Update sunDir / moonDir from dayOfYear + timeOfDay (CET, no DST). */
export function updateCelestial(env: Environment) {
  const n = env.dayOfYear;
  const g = (2 * Math.PI * (n - 1)) / 365;
  // Spencer formulas: declination + equation of time.
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const eot = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g)); // minutes
  const solarTime = env.timeOfDay - 1 + LON_DEG / 15 + eot / 60; // CET = UTC+1
  const H = (solarTime - 12) * 15 * D2R;
  const sinEl = Math.sin(LAT) * Math.sin(decl) + Math.cos(LAT) * Math.cos(decl) * Math.cos(H);
  const el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(LAT) - Math.tan(decl) * Math.cos(LAT)) + Math.PI;
  azElToDir(env.sunDir, az, el);

  // Moon: simple model – lags the sun by the phase angle, on a path of opposite-ish declination.
  const phaseAngle = env.moonPhase * Math.PI; // 0 = new (near sun), PI = full (opposite)
  const Hm = H - phaseAngle;
  const declM = -decl * Math.cos(phaseAngle) + 0.09 * Math.sin(phaseAngle);
  const sinElM = Math.sin(LAT) * Math.sin(declM) + Math.cos(LAT) * Math.cos(declM) * Math.cos(Hm);
  const elM = Math.asin(Math.max(-1, Math.min(1, sinElM)));
  const azM = Math.atan2(Math.sin(Hm), Math.cos(Hm) * Math.sin(LAT) - Math.tan(declM) * Math.cos(LAT)) + Math.PI;
  azElToDir(env.moonDir, azM, elM);
}
