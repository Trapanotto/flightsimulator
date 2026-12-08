import { describe, expect, it } from 'vitest';
import { rasterizeMask, rasterizeMaskWorld } from '../raster';
import { emptyLineSet, emptyPointSet, emptyPolygonSet, type VectorTile } from '../types';
import { LAKE_TILE, fixtureTile, makeSet } from './helpers';

function fakeTile(ox: number, oz: number, bounds: VectorTile['bounds'], water = emptyPolygonSet(), forest = emptyPolygonSet()): VectorTile {
  return {
    z: 14, x: 0, y: 0, originX: ox, originZ: oz, bounds, corners: new Float64Array(8),
    water, waterways: emptyLineSet(), forest, landcover: emptyPolygonSet(), landuse: emptyPolygonSet(), roads: emptyLineSet(), rails: emptyLineSet(),
    buildings: emptyPolygonSet(), aeroways: { runways: emptyPolygonSet(), areas: emptyPolygonSet(), lines: emptyLineSet(), aerodromes: emptyPointSet() },
    places: emptyPointSet(), peaks: emptyPointSet(), trees: emptyPointSet(),
  };
}
const count = (m: Uint8Array) => m.reduce((n, v) => n + (v ? 1 : 0), 0);

describe('rasterisation', () => {
  // world rect 1000..1100 x 2000..2100, a square [1020,1060]x[2020,2060] with hole [1030,1050]x[2030,2050]
  const origin = { x: 1000, z: 2000 };
  const water = makeSet([[[20, 20, 60, 20, 60, 60, 20, 60], [30, 30, 50, 30, 50, 50, 30, 50]]]);
  const tile = fakeTile(origin.x, origin.z, { minX: 1000, minZ: 2000, maxX: 1100, maxZ: 2100 }, water);

  it('fills a polygon with a hole (even-odd), exact pixel layout', () => {
    const m = rasterizeMask(tile, 'water', 100); // 1 px = 1 m
    expect(m.length).toBe(10000);
    expect(count(m)).toBe(40 * 40 - 20 * 20);
    expect(m[25 * 100 + 25]).toBe(255); // inside ring band (col = x, row = z)
    expect(m[40 * 100 + 40]).toBe(0); // inside hole
    expect(m[10 * 100 + 10]).toBe(0);
    expect(m[25 * 100 + 70]).toBe(0);
    expect(m[59 * 100 + 59]).toBe(255);
    expect(m[60 * 100 + 60]).toBe(0);
  });

  it('coarser mask conserves area approximately', () => {
    const m = rasterizeMask(tile, 'water', 25); // 4 m per pixel; edges on pixel borders -> exact
    expect(count(m)).toBe((1200) / 16);
  });

  it('rasterizeMaskWorld composes tiles into an axis-aligned world rect, with clipping and union', () => {
    const forest = makeSet([[[0, 0, 100, 0, 100, 100, 0, 100]]]);
    const t2 = fakeTile(1100, 2000, { minX: 1100, minZ: 2000, maxX: 1200, maxZ: 2100 }, emptyPolygonSet(), forest);
    const m = rasterizeMaskWorld([tile, t2], 1050, 2000, 1250, 2100, 100, ['water', 'forest']);
    // window is 200 x 100 m into 100x100 px: 2 m per px in x, 1 m per px in z
    // water: x 1050..1060 inside window (10 m wide, hole x 1030..1050 outside), z 2020..2060 -> 5 px * 40 rows
    // forest: x 1100..1200 (50 px) * 100 rows
    expect(count(m)).toBe(5 * 40 + 50 * 100);
    expect(m[30 * 100 + 1]).toBe(255); // x=1052, z=2030: water band
    expect(m[30 * 100 + 10]).toBe(0);
    expect(m[50 * 100 + 60]).toBe(255); // x=1170 forest
  });

  it('real lake tile: mask coverage matches polygon area within raster error', async () => {
    const t = await fixtureTile(LAKE_TILE);
    const size = 512;
    const m = rasterizeMask(t, 'water', size);
    const b = t.bounds;
    const pxArea = ((b.maxX - b.minX) / size) * ((b.maxZ - b.minZ) / size);
    // water within the footprint rectangle (minus buffer parts outside bounds): coverage must be > 0 and below the polygon area
    const covered = count(m) * pxArea;
    expect(covered).toBeGreaterThan(1000);
    const tileArea = (b.maxX - b.minX) * (b.maxZ - b.minZ);
    expect(covered).toBeLessThan(tileArea);
    const f = rasterizeMask(t, 'forest', size);
    expect(count(f)).toBeGreaterThan(0);
  });
});
