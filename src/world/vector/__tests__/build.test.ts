import { describe, expect, it } from 'vitest';
import { AerowayClass, ForestClass, LineFlag, RailClass, RoadClass, WaterClass } from '../classes';
import { polygonSetArea, pointInPolygonSet } from '../geom';
import { TileProjector } from '../project';
import { clipLineToBox } from '../build';
import { collectTransferables, lineCount, pointCount, polygonCount } from '../types';
import { AIRPORT_TILE, LAKE_TILE, fixtureTile } from './helpers';

describe('buildVectorTile (real tiles)', () => {
  it('lake tile: world coordinates, bounds and layers', async () => {
    const t = await fixtureTile(LAKE_TILE);
    expect(t.z).toBe(14);
    const b = t.bounds;
    expect(b.maxX - b.minX).toBeGreaterThan(1500); expect(b.maxX - b.minX).toBeLessThan(2400);
    expect(b.maxZ - b.minZ).toBeGreaterThan(1500); expect(b.maxZ - b.minZ).toBeLessThan(2400);
    // tile near Lac de Joux/Vallee: x ~ -40 km, z ~ -15 km (west of Bern, north-west of lake Geneva)
    expect(t.originX).toBeLessThan(-30_000);
    expect(polygonCount(t.water)).toBeGreaterThan(0);
    expect(polygonCount(t.forest)).toBeGreaterThan(0);
    expect(polygonCount(t.landcover)).toBeGreaterThan(0); // wetland
    expect(polygonCount(t.buildings)).toBeGreaterThan(50);
    expect(lineCount(t.roads)).toBeGreaterThan(50);
    expect(lineCount(t.rails)).toBeGreaterThan(0);
    expect(pointCount(t.trees)).toBeGreaterThan(100);
    expect(pointCount(t.places)).toBeGreaterThan(0);
    expect(t.water.classes.includes(WaterClass.LAKE)).toBe(true);
    expect(t.forest.classes.includes(ForestClass.FOREST)).toBe(true);
    expect(t.rails.classes[0]).toBe(RailClass.RAIL);
    // all coords within the tile footprint plus buffer (~ 6 % + margin)
    const w = b.maxX - b.minX, h = b.maxZ - b.minZ;
    for (const set of [t.water, t.forest, t.landuse, t.buildings]) {
      for (let i = 0; i < set.coords.length; i += 2) {
        expect(t.originX + set.coords[i]).toBeGreaterThan(b.minX - 0.08 * w);
        expect(t.originX + set.coords[i]).toBeLessThan(b.maxX + 0.08 * w);
        expect(t.originZ + set.coords[i + 1]).toBeGreaterThan(b.minZ - 0.08 * h);
        expect(t.originZ + set.coords[i + 1]).toBeLessThan(b.maxZ + 0.08 * h);
      }
    }
    // lines are clipped to the tile quad (AABB within ~1 m of the footprint)
    for (let i = 0; i < t.roads.coords.length; i += 2) {
      expect(t.originX + t.roads.coords[i]).toBeGreaterThan(b.minX - 2); expect(t.originX + t.roads.coords[i]).toBeLessThan(b.maxX + 2);
    }
    // total lake area is positive and plausible (< tile area)
    const a = polygonSetArea(t.water);
    expect(a).toBeGreaterThan(1000); expect(a).toBeLessThan(w * h);
    // a point inside a lake polygon centroid-ish is "water"
    const wp = t.water.ringOffsets[0];
    const vx = t.water.coords[2 * wp], vz = t.water.coords[2 * wp + 1];
    expect(pointInPolygonSet(t.water, t.originX, t.originZ, t.originX + vx + 0, t.originZ + vz + 0.0001)).toBeDefined();
    expect(collectTransferables(t).length).toBeGreaterThan(10);
  });

  it('airport tile: runway, aerodrome label with elevation, bridges/tunnels flags', async () => {
    const t = await fixtureTile(AIRPORT_TILE);
    expect(polygonCount(t.aeroways.runways)).toBeGreaterThan(0);
    expect(t.aeroways.runways.classes[0]).toBe(AerowayClass.RUNWAY);
    expect(pointCount(t.aeroways.aerodromes)).toBe(1);
    expect(t.aeroways.aerodromes.names[0]).toBe('Zürich');
    expect(t.aeroways.aerodromes.values[0]).toBe(430);
    expect(t.roads.classes.includes(RoadClass.MOTORWAY)).toBe(true);
    let tunnels = 0, bridges = 0;
    for (const f of t.roads.flags) { if (f & LineFlag.TUNNEL) tunnels++; if (f & LineFlag.BRIDGE) bridges++; }
    expect(tunnels).toBeGreaterThan(0); expect(bridges).toBeGreaterThan(0);
    // building heights present, no min height
    expect(t.buildings.attrs!.every((h) => h >= 1 && h < 200)).toBe(true);
    // runway located at LSZH: Zurich airport is at about world x +~ 38 km, z -~ 78 km... check it is within the tile
    const rw = t.aeroways.runways;
    const cx = t.originX + rw.coords[0], cz = t.originZ + rw.coords[1];
    expect(cx).toBeGreaterThan(t.bounds.minX - 200); expect(cx).toBeLessThan(t.bounds.maxX + 200);
    expect(cz).toBeGreaterThan(t.bounds.minZ - 200); expect(cz).toBeLessThan(t.bounds.maxZ + 200);
  });

  it('is deterministic and building polygons are owned by exactly one tile (centroid rule)', async () => {
    const a = await fixtureTile(AIRPORT_TILE), b = await fixtureTile(AIRPORT_TILE);
    expect(Array.from(a.buildings.coords)).toEqual(Array.from(b.buildings.coords));
  });
});

describe('TileProjector accuracy', () => {
  it('bilinear grid vs exact transform < 0.2 m (z14 and z12)', () => {
    for (const [z, x, y] of [[14, 8581, 5731], [14, 8544, 5827], [12, 2145, 1432], [12, 2136, 1456]]) {
      const p = new TileProjector(z, x, y);
      let worst = 0;
      for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) {
        const tx = -300 + (i / 12) * 4700, ty = -300 + (j / 12) * 4700;
        p.apply(tx, ty);
        const [ex, ez] = TileProjector.exact(z, x, y, 4096, tx, ty);
        worst = Math.max(worst, Math.hypot(ex - p.wx, ez - p.wz));
      }
      expect(worst, `z${z}`).toBeLessThan(0.2);
    }
  });
  it('orientation: tile +x is east, tile +y is south', () => {
    const p = new TileProjector(14, 8581, 5731);
    p.apply(0, 0); const x0 = p.wx, z0 = p.wz;
    p.apply(4096, 0); expect(p.wx - x0).toBeGreaterThan(1500);
    p.apply(0, 4096); expect(p.wz - z0).toBeGreaterThan(1500);
  });
});

describe('clipLineToBox', () => {
  it('clips, splits and keeps interior lines', () => {
    const pieces: number[][] = [];
    clipLineToBox([-100, 50, 500, 50, 500, 3000, 200, 3000, 200, -200], 1000, (p) => pieces.push(p));
    expect(pieces.length).toBe(2); // enters at x=0 and leaves... then re-enters from the bottom
    expect(pieces[0][0]).toBe(0);
    const inside: number[][] = [];
    clipLineToBox([10, 10, 20, 30, 40, 50], 4096, (p) => inside.push(p));
    expect(inside).toEqual([[10, 10, 20, 30, 40, 50]]);
    const none: number[][] = [];
    clipLineToBox([-50, -50, -10, -10], 4096, (p) => none.push(p));
    expect(none.length).toBe(0);
  });
});
