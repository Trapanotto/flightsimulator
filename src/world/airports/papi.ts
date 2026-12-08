// PAPI logic (pure). Four units, standard 3 degree installation.
export const PAPI_ANGLES_DEG = [2.5, 2.83, 3.17, 3.5] as const;

/** Elevation angle (deg) of the viewer above the light unit, seen from `horizDist` m away and `heightAbove` m higher. */
export function elevationAngleDeg(horizDist: number, heightAbove: number): number {
  return (Math.atan2(heightAbove, Math.max(horizDist, 1e-3)) * 180) / Math.PI;
}
/** A unit shows white when the viewer is above its threshold angle. */
export function papiUnitIsWhite(viewerAngleDeg: number, unitAngleDeg: number): boolean {
  return viewerAngleDeg > unitAngleDeg;
}
/** Number of white units 0..4 seen at the given elevation angle. */
export function papiWhiteCount(viewerAngleDeg: number): number {
  let n = 0;
  for (const a of PAPI_ANGLES_DEG) if (papiUnitIsWhite(viewerAngleDeg, a)) n++;
  return n;
}
/** Pilot-facing interpretation of the number of white units (2 = on slope). */
export function papiDescription(whites: number): 'far too high' | 'high' | 'on slope' | 'low' | 'far too low' {
  return whites >= 4 ? 'far too high' : whites === 3 ? 'high' : whites === 2 ? 'on slope' : whites === 1 ? 'low' : 'far too low';
}
