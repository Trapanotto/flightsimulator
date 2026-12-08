// Progress of a ground/water placement as shown on the loading screen. Pure and unit-tested.
// - Starts at 0 for every placement (a stale value from the previous load is only a baseline, not progress).
// - The shown value only rises after the terrain loader reports a real change against that baseline.
// - Stalled only when the loader has not changed by at least 1 percentage point for `stallMs`.

export class PlacementProgress {
  private baseline: number | null = null;
  private shown = 0;
  private last: number | null = null;
  private changedAt = 0;

  constructor(private readonly stallMs = 12_000) {}

  /** Call when a placement starts (spawn, reset, teleport). */
  reset(now: number): void {
    this.baseline = null;
    this.shown = 0;
    this.last = null;
    this.changedAt = now;
  }

  /** raw = terrain loadProgress in 0..1. */
  update(raw: number, now: number): { shown: number; stalled: boolean; done: boolean } {
    const v = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
    if (this.baseline === null) this.baseline = v;
    if (this.last === null || Math.abs(v - this.last) >= 0.01) this.changedAt = now;
    this.last = v;
    if (Math.abs(v - this.baseline) >= 0.01) this.shown = Math.max(this.shown, v);
    return { shown: this.shown, stalled: now - this.changedAt > this.stallMs, done: this.shown >= 0.999 };
  }
}

/** Airport-like record for the placement label. */
export interface PlaceAirport { icao: string; name: string; pos: readonly [number, number, number] }

/**
 * Label for the placement overlay, derived from the real position: nearest airport within maxM metres
 * ("LSZB Bern-Belp"), otherwise the neutral "Position wird geladen".
 */
export function placementPlaceLabel(airports: readonly PlaceAirport[], x: number, z: number, maxM = 5000): string {
  let best: PlaceAirport | null = null, bestD = maxM;
  for (const a of airports) {
    const d = Math.hypot(a.pos[0] - x, a.pos[2] - z);
    if (d <= bestD) { bestD = d; best = a; }
  }
  return best ? `${best.icao} ${best.name}` : 'Position wird geladen';
}
