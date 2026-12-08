// Pure rules for the crash overlay edges and the flight statistics (DOM-free, tested in __tests__).

/** Ms after a (re)spawn during which the sim may still report the old position: no distance/time accumulation. */
export const STATS_SETTLE_MS = 1500;
/** Largest plausible per-frame ground step (m). Larger jumps are teleports and never count as flown distance. */
export const MAX_FRAME_STEP_M = 2000;

export type CrashEdge = 'start' | 'close' | 'none';

/** Crash overlay: starts on a false -> true edge of state.crashed, closes on true -> false. */
export function crashEdge(prevCrashed: boolean, crashed: boolean): CrashEdge {
  if (crashed && !prevCrashed) return 'start';
  if (!crashed && prevCrashed) return 'close';
  return 'none';
}

/** Distance covered this frame from the previous ground point; 0 without a previous point or for a teleport-sized step. */
export function distanceStep(last: readonly [number, number] | null, x: number, z: number, maxStep = MAX_FRAME_STEP_M): number {
  if (!last) return 0;
  const d = Math.hypot(x - last[0], z - last[1]);
  return d < maxStep ? d : 0;
}

/** Crash screen cause line without the impact speed (the statistics below it already show the speed). */
export function crashCauseShort(cause: string | undefined): string {
  switch (cause) {
    case 'terrain': return 'Geländeberührung';
    case 'water': return 'Wasseraufprall';
    case 'gearDownWaterLanding': return 'Wasserlandung mit ausgefahrenem Fahrwerk';
    case 'ditching': return 'Notwasserung';
    case 'sinking': return 'Nach der Wasserlandung gesunken';
    default: return 'Flugzeug zerstört';
  }
}

/** Cause line with the impact speed, for places without statistics. `speedText` is the already formatted impact speed, e.g. "163 kt". */
export function crashCauseText(cause: string | undefined, speedText: string): string {
  switch (cause) {
    case 'terrain': return `Geländeberührung bei ${speedText}`;
    case 'water': return `Wasseraufprall bei ${speedText}`;
    case 'gearDownWaterLanding': return `Wasserlandung mit ausgefahrenem Fahrwerk bei ${speedText}`;
    case 'ditching': return `Notwasserung bei ${speedText}`;
    case 'sinking': return 'Nach der Wasserlandung gesunken';
    default: return `Absturz bei ${speedText}`;
  }
}
