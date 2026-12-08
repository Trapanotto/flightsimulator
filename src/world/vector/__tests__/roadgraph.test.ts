import { describe, expect, it } from 'vitest';
import { LineFlag, RoadClass } from '../classes';
import { buildRoadGraph } from '../roadgraph';
import { emptyLineSet, emptyPointSet, emptyPolygonSet, type LineSet, type VectorTile } from '../types';
import { AIRPORT_TILE, fixtureTile } from './helpers';

function lines(origin: [number, number], defs: Array<{ pts: number[]; cls?: number; flags?: number }>): VectorTile {
  const coords: number[] = [], off = [0], classes: number[] = [], flags: number[] = [];
  for (const d of defs) {
    for (let i = 0; i < d.pts.length; i += 2) coords.push(d.pts[i] - origin[0], d.pts[i + 1] - origin[1]);
    off.push(coords.length / 2); classes.push(d.cls ?? RoadClass.PRIMARY); flags.push(d.flags ?? 0);
  }
  const roads: LineSet = { coords: Float32Array.from(coords), lineOffsets: Uint32Array.from(off), classes: Uint8Array.from(classes), flags: Uint8Array.from(flags) };
  return {
    z: 14, x: 0, y: 0, originX: origin[0], originZ: origin[1], bounds: { minX: 0, minZ: 0, maxX: 0, maxZ: 0 }, corners: new Float64Array(8),
    water: emptyPolygonSet(), waterways: emptyLineSet(), forest: emptyPolygonSet(), landcover: emptyPolygonSet(), landuse: emptyPolygonSet(), roads, rails: emptyLineSet(),
    buildings: emptyPolygonSet(), aeroways: { runways: emptyPolygonSet(), areas: emptyPolygonSet(), lines: emptyLineSet(), aerodromes: emptyPointSet() },
    places: emptyPointSet(), peaks: emptyPointSet(), trees: emptyPointSet(),
  };
}

describe('road graph', () => {
  it('stitches lines across tile borders (endpoints within snap) into one path', () => {
    const a = lines([1000, 1000], [{ pts: [1000, 1000, 1500, 1000, 2000, 1000] }]);
    const b = lines([3000, 1000], [{ pts: [2000.3, 1000.2, 2500, 1000, 3000, 1000] }]);
    const c = lines([5000, 5000], [{ pts: [3000.9, 1000, 3500, 1000] }]);
    const g = buildRoadGraph([a, b, c], { snap: 0.5 });
    expect(g.paths.length).toBe(2); // a+b stitched (0.36 m apart); c is 0.9 m from b's end, outside snap
  });

  it('chains a+b+c when all joints are within snap, and reports length / nodes', () => {
    const a = lines([0, 0], [{ pts: [0, 0, 1000, 0] }]);
    const b = lines([0, 0], [{ pts: [1000.3, 0.2, 2000, 0] }]);
    const c = lines([0, 0], [{ pts: [2000.2, 0, 3000, 0] }]);
    const g = buildRoadGraph([c, a, b], { snap: 0.5 });
    expect(g.paths.length).toBe(1);
    const p = g.paths[0];
    expect(p.length).toBeGreaterThan(2999); expect(p.length).toBeLessThan(3001);
    expect(p.pts.length / 2).toBe(4); // 3 lines x 2 points, minus one duplicate point per joint
  });

  it('does not join across a T junction or different classes, but records nodes', () => {
    const t = lines([0, 0], [
      { pts: [0, 0, 100, 0] }, { pts: [100, 0, 200, 0] }, { pts: [100, 0, 100, 100] },
      { pts: [200, 0, 300, 0], cls: RoadClass.MINOR },
    ]);
    const g = buildRoadGraph([t], { snap: 0.5 });
    expect(g.paths.length).toBe(4);
    const junction = g.nodePaths.findIndex((l) => l.length === 3);
    expect(junction).toBeGreaterThanOrEqual(0);
    expect(g.nodes[2 * junction]).toBeCloseTo(100); expect(g.nodes[2 * junction + 1]).toBeCloseTo(0);
  });

  it('keeps one-way direction consistent and normalises REVERSE', () => {
    const t = lines([0, 0], [
      { pts: [0, 0, 100, 0], flags: LineFlag.ONEWAY },
      { pts: [200, 0, 100, 0], flags: LineFlag.ONEWAY | LineFlag.REVERSE }, // allowed direction is 100 -> 200
    ]);
    const g = buildRoadGraph([t]);
    expect(g.paths.length).toBe(1);
    const p = g.paths[0];
    expect(p.flags & LineFlag.REVERSE).toBe(0);
    expect(p.pts[0]).toBe(0); expect(p.pts[p.pts.length - 2]).toBe(200);
    // two one-way lines pointing at each other must not be merged
    const u = lines([0, 0], [{ pts: [0, 0, 100, 0], flags: LineFlag.ONEWAY }, { pts: [200, 0, 100, 0], flags: LineFlag.ONEWAY }]);
    expect(buildRoadGraph([u]).paths.length).toBe(2); // both end at (100,0): head-on, must stay separate
  });

  it('handles a real tile (clipped lines produce a consistent graph)', async () => {
    const t = await fixtureTile(AIRPORT_TILE);
    const g = buildRoadGraph([t], { accept: (c) => c >= RoadClass.MOTORWAY && c <= RoadClass.TERTIARY });
    expect(g.paths.length).toBeGreaterThan(5);
    let total = 0;
    for (const p of g.paths) { expect(p.length).toBeGreaterThan(0); total += p.length; }
    expect(total).toBeGreaterThan(5000);
    expect(g.paths.length).toBeLessThanOrEqual(t.roads.classes.length);
  });
});
