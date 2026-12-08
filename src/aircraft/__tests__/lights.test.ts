// Exterior light conventions for all five aircraft: left nav red, right green, tail white, strobes white,
// beacons red; lens geometry must not glow white permanently next to the coloured nav lights.
import { describe, expect, it } from 'vitest';
import { BEACON_RED, NAV_GREEN, NAV_RED, NAV_WHITE, STROBE_WHITE, type AircraftModel, type LightDef } from '../lib/model';
import { buildA320 } from '../models/a320';
import { buildC172, buildC172F } from '../models/c172';
import { buildFA18 } from '../models/fa18';
import { buildPC21 } from '../models/pc21';

const models: [string, () => AircraftModel][] = [['pc21', buildPC21], ['c172', buildC172], ['c172f', buildC172F], ['fa18', () => buildFA18()], ['a320', buildA320]];

const sat = (c: readonly number[]) => { const mx = Math.max(...c), mn = Math.min(...c); return mx > 0 ? 1 - mn / mx : 0; };

describe.each(models)('%s exterior lights', (_id, build) => {
  const m = build();
  const nav = m.lights.filter((l) => l.type === 'nav');
  const wingNav = nav.filter((l) => l.name === 'navLeft' || l.name === 'navRight');
  it('left wing nav red, right green, pointing forward-outboard', () => {
    const left = wingNav.filter((l) => l.name === 'navLeft'), right = wingNav.filter((l) => l.name === 'navRight');
    expect(left[0].position[0]).toBeLessThan(-1);
    expect(right[0].position[0]).toBeGreaterThan(1);
    expect(left.length).toBe(1);
    expect(right.length).toBe(1);
    expect(left[0].color).toEqual(NAV_RED);
    expect(right[0].color).toEqual(NAV_GREEN);
    for (const [l, s] of [[left[0], -1], [right[0], 1]] as [LightDef, number][]) {
      expect(l.direction).toBeTruthy();
      expect(Math.sign(l.direction![0])).toBe(s);
      expect(l.direction![2]).toBeLessThan(0);
      // the light sits on a part on its own side
      const part = m.parts[l.part].name;
      expect(part.endsWith(s < 0 ? 'L' : 'R') || part.includes(s < 0 ? 'Left' : 'Right')).toBe(true);
    }
    // the tip lights are the outermost lights of the model (no white strobe outboard hides them)
    const span = Math.max(...m.lights.map((l) => Math.abs(l.position[0])));
    expect(Math.abs(left[0].position[0])).toBeGreaterThan(span - 0.25);
  });
  it('tail nav white, strobes white, beacons red', () => {
    const tail = nav.filter((l) => !wingNav.includes(l));
    expect(tail.length).toBeGreaterThan(0);
    for (const l of tail) { expect(l.color).toEqual(NAV_WHITE); expect(l.direction![2]).toBeGreaterThan(0.9); }
    for (const l of m.lights.filter((x) => x.type === 'strobe')) expect(l.color).toEqual(STROBE_WHITE);
    for (const l of m.lights.filter((x) => x.type === 'beacon')) expect(l.color).toEqual(BEACON_RED);
  });
  it('coloured lights are saturated (no channel leak the tone mapper would blow up to white)', () => {
    for (const l of [...wingNav, ...m.lights.filter((x) => x.type === 'beacon')]) expect(sat(l.color)).toBeGreaterThan(0.85);
  });
  it('glowing lens vertices near the wing tips are coloured, never white', () => {
    const v = m.lods[0].mesh.vertices, n = m.lods[0].mesh.vertexCount;
    for (const l of wingNav) {
      let glowing = 0;
      for (let i = 0; i < n; i++) {
        const o = i * 16;
        if (v[o + 13] <= 0.01) continue;
        if (Math.hypot(v[o] - l.position[0], v[o + 1] - l.position[1], v[o + 2] - l.position[2]) > 0.6) continue;
        glowing++;
        expect(sat([v[o + 8], v[o + 9], v[o + 10]])).toBeGreaterThan(0.6);
        expect(v[o + 8 + (l.position[0] < 0 ? 0 : 1)]).toBeGreaterThan(0.85);
      }
      expect(glowing).toBeGreaterThan(0);
    }
  });
});
