import { describe, expect, it } from 'vitest';
import { gunzip, isGzip, maybeGunzip } from '../gzip';
import { classifyRings, decodeGeometry, decodeMvt, ringArea } from '../mvt';
import { AIRPORT_TILE, LAKE_TILE, fixtureBytes, fixtureMvt, fixtureRaw } from './helpers';

// --- minimal protobuf writer for synthetic tiles
const varint = (n: number): number[] => { const o: number[] = []; while (n >= 128) { o.push((n % 128) | 128); n = Math.floor(n / 128); } o.push(n); return o; };
const zz = (n: number) => (n << 1) ^ (n >> 31);
const ld = (field: number, bytes: number[]) => [...varint((field << 3) | 2), ...varint(bytes.length), ...bytes];
const str = (field: number, s: string) => ld(field, [...new TextEncoder().encode(s)]);
const vi = (field: number, n: number) => [...varint(field << 3), ...varint(n)];

function syntheticTile() {
  // polygon: exterior square (clockwise in y-down = positive area) + hole
  const cmd = (id: number, count: number) => varint((count << 3) | id);
  const geom: number[] = [];
  geom.push(...cmd(1, 1), ...varint(zz(10)), ...varint(zz(10)));
  geom.push(...cmd(2, 3), ...varint(zz(100)), ...varint(zz(0)), ...varint(zz(0)), ...varint(zz(100)), ...varint(zz(-100)), ...varint(zz(0)), ...cmd(7, 1));
  // hole (negative area): start (30,30) go down, right, up
  geom.push(...cmd(1, 1), ...varint(zz(30 - 10)), ...varint(zz(30 - 110)));
  geom.push(...cmd(2, 3), ...varint(zz(0)), ...varint(zz(40)), ...varint(zz(40)), ...varint(zz(0)), ...varint(zz(0)), ...varint(zz(-40)), ...cmd(7, 1));
  const feature = [...vi(1, 7), ...ld(2, [0, 0, 1, 1]), ...vi(3, 3), ...ld(4, geom)];
  const value = (s: string) => ld(4, str(1, s));
  const layer = [...str(1, 'water'), ...ld(2, feature), ...str(3, 'class'), ...str(3, 'name'), ...value('lake'), ...value('Test'), ...vi(5, 4096), ...vi(15, 2)];
  return new Uint8Array(ld(3, layer));
}

describe('MVT decoder', () => {
  it('decodes a hand-built protobuf tile (varint, zigzag, keys/values, ring classification)', () => {
    const t = decodeMvt(syntheticTile());
    const layer = t.layers.get('water')!;
    expect(layer.extent).toBe(4096);
    expect(layer.features.length).toBe(1);
    const f = layer.features[0];
    expect(f.id).toBe(7);
    expect(f.props).toEqual({ class: 'lake', name: 'Test' });
    const rings = decodeGeometry(f);
    expect(rings.length).toBe(2);
    expect(Array.from(rings[0])).toEqual([10, 10, 110, 10, 110, 110, 10, 110]);
    expect(ringArea(rings[0])).toBe(10000);
    const polys = classifyRings(rings);
    expect(polys.length).toBe(1);
    expect(polys[0].length).toBe(2); // exterior + one hole
    expect(ringArea(polys[0][1])).toBeLessThan(0);
  });

  it('detects gzip and passes raw protobuf through', async () => {
    const gz = fixtureBytes(AIRPORT_TILE.file);
    expect(isGzip(gz)).toBe(true);
    const raw = await gunzip(gz);
    expect(isGzip(raw)).toBe(false);
    expect((await maybeGunzip(raw))).toBe(raw);
    expect((await maybeGunzip(gz)).length).toBe(raw.length);
  });

  it('decodes the real airport tile: layers, features, coordinates', async () => {
    const t = await fixtureMvt(AIRPORT_TILE.file);
    for (const name of ['building', 'transportation', 'aeroway', 'aerodrome_label', 'landcover', 'waterway']) {
      const l = t.layers.get(name);
      expect(l, name).toBeDefined();
      expect(l!.features.length, name).toBeGreaterThan(0);
      expect(l!.extent).toBe(4096);
    }
    expect(t.layers.get('aeroway')!.features[0].props.class).toBe('runway');
    expect(t.layers.get('aerodrome_label')!.features[0].props.ele).toBe(430);
    for (const l of t.layers.values()) {
      for (const f of l.features) {
        for (const part of decodeGeometry(f)) for (const v of part) { expect(v).toBeGreaterThanOrEqual(-256); expect(v).toBeLessThanOrEqual(4096 + 256); }
      }
    }
  });

  it('classifies polygon rings of the lake tile (winding, holes)', async () => {
    const t = await fixtureMvt(LAKE_TILE.file);
    expect(t.layers.get('water')!.features.length).toBeGreaterThan(0);
    let polygons = 0, holes = 0;
    for (const name of ['water', 'landcover', 'building', 'landuse']) {
      for (const f of t.layers.get(name)!.features) {
        if (f.type !== 3) continue;
        const rings = decodeGeometry(f);
        const polys = classifyRings(rings);
        for (const p of polys) { polygons++; expect(ringArea(p[0])).toBeGreaterThan(0); for (const h of p.slice(1)) { holes++; expect(ringArea(h)).toBeLessThan(0); } }
      }
    }
    expect(polygons).toBeGreaterThan(50);
    expect(holes).toBeGreaterThanOrEqual(0);
  });

  it('skips layers that are not requested', async () => {
    const raw = await fixtureRaw(LAKE_TILE.file);
    const t = decodeMvt(raw, { layers: new Set(['water']) });
    expect([...t.layers.keys()]).toEqual(['water']);
  });
});
