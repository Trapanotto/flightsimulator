import { describe, expect, it } from 'vitest';
import { wgs84ToWorld, worldToWgs84 } from '../../../core/geo';
import { WaterClass } from '../classes';
import { pointInPolygonSet } from '../geom';
import type { VectorTileService } from '../service';
import { emptyLineSet, emptyPointSet, emptyPolygonSet, type PolygonSet, type VectorTile } from '../types';
import { GeoTileMapper, SHORE_DIST_MAX, VectorWaterMaskProvider, buildWaterMask, chamferDistance, decodeShoreDistance, type GeoBounds } from '../waterMask';
import { LAKE_TILE, fixtureTile, makeSet } from './helpers';

/** Geographic (TMS, 2x1 root) terrain tile bounds containing lon/lat at level z. */
function geoTile(lon: number, lat: number, z: number): GeoBounds {
  const span = 180 / 2 ** z;
  const x = Math.floor((lon + 180) / span), y = Math.floor((lat + 90) / span);
  return { west: x * span - 180, east: (x + 1) * span - 180, south: y * span - 90, north: (y + 1) * span - 90 };
}

function fakeTile(z: number, corners: number[], water: PolygonSet, originX: number, originZ: number): VectorTile {
  const xs = [corners[0], corners[2], corners[4], corners[6]], zs = [corners[1], corners[3], corners[5], corners[7]];
  return {
    z, x: 0, y: 0, originX, originZ,
    bounds: { minX: Math.min(...xs), minZ: Math.min(...zs), maxX: Math.max(...xs), maxZ: Math.max(...zs) },
    corners: Float64Array.from(corners),
    water, waterways: emptyLineSet(), forest: emptyPolygonSet(), landcover: emptyPolygonSet(), landuse: emptyPolygonSet(), roads: emptyLineSet(), rails: emptyLineSet(),
    buildings: emptyPolygonSet(), aeroways: { runways: emptyPolygonSet(), areas: emptyPolygonSet(), lines: emptyLineSet(), aerodromes: emptyPointSet() },
    places: emptyPointSet(), peaks: emptyPointSet(), trees: emptyPointSet(),
  };
}

/** A synthetic vector tile whose footprint is the uv rectangle [u0,u1]x[v0,v1] of `map`, with water quads given in uv. */
function uvTile(map: GeoTileMapper, z: number, rect: [number, number, number, number], lakes: Array<[number, number, number, number]>, cls: number = WaterClass.LAKE): VectorTile {
  const w = [0, 0];
  const P = (u: number, v: number) => { map.toWorld(u, v, w); return [w[0], w[1]]; };
  const [u0, v0, u1, v1] = rect;
  const corners = [...P(u0, v1), ...P(u1, v1), ...P(u1, v0), ...P(u0, v0)]; // NW NE SE SW
  const ox = (corners[0] + corners[4]) / 2, oz = (corners[1] + corners[5]) / 2;
  const polys = lakes.map(([a0, b0, a1, b1]) => {
    const r = [...P(a0, b0), ...P(a1, b0), ...P(a1, b1), ...P(a0, b1)];
    for (let i = 0; i < r.length; i += 2) { r[i] -= ox; r[i + 1] -= oz; }
    return [r];
  });
  return fakeTile(z, corners, makeSet(polys, lakes.map(() => cls)), ox, oz);
}

const ZH = { lon: 8.62, lat: 47.27 }; // Lake Zurich

describe('GeoTileMapper', () => {
  for (const z of [8, 10, 12, 15, 17]) {
    it(`inverts the projection to well below a 256-px mask texel at level ${z}`, () => {
      const b = geoTile(ZH.lon, ZH.lat, z);
      const m = new GeoTileMapper(b);
      let worst = 0;
      for (let j = 0; j <= 8; j++) for (let i = 0; i <= 8; i++) {
        const lon = b.west + (i / 8) * (b.east - b.west), lat = b.south + (j / 8) * (b.north - b.south);
        const p = wgs84ToWorld(lon, lat, 0);
        m.toUv(p[0], p[2]);
        const du = (m.u - i / 8) * 256, dv = (m.v - j / 8) * 256;
        worst = Math.max(worst, Math.hypot(du, dv));
      }
      expect(worst).toBeLessThan(0.25);
      // round trip through the patch itself is exact
      const q = [0, 0];
      m.toWorld(0.3, 0.7, q);
      m.toUv(q[0], q[1]);
      expect(m.u).toBeCloseTo(0.3, 9);
      expect(m.v).toBeCloseTo(0.7, 9);
    });
  }

  it('uv axes: u grows east (+x), v grows north (-z)', () => {
    const m = new GeoTileMapper(geoTile(ZH.lon, ZH.lat, 14));
    const a = [0, 0], b = [0, 0], c = [0, 0];
    m.toWorld(0, 0, a); m.toWorld(1, 0, b); m.toWorld(0, 1, c);
    expect(b[0]).toBeGreaterThan(a[0]);
    expect(c[1]).toBeLessThan(a[1]);
  });
});

describe('chamferDistance', () => {
  it('measures texel distance to the nearest outside texel', () => {
    const n = 21, out = new Float32Array(n * n);
    // inside = everything except column 0
    const inside = new Uint8Array(n * n).map((_, i) => (i % n !== 0 ? 1 : 0));
    chamferDistance(inside, n, out);
    expect(out[10 * n + 0]).toBe(0);
    expect(out[10 * n + 5]).toBeCloseTo(5, 5);
    expect(out[3 * n + 20]).toBeCloseTo(20, 5);
  });
});

describe('buildWaterMask', () => {
  const S = 128;
  const b = geoTile(ZH.lon, ZH.lat, 14);
  const map = new GeoTileMapper(b);
  const px = (out: Uint8Array, u: number, v: number, ch: number) => out[(Math.floor(v * S) * S + Math.floor(u * S)) * 4 + ch];

  it('rasterises a lake in tile uv space (row 0 = south), marks known texels, encodes the shore distance', () => {
    const fine = uvTile(map, 14, [-0.5, -0.5, 1.5, 1.5], [[0.2, 0.3, 0.8, 0.9]]);
    const out = new Uint8Array(S * S * 4);
    const info = buildWaterMask([fine], [], b, S, out, map);
    expect(info.known).toBe(1);
    expect(info.fine).toBe(1);
    expect(info.anyWater).toBe(true);
    expect(info.allWater).toBe(false);
    expect(px(out, 0.5, 0.6, 0)).toBe(255);
    expect(px(out, 0.1, 0.6, 0)).toBe(0);
    expect(px(out, 0.5, 0.95, 0)).toBe(0); // north of the lake
    expect(px(out, 0.5, 0.25, 0)).toBe(0); // south of the lake
    expect(px(out, 0.5, 0.35, 0)).toBe(255);
    for (let i = 0; i < S * S; i++) expect(out[i * 4 + 1]).toBe(255);
    // shore distance grows towards the lake centre; centre ~ min distance to the edges
    const dEdge = decodeShoreDistance(px(out, 0.21, 0.6, 2));
    const dMid = decodeShoreDistance(px(out, 0.3, 0.6, 2));
    expect(dEdge).toBeLessThan(dMid);
    const texelM = map.widthM / S;
    const expected = Math.min(SHORE_DIST_MAX, (0.3 - 0.2) * map.widthM);
    expect(Math.abs(dMid - expected)).toBeLessThan(texelM * 1.5 + 0.08 * expected);
    // anti-aliased edge: some partial coverage texels exist along the shoreline
    let partial = 0;
    for (let i = 0; i < S * S; i++) if (out[i * 4] > 0 && out[i * 4] < 255) partial++;
    expect(partial).toBeGreaterThan(0);
  });

  it('sees land just outside the tile for the shore distance (margin)', () => {
    // lake covers the whole tile except a shore strip just WEST of the tile
    const fine = uvTile(map, 14, [-0.5, -0.5, 1.5, 1.5], [[-0.02, -0.5, 1.5, 1.5]]);
    const out = new Uint8Array(S * S * 4);
    buildWaterMask([fine], [], b, S, out, map);
    const d = decodeShoreDistance(px(out, 0.0, 0.5, 2));
    expect(d).toBeLessThan(0.05 * map.widthM + 2 * map.widthM / S);
  });

  it('fine data wins over coarse data; uncovered texels are unknown; swimming pools are ignored', () => {
    const fine = uvTile(map, 14, [-0.5, -0.5, 0.5, 1.5], [], WaterClass.LAKE); // west half known, dry
    const coarse = uvTile(map, 12, [-1, -1, 2, 2], [[0.1, 0.1, 0.9, 0.9]]); // generalised: says lake everywhere
    const pool = uvTile(map, 14, [0.5, 0.5, 1.5, 1.5], [[0.6, 0.6, 0.9, 0.9]], WaterClass.POOL);
    const out = new Uint8Array(S * S * 4);
    let info = buildWaterMask([fine, pool], [coarse], b, S, out, map);
    expect(px(out, 0.3, 0.5, 0)).toBe(0); // fine says dry
    expect(px(out, 0.7, 0.3, 0)).toBe(255); // only coarse known there
    expect(px(out, 0.7, 0.7, 0)).toBe(0); // fine pool tile covers it: pool ignored
    expect(info.known).toBe(1);
    expect(info.fine).toBeCloseTo(0.75, 1);
    info = buildWaterMask([fine], [], b, S, out, map);
    expect(info.known).toBeCloseTo(0.5, 1);
    expect(px(out, 0.75, 0.5, 1)).toBe(0); // unknown
    expect(px(out, 0.25, 0.5, 1)).toBe(255);
  });

  it('reports dry and all-water tiles', () => {
    const out = new Uint8Array(S * S * 4);
    const dry = buildWaterMask([uvTile(map, 14, [-1, -1, 2, 2], [])], [], b, S, out, map);
    expect(dry).toEqual({ known: 1, fine: 1, anyWater: false, allWater: false });
    const wet = buildWaterMask([uvTile(map, 14, [-1, -1, 2, 2], [[-0.5, -0.5, 1.5, 1.5]])], [], b, S, out, map);
    expect(wet.allWater).toBe(true);
    const none = buildWaterMask([], [], b, S, out, map);
    expect(none.known).toBe(0);
    expect(none.anyWater).toBe(false);
  });

  it('agrees with point-in-polygon on a real swisstopo lake tile', async () => {
    const t = await fixtureTile(LAKE_TILE);
    // a level-16 geographic tile at the lake's centre of mass of water polygons inside the vector tile
    let wx = 0, wz = 0, n = 0;
    for (let i = 0; i < t.water.coords.length; i += 2) { wx += t.water.coords[i]; wz += t.water.coords[i + 1]; n++; }
    const [lon, lat] = worldToWgs84(t.originX + wx / n, 0, t.originZ + wz / n);
    const gb = geoTile(lon, lat, 15);
    const gm = new GeoTileMapper(gb);
    const size = 128, out = new Uint8Array(size * size * 4);
    const info = buildWaterMask([t], [], gb, size, out, gm);
    const q = [0, 0];
    let agree = 0, total = 0, water = 0;
    for (let r = 0; r < size; r += 3) for (let c = 0; c < size; c += 3) {
      const o = (r * size + c) * 4;
      if (!out[o + 1]) continue; // outside the vector tile footprint
      gm.toWorld((c + 0.5) / size, (r + 0.5) / size, q);
      const pip = pointInPolygonSet(t.water, t.originX, t.originZ, q[0], q[1], (cl) => cl !== WaterClass.POOL);
      const m = out[o] >= 128;
      total++;
      if (pip) water++;
      if (pip === m) agree++;
    }
    expect(info.known).toBeGreaterThan(0);
    expect(total).toBeGreaterThan(50);
    expect(water).toBeGreaterThan(0);
    expect(agree / total).toBeGreaterThan(0.97);
  });
});

describe('VectorWaterMaskProvider', () => {
  function fakeService() {
    const cbs: Array<(t: VectorTile) => void> = [];
    const tiles: VectorTile[] = [];
    const requests: Array<{ zoom: number; prio: number }> = [];
    const svc = {
      onTileLoaded: (cb: (t: VectorTile) => void) => { cbs.push(cb); return () => cbs.splice(cbs.indexOf(cb), 1); },
      tilesInArea: (_a: number, _b: number, _c: number, _d: number, zoom: number) => tiles.filter((t) => t.z === zoom),
      tileAt: (_x: number, _z: number, zoom: number) => tiles.find((t) => t.z === zoom) ?? null,
      requestArea: (_a: number, _b: number, _c: number, _d: number, zoom: number, prio: number) => { requests.push({ zoom, prio }); return 0; },
    };
    const load = (t: VectorTile) => { tiles.push(t); for (const cb of cbs) cb(t); };
    return { svc: svc as unknown as VectorTileService, load, requests, cbs };
  }
  const b = geoTile(ZH.lon, ZH.lat, 14);
  const map = new GeoTileMapper(b);

  it('versions loads and answers changedSince per area', () => {
    const f = fakeService();
    const p = new VectorWaterMaskProvider(f.svc);
    expect(p.version).toBe(0);
    const t = uvTile(map, 14, [0, 0, 1, 1], [[0.2, 0.2, 0.8, 0.8]]);
    f.load(t);
    expect(p.version).toBe(1);
    expect(p.changedSince(0, map.minX, map.minZ, map.maxX, map.maxZ)).toBe(true);
    expect(p.changedSince(1, map.minX, map.minZ, map.maxX, map.maxZ)).toBe(false);
    expect(p.changedSince(0, map.maxX + 1e5, map.minZ, map.maxX + 2e5, map.maxZ)).toBe(false);
    f.load({ ...t, z: 9 }); // other zooms are ignored
    expect(p.version).toBe(1);
    p.dispose();
    expect(f.cbs.length).toBe(0);
  });

  it('point query uses the same polygons as the mask; null without data', () => {
    const f = fakeService();
    const p = new VectorWaterMaskProvider(f.svc);
    const q = [0, 0];
    map.toWorld(0.5, 0.5, q);
    expect(p.isWater(q[0], q[1])).toBeNull();
    f.load(uvTile(map, 14, [0, 0, 1, 1], [[0.2, 0.2, 0.8, 0.8]]));
    expect(p.isWater(q[0], q[1])).toBe(true);
    map.toWorld(0.1, 0.5, q);
    expect(p.isWater(q[0], q[1])).toBe(false);
    const out = new Uint8Array(64 * 64 * 4);
    const info = p.build(b, 64, out);
    expect(info.fine).toBe(1);
    expect(out[(32 * 64 + 32) * 4]).toBe(255);
    expect(out[(32 * 64 + 6) * 4]).toBe(0);
  });

  it('requests coarse coverage behind the camera tiles, throttled', () => {
    const f = fakeService();
    const p = new VectorWaterMaskProvider(f.svc, { coarsePrioOffset: 12345 });
    p.update(0, 0, 0);
    p.update(10, 0, 500);
    expect(f.requests).toEqual([{ zoom: 12, prio: 12345 }]);
    p.update(10, 0, 2600);
    p.update(5000, 0, 2700);
    expect(f.requests.length).toBe(3);
  });
});
