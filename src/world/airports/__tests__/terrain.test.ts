import { describe, expect, it } from 'vitest';
import { getAirport } from '../data';
import { PAVE_FLOATS, PAVE_GRID, PAVE_LIFT, buildAirportGeo } from '../buildGeo';
import { getLayout } from '../layout';
import { pavementAt, surfaceHeight } from '../surface';
import { buildAirportLights, LIGHT_FLOATS } from '../lights';
import { STRUCT_TYPE_ID } from '../layout';
import { INST_FLOATS } from '../buildGeo';

// bumpy terrain: slope + undulation that a flat threshold-height pavement would miss by > 1 m
const terrain = (x: number, z: number) => 500 + 0.004 * x - 0.003 * z + 1.2 * Math.sin(x * 0.02) + 0.8 * Math.cos(z * 0.031);

describe('pavement follows the terrain', () => {
  it('every pavement vertex sits ground + a few cm (LSZB, LSZH), on a <= 10 m grid', () => {
    for (const icao of ['LSZB', 'LSZH', 'LSZS']) {
      const ap = getAirport(icao)!;
      const geo = buildAirportGeo(ap, getLayout(ap), terrain);
      const n = geo.pave.vertices.length / PAVE_FLOATS;
      let maxErr = 0;
      for (let i = 0; i < n; i++) {
        const o = i * PAVE_FLOATS;
        const x = geo.pave.vertices[o] + ap.position[0], y = geo.pave.vertices[o + 1] + ap.elevation, z = geo.pave.vertices[o + 2] + ap.position[2];
        const kind = geo.pave.vertices[o + 5];
        const lift = kind === 0 ? PAVE_LIFT.runway : kind === 1 ? PAVE_LIFT.taxiway : PAVE_LIFT.apron;
        maxErr = Math.max(maxErr, Math.abs(y - (terrain(x, z) + lift)));
      }
      expect(maxErr, icao).toBeLessThan(0.01);   // float32 rounding only
      // edge length of every triangle <= ~ grid * 1.6 (diagonals) except runway rows (10 m in s, wide in t)
      let long = 0;
      for (let i = 0; i < geo.pave.indices.length; i += 3) {
        const a = geo.pave.indices[i] * PAVE_FLOATS, b = geo.pave.indices[i + 1] * PAVE_FLOATS;
        const len = Math.hypot(geo.pave.vertices[a] - geo.pave.vertices[b], geo.pave.vertices[a + 2] - geo.pave.vertices[b + 2]);
        if (len > PAVE_GRID * 1.7 && geo.pave.vertices[a + 5] === 2) long++;
      }
      expect(long, `${icao} apron cells`).toBe(0);
    }
  });

  it('lights and structures follow the terrain too', () => {
    const ap = getAirport('LSZB')!;
    const L = buildAirportLights(ap, terrain);
    let worst = 0;
    for (let i = 0; i < L.count; i++) {
      const o = i * LIGHT_FLOATS;
      const x = L.data[o] + ap.position[0], z = L.data[o + 2] + ap.position[2], y = L.data[o + 1] + ap.elevation;
      const h = y - terrain(x, z);
      if (h < -0.05) worst++;
    }
    expect(worst).toBe(0);
    const geo = buildAirportGeo(ap, getLayout(ap), terrain);
    for (let i = 0; i < geo.instCount.box; i++) {
      const o = i * INST_FLOATS;
      const x = geo.inst.box[o] + ap.position[0], z = geo.inst.box[o + 2] + ap.position[2], y = geo.inst.box[o + 1] + ap.elevation;
      expect(y - terrain(x, z)).toBeGreaterThan(-1.5);
    }
  });

  it('surfaceHeight: on runway = ground + lift, null off pavement, taxiway / apron recognised', () => {
    const ap = getAirport('LSZH')!;
    const l = getLayout(ap);
    const rw = ap.runways[1];
    const mx = (rw.ends[0].position[0] + rw.ends[1].position[0]) / 2, mz = (rw.ends[0].position[2] + rw.ends[1].position[2]) / 2;
    expect(surfaceHeight(ap, l, terrain, mx, mz)).toBeCloseTo(terrain(mx, mz) + PAVE_LIFT.runway, 6);
    expect(pavementAt(ap, l, mx, mz)).toBe('runway');
    expect(surfaceHeight(ap, l, terrain, ap.position[0] - 3000, ap.position[2] - 3000)).toBeNull();
    expect(surfaceHeight(ap, l, () => null, mx, mz)).toBeNull();
    const a = l.aprons[0];
    expect(pavementAt(ap, l, a.cx, a.cz)).toBe('apron');
    const t = l.taxiways[0];
    const m = t.pts[0];
    expect(['taxiway', 'runway']).toContain(pavementAt(ap, l, (m[0] + t.pts[1][0]) / 2, (m[1] + t.pts[1][1]) / 2));
  });

  it('taxiway signs exist (hold + junction + location), with usable size, and floodlight pools are generated', () => {
    const ap = getAirport('LSZH')!;
    const geo = buildAirportGeo(ap, getLayout(ap), terrain);
    let signs = 0, hold = 0, loc = 0, dir = 0;
    for (let i = 0; i < geo.instCount.box; i++) {
      const o = i * INST_FLOATS;
      if (Math.round(geo.inst.box[o + 7]) !== STRUCT_TYPE_ID.sign) continue;
      signs++;
      const seed = geo.inst.box[o + 11];
      expect(geo.inst.box[o + 5]).toBeGreaterThanOrEqual(1.2);
      if (seed & (1 << 21)) loc++; else if (seed & (1 << 22)) dir++; else hold++;
    }
    expect(signs).toBeGreaterThan(10);
    expect(hold).toBeGreaterThanOrEqual(4 * 2);
    expect(loc).toBeGreaterThan(3);
    expect(dir).toBeGreaterThan(1);
    expect(geo.pools.count).toBeGreaterThan(30);
  });
});
