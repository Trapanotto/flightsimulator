// Unit conversions and number formatting (pure, DOM-free).
export type UnitSystem = 'aviation' | 'metric';

export const MS_TO_KT = 1.943844;
export const MS_TO_KMH = 3.6;
export const M_TO_FT = 3.280840;
export const MS_TO_FPM = 196.850394;
export const M_PER_NM = 1852;

export const msToKt = (v: number) => v * MS_TO_KT;
export const ktToMs = (v: number) => v / MS_TO_KT;
export const mToFt = (v: number) => v * M_TO_FT;
export const ftToM = (v: number) => v / M_TO_FT;
export const msToFpm = (v: number) => v * MS_TO_FPM;

export const speedUnit = (u: UnitSystem) => (u === 'aviation' ? 'kt' : 'km/h');
export const altUnit = (u: UnitSystem) => (u === 'aviation' ? 'ft' : 'm');
export const vsUnit = (u: UnitSystem) => (u === 'aviation' ? 'ft/min' : 'm/s');

export const speedValue = (ms: number, u: UnitSystem) => (u === 'aviation' ? ms * MS_TO_KT : ms * MS_TO_KMH);
export const altValue = (m: number, u: UnitSystem) => (u === 'aviation' ? m * M_TO_FT : m);
export const vsValue = (ms: number, u: UnitSystem) => (u === 'aviation' ? ms * MS_TO_FPM : ms);

/** Elevation / terrain height with unit, whole numbers: "1416 ft" (aviation) or "432 m" (metric). Shared by menu and map. */
export function formatElevation(m: number, u: UnitSystem): string {
  return `${Math.round(altValue(m, u))} ${altUnit(u)}`;
}

/** Distance with unit: NM for aviation (km-based metric), small values in metres. */
/** One decimal with a decimal comma (German UI). */
export function dec1(n: number): string {
  return n.toFixed(1).replace('.', ',');
}

export function formatDistance(m: number, u: UnitSystem): string {
  if (u === 'aviation') {
    const nm = m / M_PER_NM;
    return nm < 10 ? `${dec1(nm)} NM` : `${Math.round(nm)} NM`;
  }
  return m < 1000 ? `${Math.round(m)} m` : m < 10000 ? `${dec1(m / 1000)} km` : `${Math.round(m / 1000)} km`;
}

/** Long-distance (flight distance) formatter. */
export function formatKm(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${dec1(m / 1000)} km`;
}

export const normDeg = (d: number) => ((d % 360) + 360) % 360;
export const normRad = (r: number) => ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
/** Heading in radians -> 3-digit string "007" ("360" instead of "000"). */
export function formatHeading(rad: number): string {
  let d = Math.round(normDeg((rad * 180) / Math.PI));
  if (d === 0) d = 360;
  return String(d).padStart(3, '0');
}
/** Hours (0..24) -> "HH:MM". */
export function formatClock(hours: number): string {
  const total = Math.round((((hours % 24) + 24) % 24) * 60) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
/** Seconds -> "H:MM h" (from one hour) or "M:SS min". The unit is part of the result: callers must not append one. */
export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')} h` : `${m}:${String(r).padStart(2, '0')} min`;
}
/** Round to a step (e.g. 10 ft) for calm readouts. */
export const roundTo = (v: number, step: number) => Math.round(v / step) * step;

const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Day of year (1..365) -> "21. Jun". */
export function formatDate(doy: number): string {
  let d = Math.max(1, Math.min(365, Math.round(doy)));
  for (let m = 0; m < 12; m++) {
    if (d <= MONTH_DAYS[m]) return `${d}. ${MONTHS[m]}`;
    d -= MONTH_DAYS[m];
  }
  return '31. Dez';
}
