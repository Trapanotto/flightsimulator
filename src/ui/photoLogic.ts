// Pure helpers for photo mode: PNG file name and roll conversion. DOM-free and unit-tested.

const pad = (n: number) => String(n).padStart(2, '0');

/** fsim-JJJJMMTT-HHMMSS.png from local time. */
export function captureFileName(d: Date): string {
  return `fsim-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
}

/** Roll slider range in degrees. */
export const ROLL_LIMIT_DEG = 30;

/** Clamps a roll value (degrees) to the slider range and returns radians. */
export function rollRadians(deg: number): number {
  const d = Math.max(-ROLL_LIMIT_DEG, Math.min(ROLL_LIMIT_DEG, Number.isFinite(deg) ? deg : 0));
  return (d * Math.PI) / 180;
}
