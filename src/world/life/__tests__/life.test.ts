import { describe, expect, it } from 'vitest';
import { qfromHPR, quat } from '../../../core/math';
import { emptyLineSet, emptyPointSet, emptyPolygonSet, type LineSet, type VectorTile } from '../../vector/types';
import { LineFlag, RoadClass } from '../../vector/classes';
import type { VectorTileService } from '../../vector/service';
import { catenaryHeight, catenaryParamForSag, catenarySag } from '../catenary';
import { balloonWindow, ferryActivity, fireworksActive, lightsOn, pastureSeason, summerFactor, thermalActivity, trafficDensity } from '../density';
import { advance, HistoryBuf, LineNetwork, pointBehind, samplePiece, straightestPolicy, type Cursor, type PathPoint } from '../network';
import { quatHPR } from '../util';
import { easeLeg } from '../boats';
import { RoadTraffic } from '../traffic';
import { MeshRenderer, SpriteRenderer } from '../render/renderer';
import { buildLifeMeshes, MESH_COUNT } from '../render/meshes';
import type { LifeContext } from '../context';
import { chooseRunway, parseAirports } from '../air/airtraffic';
import airports from '../../../data/airports.json';

const pt = (): PathPoint => ({ x: 0, z: 0, heading: 0, y: 0 });

function lineSet(lines: number[][], cls: number, flags = 0): LineSet {
  const coords: number[] = [], off = [0];
  for (const l of lines) { coords.push(...l); off.push(coords.length / 2); }
  return { coords: Float32Array.from(coords), lineOffsets: Uint32Array.from(off), classes: new Uint8Array(lines.length).fill(cls), flags: new Uint8Array(lines.length).fill(flags) };
}

describe('line network + path following', () => {
  it('constant speed and continuity across a tile seam', () => {
    const net = new LineNetwork();
    // tile A (origin 0): (0,0)->(500,0) ; tile B (origin 1000,0): local (-500,0)->(-500,400) i.e. world (500,0)->(500,400)
    net.addLines(1, lineSet([[0, 0, 250, 0, 500, 0]], RoadClass.PRIMARY), 0, 0, () => true);
    net.addLines(2, lineSet([[-500, 0, -500, 400]], RoadClass.PRIMARY), 1000, 0, () => true);
    expect(net.pieces.size).toBe(2);
    const a = [...net.pieces].find((p) => p.tile === 1)!;
    const c: Cursor = { piece: a, s: 0, dir: 1 };
    const p = pt();
    let px = 0, pz = 0, total = 0;
    const v = 20, dt = 1 / 60;
    for (let i = 0; i < 60 * 40; i++) {
      advance(c, net, v * dt, straightestPolicy, 1);
      samplePiece(c.piece, c.s, p);
      const step = Math.hypot(p.x - px, p.z - pz);
      if (i > 0) expect(step).toBeLessThan(v * dt * 1.0001 + 1e-6); // never jumps
      total += step;
      px = p.x; pz = p.z;
      if (c.piece.tile === 2 && c.s > 300) break;
    }
    expect(c.piece.tile).toBe(2);
    // path is an L: euclidean steps along straight segments sum to the travelled distance except at the corner
    expect(total).toBeGreaterThan(780);
  });

  it('one-way pieces are not entered backwards, dead ends U-turn', () => {
    const net = new LineNetwork();
    net.addLines(1, lineSet([[0, 0, 100, 0]], RoadClass.MINOR), 0, 0, () => true);
    net.addLines(1, lineSet([[200, 0, 100, 0]], RoadClass.MINOR, LineFlag.ONEWAY), 0, 0, () => true); // points INTO the node
    const a = [...net.pieces].find((p) => !(p.flags & LineFlag.ONEWAY))!;
    const c: Cursor = { piece: a, s: 90, dir: 1 };
    advance(c, net, 30, straightestPolicy, 3);
    expect(c.piece).toBe(a); // could not enter the one-way piece against its direction → turned around
    expect(c.dir).toBe(-1);
    expect(c.s).toBeCloseTo(80, 5);
  });

  it('REVERSE flag flips the travel direction of one-way lines', () => {
    const net = new LineNetwork();
    net.addLines(1, lineSet([[0, 0, 100, 0]], RoadClass.MINOR, LineFlag.ONEWAY | LineFlag.REVERSE), 0, 0, () => true);
    const p = [...net.pieces][0];
    expect(p.pts[0]).toBe(100);
    expect(p.flags & LineFlag.REVERSE).toBe(0);
  });

  it('pointBehind follows the travelled history (articulated chains)', () => {
    const net = new LineNetwork();
    net.addPolyline(1, 0, [0, 0, 100, 0], RoadClass.PRIMARY);
    net.addPolyline(1, 1, [100, 0, 100, 100], RoadClass.PRIMARY);
    const first = [...net.pieces][0];
    const c: Cursor = { piece: first, s: 0, dir: 1 };
    const h = new HistoryBuf(8);
    advance(c, net, 150, straightestPolicy, 0, h);
    const p = pt();
    pointBehind(c, h, 0, p);
    expect(p.x).toBeCloseTo(100); expect(p.z).toBeCloseTo(50);
    pointBehind(c, h, 80, p);
    expect(p.x).toBeCloseTo(70); expect(p.z).toBeCloseTo(0);
    // heading along travel: east on the first leg (pi/2)
    expect(p.heading).toBeCloseTo(Math.PI / 2);
  });

  it('removing a tile kills its pieces and unlinks nodes', () => {
    const net = new LineNetwork();
    net.addPolyline(1, 0, [0, 0, 100, 0], RoadClass.PRIMARY);
    const b = net.addPolyline(2, 0, [100, 0, 200, 0], RoadClass.PRIMARY);
    net.removeTile(2);
    expect(b.alive).toBe(false);
    const a = [...net.pieces][0];
    expect(net.continuations(a, 1, [])).toBe(0);
  });
});

describe('density functions', () => {
  it('traffic has rush hours and a quiet night', () => {
    expect(trafficDensity(3)).toBeLessThan(0.12);
    expect(trafficDensity(7.5)).toBeGreaterThan(0.9);
    expect(trafficDensity(17.5)).toBeGreaterThan(0.9);
    expect(trafficDensity(11)).toBeGreaterThan(0.5);
    expect(trafficDensity(11)).toBeLessThan(trafficDensity(17.5));
    expect(trafficDensity(3, true)).toBeGreaterThan(trafficDensity(3));
    for (let h = 0; h < 24; h += 0.25) { const d = trafficDensity(h); expect(d).toBeGreaterThanOrEqual(0); expect(d).toBeLessThanOrEqual(1); }
    expect(trafficDensity(24.5)).toBeCloseTo(trafficDensity(0.5));
  });
  it('seasons, thermals, balloons, lights, fireworks', () => {
    expect(summerFactor(200)).toBeGreaterThan(0.95);
    expect(summerFactor(20)).toBeLessThan(0.05);
    expect(thermalActivity(190, 14)).toBeGreaterThan(0.8);
    expect(thermalActivity(190, 3)).toBeLessThan(0.01);
    expect(thermalActivity(15, 14)).toBeLessThan(0.05);
    expect(balloonWindow(7.5, 1, 0, 0.2)).toBeGreaterThan(0.9);
    expect(balloonWindow(13, 1, 0, 0.8)).toBeLessThan(0.01);
    expect(balloonWindow(7.5, 9, 0, 0.2)).toBeLessThan(0.01);
    expect(lightsOn(0.3)).toBe(0);
    expect(lightsOn(-0.2)).toBe(1);
    expect(lightsOn(0.0, 1.0)).toBeLessThan(lightsOn(0.0, 0.0)); // low random = early switch-on
    expect(fireworksActive(213, 22.5)).toBe(1);
    expect(fireworksActive(213, 20)).toBe(0);
    expect(fireworksActive(214, 0.1)).toBe(1);
    expect(fireworksActive(100, 23)).toBe(0);
    expect(pastureSeason(200, 12)).toBe(1);
    expect(pastureSeason(20, 12)).toBe(0);
    expect(ferryActivity(200, 12)).toBeGreaterThan(ferryActivity(15, 12));
    expect(ferryActivity(200, 3)).toBe(0);
  });
});

describe('catenary', () => {
  it('passes through both supports', () => {
    for (const [L, h0, h1, sag] of [[300, 1000, 1000, 10], [800, 1200, 1500, 25], [1500, 2000, 1400, 50]]) {
      const a = catenaryParamForSag(L, sag);
      expect(catenaryHeight(0, L, h0, h1, a)).toBeCloseTo(h0, 6);
      expect(catenaryHeight(L, L, h0, h1, a)).toBeCloseTo(h1, 6);
    }
  });
  it('level span has the requested mid sag, symmetric and below the chord', () => {
    const L = 600, a = catenaryParamForSag(L, 18);
    expect(catenarySag(L / 2, L, 500, 500, a)).toBeCloseTo(18, 3);
    expect(catenaryHeight(150, L, 500, 500, a)).toBeCloseTo(catenaryHeight(450, L, 500, 500, a), 6);
    for (let x = 10; x < L; x += 10) expect(catenarySag(x, L, 500, 700, a)).toBeGreaterThan(0);
  });
  it('tight limit → straight line', () => {
    expect(catenaryHeight(50, 100, 0, 10, catenaryParamForSag(100, 0))).toBeCloseTo(5, 6);
  });
});

describe('misc maths', () => {
  it('quatHPR matches core qfromHPR', () => {
    const q = quat(), o = new Float32Array(4);
    for (const [h, p, r] of [[0, 0, 0], [1, 0.2, -0.3], [4, -0.5, 0.7], [2.5, 0.1, 1.2]]) {
      qfromHPR(q, h, p, r); quatHPR(o, 0, h, p, r);
      for (let i = 0; i < 4; i++) expect(o[i]).toBeCloseTo(q[i], 5);
    }
  });
  it('easeLeg is monotonic from 0 to 1 with continuous speed', () => {
    let prev = 0;
    for (let u = 0; u <= 1.0001; u += 0.01) { const e = easeLeg(u, 0.1); expect(e).toBeGreaterThanOrEqual(prev - 1e-12); prev = e; }
    expect(easeLeg(1, 0.1)).toBe(1);
    expect(easeLeg(0.5, 0.1)).toBeCloseTo(0.5, 6);
  });
  it('meshes build with sane bounds', () => {
    const m = buildLifeMeshes();
    expect(m.length).toBe(MESH_COUNT);
    for (const d of m) {
      expect(d.triangleCount).toBeGreaterThan(4);
      expect(d.triangleCount).toBeLessThan(5000);
      for (const v of d.vertices) expect(Number.isFinite(v)).toBe(true);
    }
  });
  it('airports parse to world runways and pick the into-wind direction', () => {
    const apts = parseAirports(airports as never);
    const bern = apts.find((a) => a.icao === 'LSZB')!;
    expect(bern.runways.length).toBeGreaterThan(0);
    // wind from the north-west (blowing to the south-east: +x, +z) → land towards NW, i.e. runway 32 (≈ 320°)
    const r = chooseRunway(bern, 5, 5, 1000)!;
    const deg = ((r.heading * 180) / Math.PI + 360) % 360;
    expect(Math.abs(deg - 320)).toBeLessThan(25);
  });
});

// ---------------------------------------------------------------- deterministic spawning (synthetic tile, fake service)
function fakeTile(): VectorTile {
  const roads = lineSet([
    [-800, 0, 800, 0], [0, -800, 0, 800], [-800, 300, 800, 300],
  ], RoadClass.PRIMARY);
  const motorway = lineSet([[-800, -500, 800, -500]], RoadClass.MOTORWAY, LineFlag.ONEWAY);
  const all: LineSet = {
    coords: Float32Array.from([...roads.coords, ...motorway.coords]),
    lineOffsets: Uint32Array.from([0, 2, 4, 6, 8]),
    classes: Uint8Array.from([RoadClass.PRIMARY, RoadClass.PRIMARY, RoadClass.PRIMARY, RoadClass.MOTORWAY]),
    flags: Uint8Array.from([0, 0, 0, LineFlag.ONEWAY]),
  };
  return {
    z: 14, x: 8500, y: 5800, originX: 1000, originZ: 2000, bounds: { minX: 200, minZ: 1200, maxX: 1800, maxZ: 2800 }, corners: new Float64Array(8),
    water: emptyPolygonSet(), waterways: emptyLineSet(), forest: emptyPolygonSet(), landcover: emptyPolygonSet(), landuse: emptyPolygonSet(),
    roads: all, rails: emptyLineSet(), buildings: emptyPolygonSet(),
    aeroways: { runways: emptyPolygonSet(), areas: emptyPolygonSet(), lines: emptyLineSet(), aerodromes: emptyPointSet() },
    places: emptyPointSet(), peaks: emptyPointSet(), trees: emptyPointSet(),
  };
}

function fakeCtx(tile: VectorTile, hour: number): LifeContext {
  const svc = { tilesInArea: () => [tile], getTile: () => tile } as unknown as VectorTileService;
  const meshes = new MeshRenderer(buildLifeMeshes());
  const sr = new SpriteRenderer();
  const h = () => 500;
  return {
    frame: {} as never, cam: new Float64Array([1000, 600, 2000]), clock: 0, dt: 1 / 60, hour, day: 172, sunY: 0.5, lights: 0, camAgl: 100,
    meshes, sprites: sr.dynamic, spriteRenderer: sr, particles: null, vector: svc, zoom: 14, height: h, heightNow: h,
    heightBudget: 1e6, deadline: Infinity, visible: () => true, wind: new Float64Array(3),
  };
}

describe('road traffic spawning', () => {
  it('is deterministic for the same tile data', () => {
    const run = () => {
      const t = new RoadTraffic();
      const ctx = fakeCtx(fakeTile(), 8);
      for (let i = 0; i < 30; i++) t.update(ctx);
      return t.vehicles.map((v) => [v.mesh, v.cur.piece.seed, v.cur.s.toFixed(3), v.cur.dir, v.r.toFixed(4)].join(':')).sort();
    };
    const a = run(), b = run();
    expect(a.length).toBeGreaterThan(10);
    expect(a).toEqual(b);
  });

  it('vehicles stay on the road, on the right lane and at the road height', () => {
    const t = new RoadTraffic();
    const tile = fakeTile();
    const ctx = fakeCtx(tile, 8);
    for (let i = 0; i < 120; i++) t.update(ctx);
    let checked = 0;
    for (const v of t.vehicles) {
      if (!v.ok) continue;
      checked++;
      expect(v.y).toBeCloseTo(500, 3);
      // distance to the nearest road line (world) ≤ lane offset
      const lx = v.x - tile.originX, lz = v.z - tile.originZ;
      const d = Math.min(Math.abs(lz), Math.abs(lx), Math.abs(lz - 300), Math.abs(lz + 500));
      expect(d).toBeLessThan(2.5);
    }
    expect(checked).toBeGreaterThan(5);
    // night: far fewer visible vehicles than at rush hour
    const night = fakeCtx(tile, 3);
    const t2 = new RoadTraffic();
    for (let i = 0; i < 5; i++) t2.update(night);
    const vis = t2.vehicles.filter((v) => v.ok).length;
    const t3 = new RoadTraffic();
    const rush = fakeCtx(tile, 7.5);
    for (let i = 0; i < 5; i++) t3.update(rush);
    expect(vis).toBeLessThan(t3.vehicles.filter((v) => v.ok).length * 0.4);
  });
});
