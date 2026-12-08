import { describe, expect, it } from 'vitest';
import { cumulativeLengths, closestOnPolyline, pointAtDistance, pointInPolygonSet, polygonArea, polygonSetArea, polylineLength, resamplePolyline } from '../geom';
import { triangulatePolygon, triangulatePolygonSet } from '../triangulate';
import type { PolygonSet } from '../types';
import { LAKE_TILE, AIRPORT_TILE, fixtureTile, makeSet } from './helpers';

function triArea(set: PolygonSet, idx: Uint32Array): number {
  let a = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const [p, q, r] = [idx[i], idx[i + 1], idx[i + 2]];
    const x0 = set.coords[2 * p], z0 = set.coords[2 * p + 1];
    a += Math.abs((set.coords[2 * q] - x0) * (set.coords[2 * r + 1] - z0) - (set.coords[2 * r] - x0) * (set.coords[2 * q + 1] - z0)) / 2;
  }
  return a;
}
/** Signed (x,z) area of all triangles: negative = faces +y (see triangulate.ts). */
function triSigned(set: PolygonSet, idx: Uint32Array): number {
  let a = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const [p, q, r] = [idx[i], idx[i + 1], idx[i + 2]];
    const x0 = set.coords[2 * p], z0 = set.coords[2 * p + 1];
    a += ((set.coords[2 * q] - x0) * (set.coords[2 * r + 1] - z0) - (set.coords[2 * r] - x0) * (set.coords[2 * q + 1] - z0)) / 2;
  }
  return a;
}

describe('triangulation', () => {
  it('square with a square hole', () => {
    const s = makeSet([[[0, 0, 100, 0, 100, 100, 0, 100], [30, 30, 70, 30, 70, 70, 30, 70]]]);
    const idx = triangulatePolygon(s, 0);
    expect(idx.length / 3).toBe(8);
    expect(triArea(s, idx)).toBeCloseTo(10000 - 1600, 3);
    expect(polygonArea(s, 0)).toBeCloseTo(8400, 3);
  });
  it('concave L shape and a ring with two holes', () => {
    const L = [0, 0, 100, 0, 100, 40, 40, 40, 40, 100, 0, 100];
    const s = makeSet([[L], [[0, 0, 200, 0, 200, 200, 0, 200], [20, 20, 60, 20, 60, 60, 20, 60], [100, 100, 160, 100, 130, 170]]]);
    expect(triArea(s, triangulatePolygon(s, 0))).toBeCloseTo(100 * 100 - 60 * 60, 3);
    expect(triArea(s, triangulatePolygon(s, 1))).toBeCloseTo(40000 - 1600 - 0.5 * 60 * 70, 2);
  });
  it('triangles face +y (negative signed (x,z) area) for CW exteriors', () => {
    const s = makeSet([[[0, 0, 10, 0, 10, 10, 0, 10]]]);
    expect(triSigned(s, triangulatePolygonSet(s))).toBeCloseTo(-100, 5);
  });
  it('real tiles: triangulated area equals polygon area for every polygon', async () => {
    let checked = 0, bad = 0;
    for (const tile of [LAKE_TILE, AIRPORT_TILE]) {
      const t = await fixtureTile(tile);
      for (const set of [t.water, t.forest, t.landcover, t.landuse, t.buildings, t.aeroways.runways]) {
        const np = set.polygonOffsets.length - 1;
        for (let p = 0; p < np; p++) {
          const A = polygonArea(set, p);
          if (A < 0.5) continue;
          const idx = triangulatePolygon(set, p);
          checked++;
          if (Math.abs(triArea(set, idx) - A) > 1e-3 * A + 0.05) bad++;
        }
        // whole-set path agrees too
        const idx = triangulatePolygonSet(set);
        expect(idx.length % 3).toBe(0);
      }
    }
    expect(checked).toBeGreaterThan(200);
    expect(bad).toBe(0);
  });
});

describe('point in polygon set', () => {
  it('respects holes, origin and class filter', () => {
    const s = makeSet([[[0, 0, 100, 0, 100, 100, 0, 100], [30, 30, 70, 30, 70, 70, 30, 70]], [[200, 0, 300, 0, 300, 100, 200, 100]]], [1, 3]);
    const ox = 1000, oz = -2000;
    expect(pointInPolygonSet(s, ox, oz, ox + 10, oz + 10)).toBe(true);
    expect(pointInPolygonSet(s, ox, oz, ox + 50, oz + 50)).toBe(false); // in hole
    expect(pointInPolygonSet(s, ox, oz, ox + 250, oz + 50)).toBe(true);
    expect(pointInPolygonSet(s, ox, oz, ox + 250, oz + 50, (c) => c !== 3)).toBe(false);
    expect(pointInPolygonSet(s, ox, oz, ox + 150, oz + 50)).toBe(false);
    expect(polygonSetArea(s)).toBeCloseTo(8400 + 10000, 3);
  });
  it('real lake polygon: a triangle centroid is inside, far point is outside', async () => {
    const t = await fixtureTile(LAKE_TILE);
    const idx = triangulatePolygon(t.water, 0);
    const [a, b, c] = [idx[0], idx[1], idx[2]];
    const cx = (t.water.coords[2 * a] + t.water.coords[2 * b] + t.water.coords[2 * c]) / 3;
    const cz = (t.water.coords[2 * a + 1] + t.water.coords[2 * b + 1] + t.water.coords[2 * c + 1]) / 3;
    expect(pointInPolygonSet(t.water, t.originX, t.originZ, t.originX + cx, t.originZ + cz)).toBe(true);
    expect(pointInPolygonSet(t.water, t.originX, t.originZ, t.originX + 1e6, t.originZ)).toBe(false);
  });
});

describe('polylines', () => {
  const pts = [0, 0, 100, 0, 100, 100];
  it('length, point at distance, heading', () => {
    expect(polylineLength(pts)).toBe(200);
    const p = pointAtDistance(pts, 150);
    expect(p.x).toBeCloseTo(100); expect(p.z).toBeCloseTo(50);
    expect(p.heading).toBeCloseTo(Math.atan2(0, -100)); // moving +z (south) => heading pi
    expect(pointAtDistance(pts, 50).heading).toBeCloseTo(Math.PI / 2); // east
    expect(pointAtDistance(pts, -5).x).toBe(0);
    expect(pointAtDistance(pts, 1e9).z).toBe(100);
    expect(cumulativeLengths(pts)[2]).toBe(200);
  });
  it('resample keeps ends and spacing', () => {
    const r = resamplePolyline(pts, 25);
    expect(r.length / 2).toBe(9);
    expect(r[0]).toBe(0); expect(r[r.length - 2]).toBeCloseTo(100); expect(r[r.length - 1]).toBeCloseTo(100);
  });
  it('closest point', () => {
    const c = closestOnPolyline(pts, 60, -10);
    expect(c.dist).toBeCloseTo(10); expect(c.along).toBeCloseTo(60);
  });
});
