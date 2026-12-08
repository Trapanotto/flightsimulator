// Tick generation for speed / altitude / heading tapes (pure).
export interface Tick { value: number; major: boolean; label: string | null }

/**
 * Ticks for a linear tape covering [center - span/2, center + span/2].
 * `minor` = spacing of small ticks, `majorEvery` = every n-th tick is major and labelled.
 */
export function linearTicks(center: number, span: number, minor: number, majorEvery: number): Tick[] {
  const lo = center - span / 2, hi = center + span / 2;
  const first = Math.ceil(lo / minor - 1e-9);
  const last = Math.floor(hi / minor + 1e-9);
  const out: Tick[] = [];
  for (let i = first; i <= last; i++) {
    const major = ((i % majorEvery) + majorEvery) % majorEvery === 0;
    const value = i * minor;
    out.push({ value, major, label: major ? String(Math.round(value)) : null });
  }
  return out;
}

const CARDINAL: Record<number, string> = { 0: 'N', 90: 'O', 180: 'S', 270: 'W' };
/** Heading tape ticks every 5 deg (major 10 with 3-digit labels, cardinals N/O/S/W). Values are unwrapped around `centerDeg`. */
export function headingTicks(centerDeg: number, spanDeg: number): Tick[] {
  const lo = centerDeg - spanDeg / 2, hi = centerDeg + spanDeg / 2;
  const out: Tick[] = [];
  for (let i = Math.ceil(lo / 5 - 1e-9); i <= Math.floor(hi / 5 + 1e-9); i++) {
    const v = i * 5;
    const norm = ((v % 360) + 360) % 360;
    const major = norm % 10 === 0;
    let label: string | null = null;
    if (norm in CARDINAL) label = CARDINAL[norm];
    else if (major) label = String(norm === 0 ? 360 : norm).padStart(3, '0');
    out.push({ value: v, major, label });
  }
  return out;
}

/** Pixel offset of a value relative to the tape centre (positive = above for vertical tapes if you flip). */
export const tapeOffset = (value: number, center: number, pxPerUnit: number) => (value - center) * pxPerUnit;

/** Choose tape tick spacing so that labels stay readable. Altitude in display units. */
export function altitudeTapeSteps(unit: 'ft' | 'm'): { minor: number; majorEvery: number; span: number } {
  return unit === 'ft' ? { minor: 20, majorEvery: 5, span: 600 } : { minor: 10, majorEvery: 5, span: 300 };
}
export function speedTapeSteps(unit: 'kt' | 'km/h'): { minor: number; majorEvery: number; span: number } {
  return unit === 'kt' ? { minor: 5, majorEvery: 2, span: 100 } : { minor: 10, majorEvery: 2, span: 200 };
}
