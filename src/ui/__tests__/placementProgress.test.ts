import { describe, expect, it } from 'vitest';
import { PlacementProgress, placementPlaceLabel } from '../placementProgress';

describe('placement label and completion', () => {
  const aps = [
    { icao: 'LSZH', name: 'Flughafen Zürich', pos: [0, 0, 0] as const },
    { icao: 'LSZB', name: 'Bern-Belp', pos: [20000, 0, 0] as const },
  ];

  it('names the nearest airport to the real target position', () => {
    expect(placementPlaceLabel(aps, 19500, 300)).toBe('LSZB Bern-Belp');
    expect(placementPlaceLabel(aps, 100, -50)).toBe('LSZH Flughafen Zürich');
  });

  it('falls back to a neutral label far from any airport', () => {
    expect(placementPlaceLabel(aps, 10000, 0)).toBe('Position wird geladen');
    expect(placementPlaceLabel([], 0, 0)).toBe('Position wird geladen');
  });

  it('reports done at 100 % so the overlay can close independently of the sim tick', () => {
    const p = new PlacementProgress();
    p.reset(0);
    p.update(0.2, 0);
    expect(p.update(0.6, 100).done).toBe(false);
    expect(p.update(1, 200).done).toBe(true);
  });
});

describe('PlacementProgress', () => {
  it('starts at 0 even if the loader still reports the previous full load', () => {
    const p = new PlacementProgress();
    p.reset(0);
    expect(p.update(1, 0).shown).toBe(0);
    expect(p.update(1, 500).shown).toBe(0);
  });

  it('follows real progress 42 -> 68 % without claiming 100 %', () => {
    const p = new PlacementProgress();
    p.reset(0);
    p.update(0.42, 0);
    expect(p.update(0.42, 100).shown).toBe(0);
    expect(p.update(0.5, 200).shown).toBeCloseTo(0.5, 9);
    expect(p.update(0.68, 400).shown).toBeCloseTo(0.68, 9);
  });

  it('is monotone within a placement', () => {
    const p = new PlacementProgress();
    p.reset(0);
    p.update(0.2, 0);
    p.update(0.6, 100);
    expect(p.update(0.4, 200).shown).toBeCloseTo(0.6, 9);
  });

  it('stalls only after 12 s without a change of at least 1 percentage point', () => {
    const p = new PlacementProgress(12_000);
    p.reset(0);
    p.update(0.3, 0);
    expect(p.update(0.305, 11_000).stalled).toBe(false); // < 1 point change does not count as progress
    expect(p.update(0.305, 12_500).stalled).toBe(true);
  });

  it('a new reset clears the stall and the shown value', () => {
    const p = new PlacementProgress(12_000);
    p.reset(0);
    p.update(0.3, 0);
    expect(p.update(0.3, 13_000).stalled).toBe(true);
    p.reset(13_000);
    const r = p.update(0.1, 13_100);
    expect(r.stalled).toBe(false);
    expect(r.shown).toBe(0);
  });

  it('ignores invalid samples', () => {
    const p = new PlacementProgress();
    p.reset(0);
    p.update(0.2, 0);
    expect(p.update(NaN, 50).shown).toBeGreaterThanOrEqual(0);
  });
});
