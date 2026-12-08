import { describe, expect, it } from 'vitest';
import { AIRPORTS, getAirport } from '../data';
import { buildLayout, getLayout, layoutFootprints, runwayObbs, encodeGlyphs, identNumber } from '../layout';
import { obbCorners, obbOverlap, distPointSeg, type P2 } from '../geom';

describe('airport layout kit', () => {
  it('curated airports have terminals, towers, hangars, stands and aircraft', () => {
    for (const icao of ['LSZH', 'LSGG', 'LSZB', 'LSGS', 'LSZS', 'LSZA']) {
      const l = getLayout(getAirport(icao)!);
      expect(l.curated, icao).toBe(true);
      expect(l.aprons.length, icao).toBeGreaterThan(0);
      expect(l.taxiways.length, icao).toBeGreaterThan(1);
      expect(l.structs.some((s) => s.type === 'terminal'), icao).toBe(true);
      expect(l.structs.some((s) => s.type === 'cab'), `${icao} tower`).toBe(true);
      expect(l.structs.some((s) => s.type === 'hangar'), icao).toBe(true);
      expect(l.structs.some((s) => s.type === 'tank'), icao).toBe(true);
      expect(l.planes.length, icao).toBeGreaterThan(2);
    }
    const z = getLayout(getAirport('LSZH')!);
    expect(z.structs.filter((s) => s.type === 'bridge').length).toBeGreaterThan(15);
    expect(z.planes.filter((p) => p.kind === 'airliner').length).toBeGreaterThan(15);
    expect(z.holds.length).toBeGreaterThanOrEqual(4);
    for (const icao of ['LSGG', 'LSGS', 'LSZA']) expect(getLayout(getAirport(icao)!).holds.length, icao).toBeGreaterThanOrEqual(2);
  });

  it('every airport with a hard runway has an apron and nothing overlaps a runway', () => {
    for (const ap of AIRPORTS) {
      const l = buildLayout(ap);
      const hard = ap.runways.some((r) => r.surface !== 'grass' && r.length >= 450);
      if (hard) expect(l.aprons.length, ap.icao).toBeGreaterThan(0);
      const rw = runwayObbs(ap, 12);
      for (const f of layoutFootprints(l)) for (let i = 0; i < rw.length; i++) {
        expect(obbOverlap(f, rw[i], 0), `${ap.icao} footprint (${Math.round(f.cx)},${Math.round(f.cz)}) vs runway ${ap.runways[i].ends[0].ident}`).toBe(false);
      }
      for (const p of l.planes) {
        for (let i = 0; i < rw.length; i++) {
          const half = p.length * 0.6;
          expect(obbOverlap({ cx: p.x, cz: p.z, heading: p.heading, len: half * 2, wid: half * 2 }, rw[i], 0), `${ap.icao} aircraft at ${Math.round(p.x)},${Math.round(p.z)}`).toBe(false);
        }
      }
    }
  });

  it('parked aircraft do not overlap each other or the buildings', () => {
    for (const icao of ['LSZH', 'LSGG']) {
      const l = getLayout(getAirport(icao)!);
      const air = l.planes.filter((p) => p.kind === 'airliner');
      for (let i = 0; i < air.length; i++) for (let j = i + 1; j < air.length; j++) {
        expect(Math.hypot(air[i].x - air[j].x, air[i].z - air[j].z), `${icao} stands ${i}/${j}`).toBeGreaterThan(30);
      }
      for (const p of air) for (const o of l.obstacles) {
        expect(obbOverlap({ cx: p.x, cz: p.z, heading: p.heading, len: p.length * 0.9, wid: p.length * 0.9 }, o, 0), `${icao} plane in a building`).toBe(false);
      }
    }
  });

  it('taxiway holding positions are on a taxiway and outside the runway strip', () => {
    for (const icao of ['LSZH', 'LSGG']) {
      const ap = getAirport(icao)!;
      const l = getLayout(ap);
      for (const h of l.holds) {
        const rw = ap.runways[h.runway];
        const a = rw.ends[0].position, b = rw.ends[1].position;
        const d = distPointSeg(h.x, h.z, [a[0], a[2]] as P2, [b[0], b[2]] as P2);
        expect(d).toBeGreaterThan(rw.width / 2 + 20);
        expect(d).toBeLessThan(rw.width / 2 + 90);
        expect(Math.hypot(h.dx, h.dz)).toBeCloseTo(1, 3);
      }
    }
  });

  it('glyph packing round-trips', () => {
    const v = encodeGlyphs('1028', true);
    expect(v & 31).toBe(1);
    expect((v >> 5) & 31).toBe(0);
    expect((v >> 10) & 31).toBe(2);
    expect((v >> 15) & 31).toBe(8);
    expect((v & (1 << 20)) !== 0).toBe(true);
    expect((encodeGlyphs('A') >> 5) & 31).toBe(31);
    expect(identNumber('28R')).toBe(28);
    expect(Number.isInteger(v)).toBe(true);
    expect(v).toBeLessThan(2 ** 24);
    void obbCorners;
  });
});
