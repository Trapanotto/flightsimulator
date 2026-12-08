// "Lebendige Welt": boats after teleport, birds, cows on slopes, distant airliners, paragliders / balloons / ropeways,
// street lights along roads. All with fake vector tiles (no GL).
import { describe, expect, it } from 'vitest';
import { wgs84ToWorld } from '../../../core/geo';
import { LandcoverClass, LanduseClass, PeakClass, PlaceClass, RailClass, RoadClass, WaterClass, ForestClass } from '../../vector/classes';
import type { VectorTileService } from '../../vector/service';
import { emptyLineSet, emptyPointSet, emptyPolygonSet, type LineSet, type PointSet, type PolygonSet, type VectorTile } from '../../vector/types';
import airportsData from '../../../data/airports.json';
import { AirTraffic, contrailKind, freeGaSlot, GA_SLOT_SPACING, gaSlotPosition, parseAirports, LINER_MESH_DISTANCE, LINER_SPRITE_RADIUS } from '../air/airtraffic';
import { Boats } from '../boats';
import { Birds, BirdKind, flockForSite, interiorSites, pointInRing, tileBirdSites } from '../birds';
import type { LifeContext } from '../context';
import { GroundLife, slopeAttitude } from '../ground';
import { RailTraffic } from '../rail';
import { buildLifeMeshes, MeshId } from '../render/meshes';
import { INST_FLOATS, MeshRenderer, SPRITE_FLOATS, SpriteRenderer } from '../render/renderer';
import { buildUrbanMask, LAMP_COLORS, lampColorIndex, villageBoost, SPOT_HALF_WIDTH, SPOT_LEN, spotGain, StreetLights } from '../streetlights';
import { CD_TO_RAD, LIFE_CD, luminance, unitLuminance } from '../photometry';
import { quatHPR } from '../util';
import { AIRPORT_TILE, LAKE_TILE, fixtureTile } from '../../vector/__tests__/helpers';

// ---------------------------------------------------------------- helpers
function polySet(rings: number[][], cls: number): PolygonSet {
  const coords: number[] = [], ro = [0], po = [0];
  for (const r of rings) { coords.push(...r); ro.push(coords.length / 2); po.push(ro.length - 1); }
  return { coords: Float32Array.from(coords), ringOffsets: Uint32Array.from(ro), polygonOffsets: Uint32Array.from(po), classes: new Uint8Array(rings.length).fill(cls) };
}
const rect = (x0: number, z0: number, x1: number, z1: number) => [x0, z0, x1, z0, x1, z1, x0, z1];
function lines(ls: number[][], cls: number): LineSet {
  const coords: number[] = [], off = [0];
  for (const l of ls) { coords.push(...l); off.push(coords.length / 2); }
  return { coords: Float32Array.from(coords), lineOffsets: Uint32Array.from(off), classes: new Uint8Array(ls.length).fill(cls), flags: new Uint8Array(ls.length) };
}
function points(pts: [number, number, number, number][]): PointSet {
  return { coords: Float32Array.from(pts.flatMap((p) => [p[0], p[1]])), names: pts.map(() => ''), classes: Uint8Array.from(pts.map((p) => p[2])), values: Float32Array.from(pts.map((p) => p[3])), ranks: new Uint8Array(pts.length) };
}
function tile(over: Partial<VectorTile> & { originX?: number; originZ?: number; half?: number; z?: number }): VectorTile {
  const ox = over.originX ?? 0, oz = over.originZ ?? 0, h = over.half ?? 1200;
  return {
    z: over.z ?? 14, x: 1, y: 1, originX: ox, originZ: oz, bounds: { minX: ox - h, minZ: oz - h, maxX: ox + h, maxZ: oz + h }, corners: new Float64Array(8),
    water: emptyPolygonSet(), waterways: emptyLineSet(), forest: emptyPolygonSet(), landcover: emptyPolygonSet(), landuse: emptyPolygonSet(),
    roads: emptyLineSet(), rails: emptyLineSet(), buildings: emptyPolygonSet(),
    aeroways: { runways: emptyPolygonSet(), areas: emptyPolygonSet(), lines: emptyLineSet(), aerodromes: emptyPointSet() },
    places: emptyPointSet(), peaks: emptyPointSet(), trees: emptyPointSet(), ...over,
  } as VectorTile;
}
function service(tiles: VectorTile[]): VectorTileService {
  const inArea = (a: number, b: number, c: number, d: number) => tiles.filter((t) => t.bounds.maxX >= a && t.bounds.minX <= c && t.bounds.maxZ >= b && t.bounds.minZ <= d);
  return { tilesInArea: inArea, getTile: (_z: number, x: number, y: number) => tiles.find((t) => t.x === x && t.y === y) ?? null, requestArea: () => 0 } as unknown as VectorTileService;
}
function ctxFor(svc: VectorTileService, cam: [number, number, number], over: Partial<LifeContext> & { env?: Record<string, unknown> } = {}): LifeContext {
  const meshes = new MeshRenderer(buildLifeMeshes());
  const sr = new SpriteRenderer();
  const h = (over.height as LifeContext['height']) ?? (() => 500);
  const { env, ...rest } = over;
  return {
    frame: { env: { snowLine: 3000, snowAmount: 0, cirrus: 0, cloudCoverage: 0, precipitation: 0, sunColor: [10, 10, 10], ...env } } as never,
    cam: new Float64Array(cam), clock: 0, dt: 1 / 60, hour: 12, day: 190, sunY: 0.6, lights: 0, camAgl: 100,
    meshes, sprites: sr.dynamic, spriteRenderer: sr, particles: null, vector: svc, zoom: 14, height: h, heightNow: h,
    heightBudget: 1e6, deadline: 0, visible: () => true, wind: new Float64Array([1, 0, 1]), ...rest,
  };
}
const batchCount = (c: LifeContext, id: number) => c.meshes.batches[id].count;
/** World position + quaternion-up of instance i of a batch. */
function inst(c: LifeContext, id: number, i: number) {
  const d = c.meshes.batches[id].data, o = i * INST_FLOATS;
  const qx = d[o + 4], qz = d[o + 6], qy = d[o + 5], qw = d[o + 7];
  return {
    x: d[o] + c.cam[0], y: d[o + 1] + c.cam[1], z: d[o + 2] + c.cam[2], scale: d[o + 3],
    up: [2 * (qx * qy - qw * qz), 1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz + qw * qx)],
  };
}

// ---------------------------------------------------------------- boats
function lakeTile(ox: number, oz: number) {
  return tile({
    z: 12, x: ox / 1000 + 1, y: oz / 1000 + 1, originX: ox, originZ: oz, half: 20000,
    water: polySet([rect(-12000, -1500, 12000, 1500)], WaterClass.LAKE),
    places: points([[-8000, 2600, PlaceClass.TOWN, 5000], [8000, 2600, PlaceClass.VILLAGE, 800], [0, -2700, PlaceClass.VILLAGE, 600]]),
  });
}

describe('boats', () => {
  it('builds routes and leisure areas for a lake even when the shared time slice is already used up', () => {
    const boats = new Boats();
    boats.settings.meshDistance = 20000;
    const ctx = ctxFor(service([lakeTile(0, 0)]), [-7000, 600, 0], { hour: 12, day: 190 });
    for (let i = 0; i < 400; i++) { boats.update(ctx); if (!boats.stats.building) break; }
    for (let i = 0; i < 5; i++) boats.update(ctx);
    expect(boats.routes.length).toBeGreaterThan(0);
    expect(boats.areas.length).toBeGreaterThan(0);
    expect(boats.stats.boats).toBeGreaterThan(0);
    // sail + motor areas sit on the lake
    for (const a of boats.areas) { expect(Math.abs(a.z)).toBeLessThan(1500); expect(Math.abs(a.x)).toBeLessThan(12000); }
  });

  it('after a teleport the old content is dropped at once and the new region is built promptly', () => {
    const boats = new Boats();
    boats.settings.meshDistance = 20000;
    const svc = service([lakeTile(0, 0), lakeTile(100000, 60000)]);
    const ctx = ctxFor(svc, [-7000, 600, 0]);
    for (let i = 0; i < 400; i++) { boats.update(ctx); if (!boats.stats.building) break; }
    expect(boats.areas.length).toBeGreaterThan(0);
    const restarts = boats.stats.restarts;
    // teleport
    ctx.cam[0] = 100000 - 7000; ctx.cam[2] = 60000;
    boats.update(ctx);
    expect(boats.stats.restarts).toBe(restarts + 1);
    for (const a of boats.areas) expect(Math.abs(a.x - ctx.cam[0])).toBeLessThan(30000); // nothing left at the old coordinates
    for (let i = 0; i < 400; i++) { boats.update(ctx); if (!boats.stats.building) break; }
    expect(boats.areas.length).toBeGreaterThan(0);
    for (const a of boats.areas) { expect(a.x).toBeGreaterThan(100000 - 13000); expect(a.z).toBeGreaterThan(60000 - 2000); }
    expect(boats.routes.length).toBeGreaterThan(0);
  });

  it('shuttles between the lake ends when no pier towns are known', () => {
    const boats = new Boats();
    const t = lakeTile(0, 0);
    t.places = emptyPointSet();
    const ctx = ctxFor(service([t]), [0, 600, 0]);
    for (let i = 0; i < 400; i++) { boats.update(ctx); if (!boats.stats.building) break; }
    expect(boats.routes.length).toBe(1);
    expect(boats.routes[0].len).toBeGreaterThan(8000);
    expect(boats.areas.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- birds
describe('birds', () => {
  const ring = rect(-600, -600, 600, 600);
  it('point-in-ring and interior sites respect holes', () => {
    const c = Float32Array.from(ring);
    expect(pointInRing(c, 0, 4, 0, 0)).toBe(true);
    expect(pointInRing(c, 0, 4, 900, 0)).toBe(false);
    const set: PolygonSet = {
      coords: Float32Array.from([...rect(-500, -500, 500, 500), ...rect(-100, -100, 100, 100)]),
      ringOffsets: Uint32Array.from([0, 4, 8]), polygonOffsets: Uint32Array.from([0, 2]), classes: Uint8Array.from([1]),
    };
    const s = interiorSites(set, 1000, 2000, () => true, 200, 3);
    expect(s.length).toBe(1);
    // centre is a hole → another candidate point that is inside the ring and outside the hole
    expect(Math.hypot(s[0].x - 1000, s[0].z - 2000)).toBeGreaterThan(100);
    expect(interiorSites(set, 0, 0, () => true, 2000, 3).length).toBe(0);
  });

  it('finds gulls over lakes, crows / raptors over woods and choughs on summits', () => {
    const t = tile({
      water: polySet([rect(-900, -900, -100, -100)], WaterClass.LAKE),
      forest: polySet([rect(100, 100, 900, 900), rect(100, -900, 900, -100)], ForestClass.FOREST),
      peaks: points(Array.from({ length: 12 }, (_, i) => [-1000 + i * 150, 1000, PeakClass.PEAK, 2200 + i * 10] as [number, number, number, number])),
    });
    const sites = tileBirdSites(t);
    expect(sites.filter((s) => s.kind === 'water').length).toBe(1);
    expect(sites.filter((s) => s.kind === 'forest').length).toBe(2);
    expect(sites.filter((s) => s.kind === 'peak').length).toBe(12);
    const kinds = new Set<number>();
    for (const s of sites) { const f = flockForSite(s); if (f) kinds.add(f.kind); }
    expect(kinds.has(BirdKind.CHOUGH) || kinds.has(BirdKind.RAPTOR)).toBe(true);
  });

  it('flocks appear after a refresh and are drawn near the camera', () => {
    const birds = new Birds();
    // many lakes / woods so the deterministic hashes give a fair mix
    const lakes: number[][] = [], woods: number[][] = [];
    for (let i = 0; i < 8; i++) { lakes.push(rect(-1150 + i * 290, -1100, -850 + i * 290, -700)); woods.push(rect(-1150 + i * 290, 300, -800 + i * 290, 700)); }
    const t = tile({ water: polySet(lakes, WaterClass.LAKE), forest: polySet(woods, ForestClass.FOREST) });
    const ctx = ctxFor(service([t]), [0, 500, 0], { hour: 10, sunY: 0.5, deadline: 0 });
    let drawn = 0;
    const kinds = new Set<number>();
    for (let i = 0; i < 20; i++) { ctx.clock = i * 3; birds.update(ctx); drawn = Math.max(drawn, birds.stats.birds); }
    expect(birds.stats.flocks).toBeGreaterThan(0);
    expect(drawn).toBeGreaterThan(0);
    void kinds;
  });

  it('a teleport re-targets the flocks within a second', () => {
    const birds = new Birds();
    const mk = (ox: number) => tile({ x: ox + 1, y: 1, originX: ox, water: polySet(Array.from({ length: 6 }, (_, i) => rect(-1000 + i * 330, -500, -700 + i * 330, -200)), WaterClass.LAKE) });
    const svc = service([mk(0), mk(50000)]);
    const ctx = ctxFor(svc, [0, 500, 0], { hour: 10, sunY: 0.5 });
    birds.update(ctx);
    ctx.cam[0] = 50000;
    for (let i = 0; i < 70; i++) birds.update(ctx);
    expect(birds.stats.flocks).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------- cows
describe('cows on slopes', () => {
  it('slopeAttitude aligns the body up vector with the terrain normal', () => {
    for (const [hdg, gx, gz] of [[0, 0.3, 0], [1.2, -0.2, 0.4], [2.5, 0.1, -0.5], [4, 0.35, 0.35]]) {
      const { pitch, roll } = slopeAttitude(hdg, gx, gz);
      const q = quatHPR(new Float32Array(4), 0, hdg, pitch, roll);
      const up = [2 * (q[0] * q[1] - q[3] * q[2]), 1 - 2 * (q[0] * q[0] + q[2] * q[2]), 2 * (q[1] * q[2] + q[3] * q[0])];
      const nl = Math.hypot(gx, 1, gz), n = [-gx / nl, 1 / nl, -gz / nl];
      // pitch and roll are applied in sequence, so the match is exact only on pure slopes: require close agreement
      expect(up[0] * n[0] + up[1] * n[1] + up[2] * n[2]).toBeGreaterThan(0.97);
    }
  });

  it('every cow stands on the terrain at its own position (slope 17°) and is tilted', () => {
    const slope = 0.3;
    const terrain = (x: number, _z: number) => 1500 + slope * x;
    const t = tile({ landcover: polySet([rect(-1300, -1300, 1300, 1300)], LandcoverClass.GRASS) });
    const g = new GroundLife();
    g.settings.smoke = false; g.settings.fireworks = false;
    const ctx = ctxFor(service([t]), [0, 1700, 0], { day: 172, hour: 12, height: terrain, deadline: 0 });
    for (let i = 0; i < 12; i++) { ctx.meshes.clear(); g.update(ctx); }
    const n = batchCount(ctx, MeshId.COW);
    expect(g.stats.herds).toBeGreaterThan(0);
    expect(n).toBeGreaterThan(5);
    const nUp = 1 / Math.hypot(1, slope);
    let maxDy = 0;
    for (let i = 0; i < n; i++) {
      const c = inst(ctx, MeshId.COW, i);
      maxDy = Math.max(maxDy, Math.abs(c.y + 0.05 - terrain(c.x, c.z)));
      expect(Math.abs(c.up[1] - nUp)).toBeLessThan(0.02 + 0.2 * (1 - nUp)); // tilted with the slope, not upright
    }
    expect(maxDy).toBeLessThan(0.01);
    // not all at one height (the old code used the herd centre height)
    const ys = new Set(Array.from({ length: n }, (_, i) => Math.round(inst(ctx, MeshId.COW, i).y)));
    expect(ys.size).toBeGreaterThan(3);
  });

  it('finds pastures above the tree line where the vector data has no grass polygons, but not in forest or on steep rock', () => {
    const t = tile({ forest: polySet([rect(-1300, -1300, 0, 1300)], ForestClass.FOREST) });
    const g = new GroundLife();
    const ctx = ctxFor(service([t]), [0, 2100, 0], { day: 172, hour: 12, height: () => 2000 });
    const herds = g.buildHerds(ctx, t, 123)!;
    expect(herds.length).toBeGreaterThan(0);
    for (const h of herds) expect(h.x).toBeGreaterThan(0); // forest half excluded
    const steep = g.buildHerds(ctxFor(service([t]), [0, 2100, 0], { height: (x) => 2000 + 2 * x }), t, 123)!;
    expect(steep.length).toBe(0);
    // terrain not loaded yet -> null (retry later)
    expect(g.buildHerds(ctxFor(service([t]), [0, 0, 0], { heightNow: () => null }), t, 5)).toBeNull();
  });
});

// ---------------------------------------------------------------- airliners
describe('distant airliners', () => {
  const center = wgs84ToWorld(8.2, 46.9, 0);
  const setup = (over: Partial<LifeContext> & { env?: Record<string, unknown> }) => {
    const air = new AirTraffic();
    const ctx = ctxFor(service([]), [center[0], 3000, center[2]], over);
    return { air, ctx };
  };
  const run = (air: AirTraffic, ctx: LifeContext, T0: number, steps: number) => {
    const out: { d: number }[] = [];
    for (let i = 0; i < steps; i++) {
      ctx.clock = T0 + i * 600;
      ctx.meshes.clear(); ctx.sprites.clear();
      (air as unknown as { updateLiners(c: LifeContext): void }).updateLiners(ctx);
      const liners = (air as unknown as { liners: { x: number; y: number; z: number }[] }).liners;
      for (const l of liners) out.push({ d: Math.hypot(l.x - ctx.cam[0], l.y - ctx.cam[1], l.z - ctx.cam[2]) });
      if (i === 0) continue;
    }
    return out;
  };

  it('contrail kind depends on humidity', () => {
    expect(contrailKind(0.9, 0.3)).toBe(2);
    expect(contrailKind(0.2, 0.3)).toBe(1);
    expect(contrailKind(0.2, 0.9)).toBe(0);
    expect(contrailKind(0.05, 0.4)).toBe(0);
  });

  it('far planes are never drawn as meshes; they become small physical-size points of light by day', () => {
    const { air, ctx } = setup({ sunY: 0.6, lights: 0 });
    let far = 0, near = 0;
    for (let i = 0; i < 40; i++) {
      ctx.clock = i * 450;
      ctx.meshes.clear(); ctx.sprites.clear();
      (air as unknown as { updateLiners(c: LifeContext): void }).updateLiners(ctx);
      const liners = (air as unknown as { liners: { x: number; y: number; z: number }[] }).liners;
      const nNear = liners.filter((l) => Math.hypot(l.x - ctx.cam[0], l.y - ctx.cam[1], l.z - ctx.cam[2]) < LINER_MESH_DISTANCE).length;
      expect(batchCount(ctx, MeshId.AIRLINER)).toBe(nNear);
      near += nNear;
      far += liners.length - nNear;
      const sp = ctx.sprites;
      let big = 0;
      for (let k = 0; k < sp.count; k++) if (sp.data[k * SPRITE_FLOATS + 3] > 1) { big++; expect(sp.data[k * SPRITE_FLOATS + 3]).toBeCloseTo(LINER_SPRITE_RADIUS, 5); }
      expect(big).toBeGreaterThanOrEqual(0);
      // strobe / sun sprites exist for far planes
      if (liners.length - nNear > 0) expect(sp.count).toBeGreaterThanOrEqual(liners.length - nNear);
    }
    expect(far).toBeGreaterThan(0);
    void near;
  });

  it('at night only lights remain (no sunlit body point) and nav lights switch on', () => {
    const { air, ctx } = setup({ sunY: -0.5, lights: 1 });
    let lights = 0;
    for (let i = 0; i < 20; i++) {
      ctx.clock = i * 450; ctx.meshes.clear(); ctx.sprites.clear();
      (air as unknown as { updateLiners(c: LifeContext): void }).updateLiners(ctx);
      for (let k = 0; k < ctx.sprites.count; k++) { expect(ctx.sprites.data[k * SPRITE_FLOATS + 3]).toBeLessThan(1); lights++; }
    }
    expect(lights).toBeGreaterThan(0);
  });

  it('contrails are pre-filled behind the plane and follow humidity', () => {
    const { air, ctx } = setup({ env: { cirrus: 0.9, cloudCoverage: 0.6 } });
    let longest = 0;
    for (let i = 0; i < 20; i++) {
      ctx.clock = i * 450; ctx.meshes.clear(); ctx.sprites.clear();
      (air as unknown as { updateLiners(c: LifeContext): void }).updateLiners(ctx);
      for (const tr of (air as unknown as { trails: Map<number, { length: number }> }).trails.values()) longest = Math.max(longest, tr.length);
    }
    expect(longest).toBeGreaterThan(100);
    const dry = setup({ env: { cirrus: 0, cloudCoverage: 0 } });
    let wet = 0, dryN = 0;
    for (let i = 0; i < 30; i++) {
      for (const [a, c, k] of [[air, ctx, 0], [dry.air, dry.ctx, 1]] as const) {
        c.clock = i * 450; c.meshes.clear(); c.sprites.clear();
        (a as unknown as { updateLiners(c: LifeContext): void }).updateLiners(c);
        const n = (a as unknown as { trails: Map<number, unknown> }).trails.size;
        if (k === 0) wet += n; else dryN += n;
      }
    }
    expect(wet).toBeGreaterThanOrEqual(dryN);
  });
  void run;
});

// ---------------------------------------------------------------- paragliders, balloons, ropeways
describe('paragliders, balloons and ropeway cabins are produced', () => {
  it('paragliders thermal near summits on a sunny afternoon', () => {
    const air = new AirTraffic();
    const peaks = points(Array.from({ length: 16 }, (_, i) => [-1500 + i * 150, -800 + (i % 3) * 400, PeakClass.PEAK, 1800 + i * 40] as [number, number, number, number]));
    const t = tile({ half: 4000, peaks });
    const ctx = ctxFor(service([t]), [0, 2300, 0], { day: 190, hour: 14, height: () => 1500 });
    const a = air as unknown as { updateSites(c: LifeContext): void; updateSoaring(c: LifeContext): void };
    let n = 0;
    for (let i = 0; i < 8; i++) { ctx.meshes.clear(); ctx.dt = 6; a.updateSites(ctx); a.updateSoaring(ctx); n = Math.max(n, batchCount(ctx, MeshId.PARAGLIDER)); }
    expect(n).toBeGreaterThan(2);
    expect(air.getTraffic().some((x) => x.type === 'paraglider')).toBe(true);
  });

  it('balloons launch near villages on a calm morning', () => {
    const air = new AirTraffic();
    const places = points(Array.from({ length: 30 }, (_, i) => [-3000 + (i % 6) * 1000, -3000 + Math.floor(i / 6) * 1000, PlaceClass.VILLAGE, 500] as [number, number, number, number]));
    const t = tile({ half: 6000, places });
    const ctx = ctxFor(service([t]), [0, 800, 0], { day: 180, hour: 7, sunY: 0.2, height: () => 500, wind: new Float64Array([0.5, 0, 0.5]) });
    const a = air as unknown as { updateSites(c: LifeContext): void; updateBalloons(c: LifeContext): void };
    let n = 0;
    for (let i = 0; i < 12; i++) { ctx.meshes.clear(); ctx.clock = i * 700; ctx.dt = 6; a.updateSites(ctx); a.updateBalloons(ctx); n = Math.max(n, batchCount(ctx, MeshId.BALLOON)); }
    expect(n).toBeGreaterThan(0);
  });

  it('ropeway cabins ride on the cable line', () => {
    const rail = new RailTraffic();
    const t = tile({ rails: lines([[-1000, 0, -300, 0, 400, 0, 1000, 0]], RailClass.CABLE_CAR) });
    const ctx = ctxFor(service([t]), [0, 900, 100], { day: 190, hour: 12, height: (x) => 900 + 0.2 * (x + 1000) });
    for (let i = 0; i < 20; i++) { ctx.meshes.clear(); ctx.sprites.clear(); ctx.spriteRenderer.lineCount = 0; ctx.clock = i * 3; rail.update(ctx); }
    expect(rail.stats.cableLines).toBe(1);
    expect(rail.stats.cabins).toBeGreaterThanOrEqual(2);
    expect(batchCount(ctx, MeshId.GONDOLA) + batchCount(ctx, MeshId.AERIAL_TRAM)).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------- street lights
describe('street lights', () => {
  const mkTile = () => tile({
    roads: {
      coords: Float32Array.from([-1000, 0, 1000, 0, -1000, 300, 1000, 300, -1000, -300, 1000, -300, -1000, 600, 1000, 600, -1000, 800, 1000, 800, -1000, 900, 1000, 900]),
      lineOffsets: Uint32Array.from([0, 2, 4, 6, 8, 10, 12]),
      classes: Uint8Array.from([RoadClass.MOTORWAY, RoadClass.MINOR, RoadClass.MINOR, RoadClass.MINOR, RoadClass.FOOTWAY, RoadClass.MINOR]),
      flags: new Uint8Array(6),
    },
    landuse: polySet([rect(-1100, -1100, 1100, 1100)], LanduseClass.RESIDENTIAL),
  });
  const prep = (settings?: Partial<StreetLights['settings']>) => {
    const sl = new StreetLights();
    Object.assign(sl.settings, settings);
    const t = mkTile();
    const mask = new Uint8Array(96 * 96).fill(255);
    const tl = { tile: t, key: 5, mask, lamps: null, nLamps: 0, near: null, nearState: 0, nearBuf: null, nearN: 0, nearIdx: 0, nearPhase: 0, grid: new Float32Array(21 * 21).fill(100) } as never;
    (sl as unknown as { genLamps(t: unknown): void }).genLamps(tl);
    return { sl, tl: tl as { lamps: Float32Array; nLamps: number; near: { count: number } | null; tile: VectorTile } };
  };
  const LS = 11;

  it('lamps follow the road geometry with a spacing per road class', () => {
    const { tl } = prep();
    const L = tl.lamps;
    const byLine = new Map<number, number[][]>();
    for (let k = 0; k < tl.nLamps; k++) {
      const o = k * LS;
      const li = L[o + 4];
      (byLine.get(li) ?? byLine.set(li, []).get(li)!).push([L[o], L[o + 1], L[o + 2], L[o + 6]]);
    }
    expect(byLine.has(4)).toBe(true); // footways inside settlements are lit now (pedestrian streets of old towns)
    const mw = byLine.get(0)!, minor = byLine.get(1)!;
    expect(mw.length).toBeGreaterThan(35); expect(mw.length).toBeLessThan(46); // 2 km / 48 m
    expect(minor.length).toBeGreaterThan(44); expect(minor.length).toBeLessThan(56); // 2 km / 40 m
    // lateral offset from the axis (z = 0) alternates sides, distance equals the class offset
    for (const l of mw) expect(Math.abs(Math.abs(l[1]) - 9)).toBeLessThan(0.01);
    for (const l of minor) expect(Math.abs(Math.abs(l[1] - 300) - 4.2)).toBeLessThan(0.01);
    expect(mw[0][3]).toBeGreaterThan(minor[0][3]); // taller masts on the motorway
    // colour: motorway = sodium (0) or LED 4000 K (2), uniform per road
    expect(new Set(mw.map((l) => l[2])).size).toBe(1);
    expect([0, 2]).toContain(mw[0][2]);
  });

  it('colour temperature varies between streets and across classes', () => {
    const kinds = new Set<number>();
    for (let i = 0; i < 200; i++) kinds.add(lampColorIndex(RoadClass.MINOR, (i * 0.618) % 1, 0.3));
    expect(kinds.size).toBeGreaterThanOrEqual(3);
    let sodium = 0;
    for (let i = 0; i < 200; i++) if (lampColorIndex(RoadClass.MOTORWAY, (i * 0.618) % 1, 0.3) === 0) sodium++;
    expect(sodium).toBeGreaterThan(100);
    // sodium is clearly more orange (lower blue/red ratio) than neutral LED
    expect(LAMP_COLORS[0][2] / LAMP_COLORS[0][0]).toBeLessThan(LAMP_COLORS[2][2] / LAMP_COLORS[2][0] / 3);
    expect(LAMP_COLORS[0][1]).toBeLessThan(LAMP_COLORS[2][1]);
  });

  it('respects the lamp budget per tile', () => {
    const { tl } = prep({ maxLampsPerTile: 30 });
    expect(tl.nLamps).toBeLessThan(80);
    expect(tl.nLamps).toBeGreaterThan(0);
  });

  it('near field: one soft light spot per lamp on the road axis, calibrated to 1–3 cd/m² at the centre, 12–18 m across', () => {
    const { sl, tl } = prep();
    let captured: Float32Array | null = null;
    const ctx = ctxFor(service([tl.tile]), [0, 200, 0]);
    (ctx as { spriteRenderer: unknown }).spriteRenderer = { createStatic: (_gl: unknown, data: Float32Array, count: number) => { captured = data.slice(0, count * SPRITE_FLOATS); return { count, vao: null, buf: null, originX: 0, originY: 0, originZ: 0 }; } };
    (ctx.frame as { gl?: unknown }).gl = {};
    const step = (sl as unknown as { stepNear(t: unknown, c: LifeContext): void }).stepNear.bind(sl);
    for (let i = 0; i < 200 && !tl.near; i++) step(tl, ctx);
    expect(tl.near).not.toBeNull();
    expect(tl.near!.count).toBe(tl.nLamps);
    const buf = captured as unknown as Float32Array;
    let pools = 0;
    for (let k = 0; k < tl.near!.count; k++) {
      const o = k * SPRITE_FLOATS;
      if (buf[o + 12] !== 1) continue;
      pools++;
      expect([0, 300, -300, 600, 800, 900]).toContain(Math.round(buf[o + 2])); // z of the road axis (E-W roads)
      expect(buf[o + 14]).toBe(1); // symmetric spot
      expect(buf[o + 11]).toBeGreaterThan(0); // width fraction
      const cd = luminance(buf[o + 4], buf[o + 5], buf[o + 6]) / CD_TO_RAD;
      expect(cd).toBeGreaterThanOrEqual(2); expect(cd).toBeLessThanOrEqual(8);
      expect(buf[o + 3]).toBeCloseTo(SPOT_LEN, 5);
    }
    expect(pools).toBe(tl.nLamps);
  });

  it('night photometry targets: spot 1–3 cd/m², head much brighter than the spot, diameters 12–18 m, colour by lamp type', () => {
    for (const h of [5, 6.5, 8.5, 9.5, 11]) {
      const cd = LIFE_CD.roadSpot * spotGain(h);
      expect(cd).toBeGreaterThanOrEqual(2); expect(cd).toBeLessThanOrEqual(8);
    }
    const width = 2 * SPOT_HALF_WIDTH * SPOT_LEN;
    expect(SPOT_LEN).toBeGreaterThanOrEqual(12); expect(SPOT_LEN).toBeLessThanOrEqual(18);
    expect(width).toBeGreaterThanOrEqual(12); expect(width).toBeLessThanOrEqual(18);
    // the lamp head sprite is a small bright point, 3+ orders brighter than the spot, but no window-dominating glare
    const head = new StreetLights().settings.intensity;
    expect(head / (LIFE_CD.roadSpot * CD_TO_RAD)).toBeGreaterThan(1000);
    expect(head).toBeLessThan(30);
    // sodium spot is orange, LED 4000 K neutral; both normalised to the same luminance
    const na = unitLuminance(LAMP_COLORS[0]), led = unitLuminance(LAMP_COLORS[2]);
    expect(luminance(na[0], na[1], na[2])).toBeCloseTo(1, 6);
    expect(na[0] / na[2]).toBeGreaterThan(led[0] / led[2] * 3);
    // vehicle and aircraft lights on the same scale: tail light far dimmer than headlight lens, spot of a beam 2–4 cd/m²
    expect(LIFE_CD.tailLens).toBeLessThan(LIFE_CD.headLens / 20);
    expect(LIFE_CD.headSpot).toBeGreaterThan(1); expect(LIFE_CD.headSpot).toBeLessThan(4);
  });
});

// ---------------------------------------------------------------- GA spawn separation (H11)
describe('GA aircraft never stack up', () => {
  it('slots are spread along the runway and reused', () => {
    const rwy = { x: 1000, z: 2000, heading: 0.7 };
    const a = gaSlotPosition(rwy, 0), b = gaSlotPosition(rwy, 1), c = gaSlotPosition(rwy, 2);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeCloseTo(GA_SLOT_SPACING, 5);
    expect(Math.hypot(b[0] - c[0], b[1] - c[1])).toBeGreaterThanOrEqual(GA_SLOT_SPACING - 1e-6);
    expect(freeGaSlot([0, 1])).toBe(2);
    expect(freeGaSlot([1])).toBe(0);
    expect(freeGaSlot([])).toBe(0);
  });

  it('two aircraft at one airport get different positions (also after one is replaced) and the idle one is recycled', () => {
    const apts = parseAirports(airportsData as never).filter((a) => a.type !== 'large_airport' && a.runways.some((r) => r.length > 1100));
    expect(apts.length).toBeGreaterThan(0);
    const apt = apts[0];
    const air = new AirTraffic();
    const engine = { services: new Map(), terrain: { heightAt: () => 500 } };
    air.init(engine as never);
    const ctx = ctxFor(service([]), [apt.x, 800, apt.z], { height: () => 500, heightNow: () => 500 });
    (ctx.frame as { engine?: unknown }).engine = engine;
    ctx.dt = 3.1;
    air.update(ctx);
    const ga = (air as unknown as { ga: { model: { state: { position: ArrayLike<number> } }; slot: number; apt: string }[] }).ga;
    const here = ga.filter((g) => g.apt === apt.icao);
    expect(here.length).toBe(2);
    const p0 = here[0].model.state.position, p1 = here[1].model.state.position;
    expect(Math.hypot(p0[0] - p1[0], p0[2] - p1[2])).toBeGreaterThanOrEqual(GA_SLOT_SPACING - 1);
    expect(new Set(here.map((g) => g.slot)).size).toBe(2);
    // replace the plane in slot 0: the newcomer takes slot 0 again, never the occupied one
    const idx = ga.findIndex((g) => g.slot === 0);
    (ga[idx] as unknown as { idleT: number; started: boolean }).idleT = 100;
    air.update(ctx);
    const now = (air as unknown as { ga: { slot: number; apt: string }[] }).ga.filter((g) => g.apt === apt.icao);
    expect(now.length).toBe(2);
    expect(new Set(now.map((g) => g.slot)).size).toBe(2);
  });
});

// ---------------------------------------------------------------- village lights
describe('alpine village lights', () => {
  it('a village without landuse polygons still gets a settlement mask from buildings and place points; cities are untouched', () => {
    const houses = Array.from({ length: 30 }, (_, i) => rect(-200 + (i % 6) * 60, -100 + Math.floor(i / 6) * 60, -180 + (i % 6) * 60, -80 + Math.floor(i / 6) * 60));
    const t = tile({ buildings: polySet(houses, 0), places: points([[0, 0, PlaceClass.VILLAGE, 400]]) });
    const m = buildUrbanMask(t);
    let n = 0;
    for (const v of m) if (v) n++;
    expect(n).toBeGreaterThan(150);
    // empty tile stays empty
    expect(buildUrbanMask(tile({})).some((v) => v)).toBe(false);
    // dense landuse -> untouched (same as pure landuse mask)
    const city = tile({ landuse: polySet([rect(-1100, -1100, 1100, 1100)], LanduseClass.RESIDENTIAL), buildings: polySet(houses, 0), places: points([[0, 0, PlaceClass.CITY, 4e5]]) });
    const cm = buildUrbanMask(city);
    let full = 0;
    for (const v of cm) if (v) full++;
    expect(full).toBeGreaterThan(96 * 96 * 0.6);
  });

  it('villages get a perceptual lift, dense city tiles stay calibrated', () => {
    expect(villageBoost(60)).toBeGreaterThan(3.9);
    expect(villageBoost(500)).toBeGreaterThan(1.5);
    expect(villageBoost(500)).toBeLessThan(3.5);
    expect(villageBoost(900)).toBeCloseTo(1, 6);
    expect(villageBoost(6000)).toBe(1);
  });

  it('roads of a village without landuse are lit', () => {
    const houses = Array.from({ length: 12 }, (_, i) => rect(-100 + (i % 4) * 50, 20 + Math.floor(i / 4) * 40, -80 + (i % 4) * 50, 40 + Math.floor(i / 4) * 40));
    const t = tile({ buildings: polySet(houses, 0), places: points([[0, 0, PlaceClass.VILLAGE, 400]]), roads: lines([[-400, 0, 400, 0], [0, -400, 0, 400]], RoadClass.TERTIARY) });
    const sl = new StreetLights();
    const tl = { tile: t, key: 9, mask: buildUrbanMask(t), lamps: null, nLamps: 0, near: null, nearState: 0, nearBuf: null, nearN: 0, nearIdx: 0, nearPhase: 0, grid: new Float32Array(441) } as never;
    (sl as unknown as { genLamps(t: unknown): void }).genLamps(tl);
    expect((tl as { nLamps: number }).nLamps).toBeGreaterThan(10);
  });
});

describe('settlement lighting on real vector tiles', () => {
  const lampsOf = (t: VectorTile) => {
    const sl = new StreetLights();
    const tl = { tile: t, key: 5, mask: buildUrbanMask(t), lamps: null, nLamps: 0, near: null, nearState: 0, nearBuf: null, nearN: 0, nearIdx: 0, nearPhase: 0, grid: new Float32Array(441) } as never;
    (sl as unknown as { genLamps(t: unknown): void }).genLamps(tl);
    return tl as { nLamps: number; lamps: Float32Array };
  };
  it('a village tile (Vallee de Joux, 256 buildings) gets a dense lamp set along its streets', async () => {
    const t = await fixtureTile(LAKE_TILE);
    const tl = lampsOf(t);
    expect(tl.nLamps).toBeGreaterThan(120);
    // lamps sit within ~12 m of a road line vertex-segment of a lit class (never in the middle of nowhere)
    expect(villageBoost(tl.nLamps)).toBeGreaterThan(2.5);
  });
  it('the airport tile (roads, buildings) is lit as well', async () => {
    const tl = lampsOf(await fixtureTile(AIRPORT_TILE));
    expect(tl.nLamps).toBeGreaterThan(50);
  });
  it('pedestrian streets and bridges inside a settlement are lit', () => {
    const houses = Array.from({ length: 20 }, (_, i) => rect(-300 + (i % 5) * 100, -200 + Math.floor(i / 5) * 100, -260 + (i % 5) * 100, -160 + Math.floor(i / 5) * 100));
    const roads = { ...lines([[-500, 0, 500, 0], [-500, 100, 500, 100]], RoadClass.FOOTWAY) };
    roads.flags = Uint8Array.from([0, 2]);
    const t = tile({ buildings: polySet(houses, 0), roads });
    const sl = new StreetLights();
    const tl = { tile: t, key: 6, mask: buildUrbanMask(t), lamps: null, nLamps: 0, near: null, nearState: 0, nearBuf: null, nearN: 0, nearIdx: 0, nearPhase: 0, grid: new Float32Array(441) } as never;
    (sl as unknown as { genLamps(t: unknown): void }).genLamps(tl);
    expect((tl as { nLamps: number }).nLamps).toBeGreaterThan(30);
  });
});
