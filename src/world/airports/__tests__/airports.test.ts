import { describe, expect, it } from 'vitest';
import { AIRPORTS, FT, getAirport, nearestAirport, spawnOnFinal, spawnOnRunway, trafficPattern, findRunway, windsockSites } from '../data';
import { PAPI_ANGLES_DEG, elevationAngleDeg, papiDescription, papiUnitIsWhite, papiWhiteCount } from '../papi';
import { KIND, LIGHT_FLOATS, buildAirportLights } from '../lights';
import { buildSockMesh } from '../sockMesh';

const angDiff = (a: number, b: number) => Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
const dir = (h: number) => [Math.sin(h), -Math.cos(h)];

describe('airport data', () => {
  it('loads 19 airports', () => {
    expect(AIRPORTS.length).toBe(19);
    expect(getAirport('lszh')?.name).toContain('Z');
  });
  it('LSZH 16/34 is ~3700 m with matching headings', () => {
    const { runway, thr } = findRunway(getAirport('LSZH')!, '16');
    expect(runway.length).toBeGreaterThan(3600);
    expect(runway.length).toBeLessThan(3800);
    expect(angDiff(thr.heading, (160 * Math.PI) / 180)).toBeLessThan((6 * Math.PI) / 180);
    expect(angDiff(runway.ends[1].heading, (340 * Math.PI) / 180)).toBeLessThan((6 * Math.PI) / 180);
  });
  it('numbered runway headings match idents (+-12 deg) for hard runways', () => {
    for (const ap of AIRPORTS) for (const r of ap.runways) {
      if (r.surface === 'grass') continue;
      for (const e of r.ends) {
        const n = parseInt(e.ident, 10);
        expect(angDiff(e.heading, (n * 10 * Math.PI) / 180), `${ap.icao} ${e.ident}`).toBeLessThan((12 * Math.PI) / 180);
      }
    }
  });
  it('world coordinates are inside Switzerland, airports have sane positions', () => {
    for (const ap of AIRPORTS) {
      expect(ap.position[0]).toBeGreaterThan(-130000); expect(ap.position[0]).toBeLessThan(250000);
      expect(ap.position[2]).toBeGreaterThan(-110000); expect(ap.position[2]).toBeLessThan(140000);
      expect(ap.radius).toBeLessThan(6000);
    }
  });
  it('nearestAirport', () => {
    const z = getAirport('LSZH')!;
    expect(nearestAirport(z.position[0] + 500, z.position[2] - 300).icao).toBe('LSZH');
  });
});

describe('spawn helpers', () => {
  it('spawnOnRunway is on the centreline with runway heading', () => {
    const ap = getAirport('LSZH')!;
    const s = spawnOnRunway('LSZH', '34');
    const { runway, thr, other } = findRunway(ap, '34');
    expect(s.heading).toBeCloseTo(thr.heading, 6);
    // lateral offset from the centreline
    const ux = (other.position[0] - thr.position[0]) / runway.length, uz = (other.position[2] - thr.position[2]) / runway.length;
    const rx = s.position[0] - thr.position[0], rz = s.position[2] - thr.position[2];
    expect(Math.abs(rx * uz - rz * ux)).toBeLessThan(0.5);
    expect(rx * ux + rz * uz).toBeGreaterThan(0);
    expect(rx * ux + rz * uz).toBeLessThan(100);
    expect(s.position[1]).toBeCloseTo(thr.elevation, 3);
  });
  it('spawnOnFinal is on a 3 deg glide path, aligned', () => {
    const f = spawnOnFinal('LSZH', '14', 5000);
    const { thr } = findRunway(getAirport('LSZH')!, '14');
    const d = Math.hypot(f.position[0] - thr.position[0], f.position[2] - thr.position[2]);
    expect(d).toBeCloseTo(5000, 0);
    const h = f.position[1] - thr.elevation - 15;
    expect((Math.atan2(h, d) * 180) / Math.PI).toBeCloseTo(3, 1);
    const [dx, dz] = dir(f.heading);
    expect((thr.position[0] - f.position[0]) / d).toBeCloseTo(dx, 3);
    expect((thr.position[2] - f.position[2]) / d).toBeCloseTo(dz, 3);
    expect(f.speedHint).toBeGreaterThan(30);
  });
  it('unknown airport / runway throws, default runway works for all airports', () => {
    expect(() => spawnOnRunway('XXXX')).toThrow();
    expect(() => spawnOnRunway('LSZH', '99')).toThrow();
    for (const ap of AIRPORTS) expect(Number.isFinite(spawnOnRunway(ap.icao).position[0])).toBe(true);
  });
});

describe('PAPI', () => {
  it('unit logic', () => {
    expect(papiUnitIsWhite(3.0, 2.5)).toBe(true);
    expect(papiUnitIsWhite(3.0, 3.17)).toBe(false);
    expect(papiWhiteCount(3.0)).toBe(2);
    expect(papiWhiteCount(2.0)).toBe(0);
    expect(papiWhiteCount(2.7)).toBe(1);
    expect(papiWhiteCount(3.3)).toBe(3);
    expect(papiWhiteCount(4)).toBe(4);
    expect(papiDescription(2)).toBe('on slope');
    expect(PAPI_ANGLES_DEG).toEqual([2.5, 2.83, 3.17, 3.5]);
  });
  it('3 deg glide path reads on slope', () => {
    const d = 4000;
    expect(papiWhiteCount(elevationAngleDeg(d, d * Math.tan((3 * Math.PI) / 180)))).toBe(2);
  });
});

describe('lights', () => {
  it('LSZH has many lights, valid layout, PAPI units ordered', () => {
    const ap = getAirport('LSZH')!;
    const L = buildAirportLights(ap, () => null);
    expect(L.count).toBeGreaterThan(1500);
    expect(L.data.length).toBe(L.count * LIGHT_FLOATS);
    expect(Number.isFinite(L.data.reduce((a, b) => a + b, 0))).toBe(true);
    let papi = 0, strobe = 0, beacon = 0;
    for (let i = 0; i < L.count; i++) {
      const k = L.data[i * 16 + 11];
      if (k === KIND.papi) papi++; else if (k === KIND.strobe) strobe++; else if (k === KIND.beacon) beacon++;
    }
    expect(papi).toBe(3 * 2 * 4);
    expect(strobe).toBe(3 * 2 * 21);
    expect(beacon).toBe(1);
  });
  it('unlit airport has no lamps', () => {
    const ap = getAirport('LSPV')!;
    expect(buildAirportLights(ap, () => null).count).toBe(0);
  });
  it('lights stay near the airport and follow terrain', () => {
    const ap = getAirport('LSZS')!;
    const L = buildAirportLights(ap, () => 2000);
    for (let i = 0; i < L.count; i++) {
      expect(Math.hypot(L.data[i * 16], L.data[i * 16 + 2])).toBeLessThan(ap.radius + 1500);
      expect(L.data[i * 16 + 1] + ap.position[1]).toBeGreaterThan(2000);
    }
  });
  it('windsocks sit beside runways', () => {
    for (const ap of AIRPORTS) {
      const sites = windsockSites(ap);
      expect(sites.length).toBeGreaterThan(0);
      for (const s of sites) expect(Math.hypot(s.x - ap.position[0], s.z - ap.position[2])).toBeLessThan(ap.radius + 200);
    }
  });
  it('sock mesh indices valid', () => {
    const m = buildSockMesh();
    const nv = m.vertices.length / 4;
    expect(Math.max(...m.indices)).toBeLessThan(nv);
  });
});

describe('traffic pattern', () => {
  it('left-hand circuit at 1000 ft AAL', () => {
    const wp = trafficPattern('LSZH', '16');
    const { thr } = findRunway(getAirport('LSZH')!, '16');
    expect(wp.length).toBeGreaterThanOrEqual(6);
    const down = wp.find((w) => w.name === 'downwind-abeam')!;
    expect(down.position[1] - thr.elevation).toBeCloseTo(1000 * FT, 0);
    // downwind is on the left of the runway heading
    const [ux, uz] = dir(thr.heading);
    const rx = down.position[0] - thr.position[0], rz = down.position[2] - thr.position[2];
    const left = rx * uz + rz * -ux; // dot with left vector (hz, -hx)
    expect(left).toBeGreaterThan(1000);
    // downwind flies opposite to the runway
    expect(angDiff(down.heading, thr.heading + Math.PI)).toBeLessThan(0.01);
    for (const w of wp) {
      expect(w.position[1] - thr.elevation).toBeLessThan(1000 * FT + 1);
      expect(w.position[1] - thr.elevation).toBeGreaterThan(-1);
      expect(Math.hypot(w.position[0] - thr.position[0], w.position[2] - thr.position[2])).toBeLessThan(8000);
    }
    // consecutive legs: heading points roughly to the next waypoint
    for (let i = 1; i < wp.length - 2; i++) {
      const a = wp[i], b = wp[i + 1];
      const hd = Math.atan2(b.position[0] - a.position[0], -(b.position[2] - a.position[2]));
      expect(angDiff(hd, a.heading), `${a.name}`).toBeLessThan(0.35);
    }
  });
});
