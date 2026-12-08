import { describe, expect, it } from 'vitest';
import { LAKE_STARTS } from '../spawn';
import { LAKE_SHAPES } from './lakeShapes';

type Pt = [number, number]; // [lon, lat]
const DEG = Math.PI / 180;

/** Equirectangular metres around a reference point: x east, y north. */
function toMetres(p: Pt, ref: Pt): Pt {
  const k = 111_320 * Math.cos(ref[1] * DEG);
  return [(p[0] - ref[0]) * k, (p[1] - ref[1]) * 110_574];
}

function rings(id: string): Pt[][] {
  const r = LAKE_SHAPES[id];
  expect(r, `keine Umrisse für ${id}`).toBeDefined();
  return r;
}

/** Even-odd rule over all rings (outer shore and islands/holes). Works in metres. */
function insideLake(p: Pt, shape: Pt[][]): boolean {
  let inside = false;
  for (const ring of shape) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Distance (m) along a compass heading (deg, 0 = north, clockwise) from p to the first shore segment hit, or Infinity. */
function freeWaterAhead(p: Pt, headingDeg: number, shape: Pt[][]): number {
  const th = headingDeg * DEG;
  const rx = Math.sin(th), ry = Math.cos(th);
  let best = Infinity;
  for (const ring of shape) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const ex = b[0] - a[0], ey = b[1] - a[1];
      const den = rx * -ey - ry * -ex;
      if (Math.abs(den) < 1e-12) continue;
      const wx = a[0] - p[0], wy = a[1] - p[1];
      const t = (wx * -ey - wy * -ex) / den; // along the ray
      const u = (rx * wy - ry * wx) / den;   // along the segment
      if (t > 0 && u >= 0 && u <= 1 && t < best) best = t;
    }
  }
  return best;
}

describe('Seestarts liegen auf dem See', () => {
  for (const lake of LAKE_STARTS) {
    it(`${lake.name}: Startpunkt im Umriss, Abstand zum Ufer und freie Wasserstrecke`, () => {
      const shape = rings(lake.id);
      const start: Pt = [lake.lon, lake.lat];
      const ref = start;
      // local shape in metres around the start
      const local = shape.map((ring) => ring.map((q) => toMetres(q, ref)));
      const origin: Pt = [0, 0];
      expect(insideLake(origin, local), `${lake.name}: Startpunkt liegt nicht auf dem Wasser`).toBe(true);

      // distance to the nearest shore segment (keep away from the bank)
      let shore = Infinity;
      for (const ring of local) for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const ex = b[0] - a[0], ey = b[1] - a[1];
        const len2 = ex * ex + ey * ey;
        if (len2 < 1e-9) { shore = Math.min(shore, Math.hypot(a[0], a[1])); continue; } // repeated vertex
        const t = Math.max(0, Math.min(1, ((0 - a[0]) * ex + (0 - a[1]) * ey) / len2));
        shore = Math.min(shore, Math.hypot(a[0] + t * ex, a[1] + t * ey));
      }
      expect(shore, `${lake.name}: Ufer zu nahe (${Math.round(shore)} m)`).toBeGreaterThan(500);

      const free = freeWaterAhead(origin, lake.heading, local);
      expect(free, `${lake.name}: nur ${Math.round(free)} m freie Wasserstrecke in Startrichtung ${lake.heading}°`).toBeGreaterThanOrEqual(2500);
    });
  }

  it('Zürichsee-Startrichtung folgt der Seeachse (nicht quer über den See wie 30°)', () => {
    const z = LAKE_STARTS.find((l) => l.id === 'zuerichsee')!;
    expect(z.heading).toBeGreaterThan(280);
    expect(z.heading).toBeLessThan(340);
  });

  it('Thunersee-Startpunkt liegt weit weg vom alten Fehlpunkt am Nordufer bei Gunten (7.73 / 46.71)', () => {
    const t = LAKE_STARTS.find((l) => l.id === 'thunersee')!;
    const [dx, dy] = toMetres([7.73, 46.71], [t.lon, t.lat]);
    expect(Math.hypot(dx, dy)).toBeGreaterThan(1500);
  });
});
