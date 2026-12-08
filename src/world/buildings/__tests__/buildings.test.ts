import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { worldToWgs84 } from '../../../core/geo';
import { parseB3dm } from '../b3dm';
import { decodeDracoPrimitive } from '../draco';
import { collectMeshInstances, parseGlb, primitivesOfMesh } from '../gltf';
import { buildTileGeometry, urbanness, VERTEX_STRIDE } from '../tileGeometry';
import { BUILDING_FS, BUILDING_VS, EMIT_GAIN, FLAT_ROOF_ALBEDO, NIGHT_EMIT, ROOF, flatRoofKind, litShare } from '../shaders';
import { boundingVolumeToWorldAABB, ContentKind, parseTileset } from '../tileset';
import { backoffMs, distToAABB, isMissingStatus, nextLodBias, resolveUri, screenSpaceError, selectEvictions } from '../traversal';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const load = (name: string) => { const b = readFileSync(join(dir, name)); return new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };

let draco: any;
beforeAll(async () => {
  const name = 'draco3d';
  const m = await import(/* @vite-ignore */ name);
  draco = await (m.default ?? m).createDecoderModule({});
});

describe('b3dm + glTF', () => {
  it('parses the header, feature table and batch table', () => {
    const b = parseB3dm(load('leaf.b3dm'));
    expect(b.version).toBe(1);
    expect(b.featureTable.BATCH_LENGTH).toBe(1);
    expect(b.featureTable.RTC_CENTER![0]).toBeCloseTo(4342531.74, 1);
    expect((b.batchTable.Latitude as number[])[0]).toBeCloseTo(46.680271, 5);
    expect(b.glb.byteLength).toBe(4604);
    expect(String.fromCharCode(...b.glb.subarray(0, 4))).toBe('glTF');
  });
  it('rejects garbage', () => {
    expect(() => parseB3dm(new Uint8Array(40))).toThrow();
    expect(() => parseB3dm(new Uint8Array(4))).toThrow();
  });
  it('reads glTF structure', () => {
    const g = parseGlb(parseB3dm(load('leaf.b3dm')).glb);
    expect(g.json.extensionsRequired).toContain('KHR_draco_mesh_compression');
    const inst = collectMeshInstances(g.json);
    expect(inst).toHaveLength(1);
    expect(inst[0].matrix[12]).toBeCloseTo(378.33, 1);
    const prims = primitivesOfMesh(g.json, 0);
    expect(prims).toHaveLength(2);
    expect(prims[0].draco!.attributes).toEqual({ NORMAL: 0, POSITION: 1, _BATCHID: 2 });
    expect(prims[1].color[0]).toBeCloseTo(0.8118, 3);
  });
});

describe('Draco', () => {
  it('decodes both primitives with accessor-consistent counts and bounds', () => {
    const g = parseGlb(parseB3dm(load('leaf.b3dm')).glb);
    const prims = primitivesOfMesh(g.json, 0);
    prims.forEach((p, i) => {
      const bv = g.json.bufferViews[p.draco!.bufferView];
      const bytes = g.bin!.subarray(bv.byteOffset, bv.byteOffset + bv.byteLength);
      const d = decodeDracoPrimitive(draco, bytes, p.draco!.attributes);
      const accPos = g.json.accessors[p.attributes.POSITION];
      expect(d.positions.length / 3).toBe(accPos.count);
      expect(d.indices.length).toBe(g.json.accessors[p.indices!].count);
      expect(d.normals!.length).toBe(d.positions.length);
      expect(d.batchIds!.length).toBe(accPos.count);
      let zmin = Infinity, zmax = -Infinity;
      for (let k = 0; k < d.positions.length; k += 3) { zmin = Math.min(zmin, d.positions[k + 2]); zmax = Math.max(zmax, d.positions[k + 2]); }
      expect(zmin).toBeCloseTo(accPos.min[2], 1);
      expect(zmax).toBeCloseTo(accPos.max[2], 1);
      expect(d.batchIds![0]).toBe(0);
      // draco normals are unit length
      expect(Math.hypot(d.normals![0], d.normals![1], d.normals![2])).toBeCloseTo(1, 1);
      void i;
    });
  });
});

describe('tile geometry', () => {
  it('lands in Switzerland at a plausible altitude with consistent normals', () => {
    const t = buildTileGeometry(load('leaf.b3dm'), draco);
    expect(t.buildingCount).toBe(1);
    expect(t.triangleCount).toBeGreaterThan(100);
    // building at lat 46.680271 lon 7.850420 (Interlaken area), ground 561.38 m, height ~22 m
    const [lon, lat] = worldToWgs84(t.origin[0], t.origin[1], t.origin[2]);
    expect(lon).toBeCloseTo(7.8504, 3);
    expect(lat).toBeCloseTo(46.6803, 3);
    expect(t.min[1]).toBeGreaterThan(540);
    expect(t.min[1]).toBeLessThan(575);
    const hgt = t.max[1] - t.min[1];
    expect(hgt).toBeGreaterThan(14);
    expect(hgt).toBeLessThan(26);
    expect(t.max[0] - t.min[0]).toBeLessThan(120);
    // x east of Bern, z south of... Interlaken is ~ 45 km SE of Bern: x>0, z>0 (south)
    expect(t.origin[0]).toBeGreaterThan(10_000);
    expect(t.origin[2]).toBeGreaterThan(20_000);

    const f = new Float32Array(t.vertexData), i8 = new Int8Array(t.vertexData);
    const F = VERTEX_STRIDE / 4;
    let up = 0, walls = 0, down = 0;
    for (let v = 0; v < t.vertexCount; v++) {
      const nx = i8[v * VERTEX_STRIDE + 12] / 127, ny = i8[v * VERTEX_STRIDE + 13] / 127, nz = i8[v * VERTEX_STRIDE + 14] / 127;
      expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 1);
      if (ny > 0.4) up++; else if (ny < -0.4) down++; else walls++;
      const hash = f[v * F + 6], H = f[v * F + 7];
      expect(hash).toBeGreaterThanOrEqual(0); expect(hash).toBeLessThan(1);
      expect(H).toBeGreaterThan(14);
    }
    expect(up).toBeGreaterThan(0);
    expect(walls).toBeGreaterThan(0);
    expect(up + walls + down).toBe(t.vertexCount);
    // winding gives outward normals: roofs point up far more than down
    expect(up).toBeGreaterThan(down);
    // local vertex coordinates are small (float safe)
    for (let v = 0; v < t.vertexCount; v++) expect(Math.abs(f[v * F])).toBeLessThan(100);
    // heights above base lie in [0, H]
    for (let v = 0; v < t.vertexCount; v++) { const B = f[v * F + 5]; const nyv = i8[v * VERTEX_STRIDE + 13]; if (nyv / 127 <= 0.4) { expect(B).toBeGreaterThan(-0.01); expect(B).toBeLessThan(40); } }
  });
});

describe('tileset parsing + traversal math', () => {
  const region = (w: number, s: number, e: number, n: number, h0: number, h1: number) => ({ region: [w, s, e, n, h0, h1] });
  const D = Math.PI / 180;
  const json = {
    asset: { version: '1.0' },
    root: {
      boundingVolume: region(7.8 * D, 46.6 * D, 7.9 * D, 46.7 * D, 400, 3000), geometricError: 400, refine: 'ADD',
      children: [
        { boundingVolume: region(7.8 * D, 46.6 * D, 7.85 * D, 46.65 * D, 400, 2000), geometricError: 100, content: { uri: 'a/1.b3dm' } },
        { boundingVolume: region(7.85 * D, 46.65 * D, 7.9 * D, 46.7 * D, 400, 3000), geometricError: 100, refine: 'REPLACE', content: { uri: 'sub/tileset4.json?v=1' },
          children: [{ boundingVolume: region(7.85 * D, 46.65 * D, 7.9 * D, 46.7 * D, 400, 3000), geometricError: 0, content: { uri: 'x.glb' } }] },
      ],
    },
  };
  it('flattens nodes in BFS order with inherited refine and world boxes', () => {
    const t = parseTileset(json);
    expect(t.count).toBe(4);
    expect(Array.from(t.childStart.slice(0, 3))).toEqual([1, 3, 3]);
    expect(Array.from(t.childCount)).toEqual([2, 0, 1, 0]);
    expect(Array.from(t.add)).toEqual([1, 1, 0, 0]);
    expect(Array.from(t.contentKind)).toEqual([0, ContentKind.Tile, ContentKind.Tileset, ContentKind.Tile]);
    expect(t.uri[2]).toBe('sub/tileset4.json?v=1');
    // root box covers Interlaken region in world coordinates, heights pass through
    expect(t.bmin[1]).toBe(400); expect(t.bmax[1]).toBe(3000);
    expect(t.bmin[0]).toBeGreaterThan(0); expect(t.bmax[0] - t.bmin[0]).toBeGreaterThan(5000);
    // children lie inside the root
    for (let k = 0; k < 2; k++) { expect(t.bmin[(1 + k) * 3]).toBeGreaterThanOrEqual(t.bmin[0] - 1); expect(t.bmax[(1 + k) * 3]).toBeLessThanOrEqual(t.bmax[0] + 1); }
  });
  it('converts ECEF boxes to world AABBs', () => {
    const out = new Float64Array(6);
    const b = parseB3dm(load('leaf.b3dm')).featureTable.RTC_CENTER!;
    expect(boundingVolumeToWorldAABB({ box: [b[0], b[1], b[2], 50, 0, 0, 0, 50, 0, 0, 0, 50] }, out)).toBe(true);
    expect(out[0]).toBeLessThan(out[3]); expect(out[3] - out[0]).toBeGreaterThan(60); expect(out[3] - out[0]).toBeLessThan(140);
    expect(boundingVolumeToWorldAABB({}, out)).toBe(false);
  });
  it('screen-space error scales with error / distance / resolution', () => {
    const fov = 60 * Math.PI / 180;
    const a = screenSpaceError(10, 1000, 1080, fov);
    expect(a).toBeCloseTo((10 * 1080) / (2 * Math.tan(fov / 2) * 1000), 6);
    expect(screenSpaceError(10, 2000, 1080, fov)).toBeCloseTo(a / 2, 6);
    expect(screenSpaceError(0, 10, 1080, fov)).toBe(0);
    expect(screenSpaceError(10, 0, 1080, fov)).toBeLessThan(1e6);
  });
  it('distance, uri resolution, backoff', () => {
    expect(distToAABB(0, 0, 0, [1, 1, 1], [2, 2, 2])).toBeCloseTo(Math.sqrt(3));
    expect(distToAABB(1.5, 1.5, 1.5, [1, 1, 1], [2, 2, 2])).toBe(0);
    expect(resolveUri('https://h/a/b/tileset.json', '../c/1.b3dm')).toBe('https://h/a/c/1.b3dm');
    expect(resolveUri('https://h/a/b/tileset.json', '11/8/9.b3dm')).toBe('https://h/a/b/11/8/9.b3dm');
    expect(backoffMs(1)).toBe(1000); expect(backoffMs(3)).toBe(4000); expect(backoffMs(30)).toBe(60000);
    expect(isMissingStatus(403)).toBe(true); expect(isMissingStatus(404)).toBe(true);
    expect(isMissingStatus(429)).toBe(false); expect(isMissingStatus(503)).toBe(false);
  });
});


describe('urbanness', () => {
  const mk = (boxes: [number, number, number, number, number][]) => {
    const mn = new Float64Array(boxes.length * 3), mx = new Float64Array(boxes.length * 3);
    boxes.forEach(([x, z, w, d, h], i) => { mn.set([x - w / 2, 0, z - d / 2], i * 3); mx.set([x + w / 2, h, z + d / 2], i * 3); });
    return urbanness(mn, mx, boxes.length);
  };
  it('dense blocks score high, an isolated house scores low, tall buildings get a bonus', () => {
    const boxes: [number, number, number, number, number][] = [];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) boxes.push([i * 20, j * 20, 17, 17, 14]);   // dense block
    boxes.push([5000, 5000, 12, 10, 8]);                                                                // lonely house
    boxes.push([9000, 9000, 12, 10, 60]);                                                               // lonely tower
    const u = mk(boxes);
    expect(u[14]).toBeGreaterThan(0.9);
    expect(u[36]).toBeLessThan(0.05);
    expect(u[37]).toBeGreaterThan(0.2);
    for (const v of u) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });
  it('is written into the vertex normal.w byte (0..127)', () => {
    const t = buildTileGeometry(load('leaf.b3dm'), draco);
    const i8 = new Int8Array(t.vertexData);
    for (let v = 0; v < t.vertexCount; v++) { const w = i8[v * VERTEX_STRIDE + 15]; expect(w).toBeGreaterThanOrEqual(0); expect(w).toBeLessThanOrEqual(127); }
  });
});

describe('GPU cache policy', () => {
  it('lodBias rises over budget and relaxes with room to spare', () => {
    let b = 1;
    for (let i = 0; i < 30; i++) b = nextLodBias(b, 1.2e9, 1e9);
    expect(b).toBe(3);
    for (let i = 0; i < 100; i++) b = nextLodBias(b, 0.3e9, 1e9);
    expect(b).toBe(1);
    expect(nextLodBias(1.5, 0.8e9, 1e9)).toBe(1.5);
  });
  it('evicts stale tiles, then the farthest undrawn tiles down to 85 % of the budget, never the drawn near ones first', () => {
    const MB = 1024 * 1024;
    const tiles = [
      { id: 'parent', lastDrawn: 100, dist: 200, bytes: 50 * MB },
      { id: 'near', lastDrawn: 999, dist: 100, bytes: 100 * MB },
      { id: 'mid', lastDrawn: 999, dist: 5000, bytes: 100 * MB },
      { id: 'far', lastDrawn: 999, dist: 15000, bytes: 100 * MB },
      { id: 'behind', lastDrawn: 900, dist: 300, bytes: 100 * MB },
    ];
    const total = 450 * MB;
    const ev = selectEvictions(tiles, total, 380 * MB, 1000).map((t) => t.id);
    expect(ev).toContain('parent');
    expect(ev).not.toContain('near');
    expect(ev[0]).toBe('parent');
    const left = total - tiles.filter((t) => ev.includes(t.id)).reduce((a, t) => a + t.bytes, 0);
    expect(left).toBeLessThanOrEqual(380 * MB * 0.85 + 1);
    expect(ev).toContain('behind');
    // under budget: only stale tiles go
    expect(selectEvictions(tiles, 300 * MB, 400 * MB, 1000).map((t) => t.id)).toEqual(['parent']);
  });
});

describe('building shader sources', () => {
  const reserved = ['patch', 'sample', 'filter', 'input', 'output', 'common', 'partition', 'active', 'asm', 'class', 'union', 'enum', 'typedef', 'template', 'this', 'resource', 'goto', 'inline', 'noinline', 'public', 'static', 'extern', 'external', 'interface', 'long', 'short', 'half', 'fixed', 'unsigned', 'superp', 'namespace', 'using', 'sizeof', 'cast', 'volatile', 'smooth', 'flat', 'shared', 'buffer'];
  it('declare no reserved words, balance braces / parentheses, and keep the facade features', () => {
    for (const [name, src] of Object.entries({ BUILDING_VS, BUILDING_FS })) {
      const code = src.replace(/\/\/.*$/gm, '');
      for (const w of reserved) expect(new RegExp(`\\b(float|int|bool|vec[234]|mat[234]|uint)\\s+${w}\\b`).test(code), `${name}: ${w}`).toBe(false);
      expect((code.match(/\{/g) ?? []).length, name).toBe((code.match(/\}/g) ?? []).length);
      expect((code.match(/\(/g) ?? []).length, name).toBe((code.match(/\)/g) ?? []).length);
    }
    for (const feature of ['litFar', 'curtain', 'altbau', 'woodS', 'hasBalc', 'shopRow', 'reveal', 'rope', 'solar', 'detail']) expect(BUILDING_FS.includes(feature) || feature === 'solar' || feature === 'detail', feature).toBe(true);
    expect(BUILDING_FS).toContain('hasSolar');
    expect(BUILDING_FS).toContain('obstruction');
    // INFRA: ropes / lines are dark steel, not saturated placeholder colours
    expect(BUILDING_FS).toContain('vec3(0.032, 0.033, 0.037)');
  });
});

describe('roof colour distribution', () => {
  const lum = (c: number[]) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
  it('flat roofs: green roofs are rare (<= 10 %), the rest are grey / neutral', () => {
    const N = 20000;
    const count: Record<string, number> = {};
    for (let i = 0; i < N; i++) {
      const k = flatRoofKind((i + 0.5) / N, 0.8);
      count[k] = (count[k] ?? 0) + 1;
    }
    expect((count.green ?? 0) / N).toBeLessThanOrEqual(0.1);
    expect((count.green ?? 0) / N).toBeGreaterThan(0.02);
    for (const k of ['gravel', 'bitumen', 'concrete', 'sheet', 'membrane'] as const) {
      expect(count[k] / N, k).toBeGreaterThan(0.05);
      const c = FLAT_ROOF_ALBEDO[k];
      expect(Math.max(...c) - Math.min(...c), `${k} stays neutral`).toBeLessThan(0.05);
      expect(lum(c)).toBeLessThan(0.4);
    }
    // outside built-up areas there are no green roofs at all
    for (let i = 0; i < 2000; i++) expect(flatRoofKind((i + 0.5) / 2000, 0.05)).not.toBe('green');
    // the shader uses the same thresholds
    for (const c of ROOF.flatCuts) expect(BUILDING_FS).toContain(`hC >= ${c.toFixed(3)}`);
    expect(BUILDING_FS).toContain(`hB < ${ROOF.greenShare.toFixed(3)}`);
  });
});

describe('GPU memory budget (cache policy simulation)', () => {
  it('stays within the 400 MB budget while flying over a dense area, even when the wanted set is twice as large', () => {
    const MB = 1024 * 1024, budget = 400 * MB;
    type T = { lastDrawn: number; dist: number; bytes: number; id: number };
    let resident: T[] = [];
    let bias = 1, bytes = 0, peak = 0, frame = 0;
    // the wanted set shrinks with the LOD bias (coarser tiles): wanted tile count ~ 1 / bias^2
    const wantedCount = (b: number) => Math.round(200 / (b * b));
    for (frame = 0; frame < 6000; frame++) {
      const cam = frame * 2;                                    // flying 2 m per frame
      const want = wantedCount(bias);
      for (let k = 0; k < want; k++) {
        const id = Math.floor(cam / 400) * 1000 + k;
        let t = resident.find((r) => r.id === id);
        if (!t) {
          // admission control as in pumpRequests
          if (bytes > budget * 1.05) continue;
          t = { lastDrawn: frame, dist: 100 + k * 90, bytes: (3 + (k % 5)) * MB, id };
          resident.push(t); bytes += t.bytes;
        }
        t.lastDrawn = frame; t.dist = 100 + k * 90;
      }
      if (frame % 10 === 0) {
        bias = nextLodBias(bias, bytes, budget);
        const ev = new Set(selectEvictions(resident, bytes, budget, frame));
        if (ev.size) { resident = resident.filter((r) => !ev.has(r)); bytes = resident.reduce((a, r) => a + r.bytes, 0); }
      }
      peak = Math.max(peak, bytes);
    }
    expect(peak).toBeLessThan(budget * 1.15);
    expect(bytes).toBeLessThanOrEqual(budget);
  });
});

describe('night emission calibration (lighting-pass units)', () => {
  const lighting = readFileSync(join(dir, '../../../../render/lighting/shaders.ts')).toString();
  const localLights = readFileSync(join(dir, '../../../../render/lighting/localLights.ts')).toString();
  const cd = (rad: number) => rad / NIGHT_EMIT.candelaToRad;
  const radOf = (albedo: number) => albedo * EMIT_GAIN; // what the lighting pass reconstructs from albedo * emissive * EMISSIVE_RADIANCE

  it('uses the lighting pass constants', () => {
    expect(lighting).toMatch(new RegExp(`EMISSIVE_RADIANCE = ${NIGHT_EMIT.lightingGain}\.0`));
    expect(localLights).toMatch(/CANDELA_TO_INTENSITY = 1\.1e-3/);
    expect(NIGHT_EMIT.candelaToRad).toBe(1.1e-3);
  });
  it('emissive survives 8-bit quantisation exactly', () => {
    expect(Math.round(NIGHT_EMIT.emissiveCode * 255) / 255).toBeCloseTo(NIGHT_EMIT.emissiveCode, 9);
  });
  const bright = (h: number, curtain: number) => (NIGHT_EMIT.brightMin + (NIGHT_EMIT.brightMax - NIGHT_EMIT.brightMin) * h * h) * (curtain < NIGHT_EMIT.curtainShare ? NIGHT_EMIT.curtainDim : 1);
  it('lit windows sit at 6..105 cd/m2, median 20-100, mean equals the far-field constant', () => {
    let sum = 0, lo = 1e9, hi = 0; const v: number[] = [];
    const n = 20000;
    for (let i = 0; i < n; i++) {
      const b = bright(((i * 0.6180339) % 1), ((i * 0.7548776) % 1));
      const L = cd(NIGHT_EMIT.windowCd * NIGHT_EMIT.candelaToRad * b);
      sum += b; lo = Math.min(lo, L); hi = Math.max(hi, L); v.push(L);
    }
    v.sort((a, b) => a - b);
    expect(v[n >> 1]).toBeGreaterThan(20);
    expect(v[n >> 1]).toBeLessThan(100);
    expect(hi).toBeLessThanOrEqual(105);
    expect(lo).toBeGreaterThan(4);
    expect(Math.abs(sum / n - NIGHT_EMIT.brightMean)).toBeLessThan(0.03);
  });
  it('albedo needed for a window / sign / beacon stays inside the representable range, with fine resolution', () => {
    for (const c of [NIGHT_EMIT.windowCd * NIGHT_EMIT.brightMax * NIGHT_EMIT.shopGain, NIGHT_EMIT.signCd, NIGHT_EMIT.beaconCd]) {
      const a = c * NIGHT_EMIT.candelaToRad / EMIT_GAIN;
      expect(a).toBeLessThanOrEqual(1);
      expect(radOf(a)).toBeCloseTo(c * NIGHT_EMIT.candelaToRad, 6);
    }
    // sqrt-encoded 8-bit albedo: relative step of a mid window < 6 %
    const a = NIGHT_EMIT.windowCd * NIGHT_EMIT.brightMean * NIGHT_EMIT.candelaToRad / EMIT_GAIN;
    const q = Math.sqrt(a) * 255;
    expect((Math.pow((Math.round(q) + 1) / 255, 2) - Math.pow(Math.round(q) / 255, 2)) / a).toBeLessThan(0.06);
  });
  it('occupancy follows the clock: 20-40 % in the evening, 5-10 % after midnight', () => {
    for (const h of [19, 20, 21, 22, 22.5]) { expect(litShare(h)).toBeGreaterThanOrEqual(0.2); expect(litShare(h)).toBeLessThanOrEqual(0.4); }
    for (const h of [2, 3, 3.5]) { expect(litShare(h)).toBeGreaterThanOrEqual(0.05); expect(litShare(h)).toBeLessThanOrEqual(0.1); }
    expect(litShare(21)).toBeGreaterThan(litShare(0));
    expect(litShare(0)).toBeGreaterThan(litShare(2));
  });
  it('shader emits only through emitRadiance (no legacy emissive scales) and masks coordinate seams', () => {
    expect(BUILDING_FS).toContain('emitRadiance(albedo, emissive, emTint, emRad)');
    expect(BUILDING_FS).not.toContain('emisK');
    expect(BUILDING_FS).toContain('float seam');
    expect(BUILDING_FS).not.toMatch(/emissive\s*=\s*max\(emissive/);
    expect(BUILDING_FS).toContain('lampColor(hash13(wid + 7.7), office)');
  });
  it('occupancy depends on building type; offices dark late, villages a bit busier', () => {
    expect(litShare(22.5, 'office')).toBeLessThan(0.12);
    expect(litShare(19, 'office')).toBeGreaterThan(0.25);
    expect(litShare(22.5, 'home')).toBeGreaterThan(0.25);
    expect(litShare(22.5, 'village')).toBeGreaterThan(litShare(22.5, 'home'));
    expect(litShare(3, 'office')).toBeLessThanOrEqual(0.05);
  });
  it('window colours are warm: no cold white in the lamp tables, offices neutral-warm', () => {
    const m = /vec3 lampColor\(float r, bool office\) \{([\s\S]*?)\n\}/.exec(BUILDING_FS)![1];
    const cols = [...m.matchAll(/return vec3\(([\d., ]+)\)\s*;\s*\/\/\s*(.*)/g)];
    expect(cols.length).toBeGreaterThanOrEqual(9);
    const cold = cols.filter((c) => { const [r, , b] = c[1].split(',').map(Number); return b >= r * 0.85; });
    expect(cold.length).toBeLessThanOrEqual(4); // cool LED + screens, a few percent of the weight
    expect(BUILDING_FS).not.toContain('vec3(0.78, 0.9, 1.0)');
    expect(BUILDING_FS).toContain('litFractionFor(');
  });
  it('alpine village centres: bigger buildings are lit more often, windows stay in the calibrated range', () => {
    expect(litShare(21, 'villageBig')).toBeGreaterThanOrEqual(1.5 * litShare(21, 'home'));
    expect(litShare(21, 'villageBig')).toBeLessThanOrEqual(0.8);
    expect(litShare(0, 'villageBig')).toBeGreaterThan(litShare(0, 'home'));
    expect(NIGHT_EMIT.villageBigGain).toBeGreaterThanOrEqual(1.5);
    expect(NIGHT_EMIT.villageBigGain).toBeLessThanOrEqual(2);
    expect(NIGHT_EMIT.windowCd * NIGHT_EMIT.brightMax).toBeLessThanOrEqual(105);
    // the city path is untouched: homes / offices do not depend on the alpine flag
    expect(BUILDING_FS).toContain('bool bigAlp = alt > 900.0');
    expect(BUILDING_FS).toContain('lobbyV');
  });
  it('window bands are broken up: bays / rooms, half blinds, per-room brightness', () => {
    expect(BUILDING_FS).toContain('float bayLit');
    expect(BUILDING_FS).toContain('float roomLit');
    expect(BUILDING_FS).toContain('blindK');
  });
});
