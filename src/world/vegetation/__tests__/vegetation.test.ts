import { describe, expect, it } from 'vitest';
import { buildAllMeshes, VERTEX_FLOATS } from '../meshes';
import { ALPHA_CUT, ATLAS_SIZE, buildAtlas, MAX_LEVEL, TILE_COUNT, tileCoverage } from '../atlas';
import { dilate, rasterizeStrips, roadHalfWidth, type LineSource } from '../landmask';
import { GRASS_CELL, GRASS_LOD, GRASS_STRIDE, GRASS_TUFT, GrassCellGenerator, GrassClass, buildGrassMeshes, isFernClass, isGrassColour, stepBlock, type GrassBlock, type GrassGenParams } from '../grass';
import { URBAN_DENSE_KEEP, URBAN_RES_KEEP } from '../placement';
import { CellGenerator, INSTANCE_STRIDE, probePoints, resnapInstances, SLOT, type GenParams } from '../placement';
import { altitudeDensity, BROADLEAF_SPECIES, CROWNS, crownWidth, pickBroadleaf, pickSpecies, SP, SPECIES, SPECIES_COUNT, speciesWeights, TREE_LINE } from '../species';

const MS = 64;
function fullMask(v = 255) { return new Uint8Array(MS * MS).fill(v); }

function params(over: Partial<GenParams> = {}): GenParams {
  return {
    minX: 1000, minZ: -2000, size: 256, maskSize: MS,
    dense: fullMask(), loose: null, shrub: null, water: null,
    seed: 1, keep: 1,
    heightAt: () => 600, normalAt: () => { const o = new Float64Array([0, 1, 0]); return o; },
    ...over,
  };
}

const same = (a: ArrayBuffer, b: ArrayBuffer) => a.byteLength === b.byteLength && new Uint8Array(a).every((v, i) => v === new Uint8Array(b)[i]);

function run(p: GenParams) {
  const g = new CellGenerator(p);
  while (!g.step(300)) { /* time-sliced */ }
  return { g, r: g.result() };
}

describe('species mix', () => {
  it('weights sum to one everywhere', () => {
    const w = new Float64Array(SPECIES_COUNT);
    for (let a = 0; a <= 3000; a += 50) {
      speciesWeights(a, w);
      expect(w.reduce((s, x) => s + x, 0)).toBeCloseTo(1, 6);
      for (const x of w) expect(x).toBeGreaterThanOrEqual(-1e-9);
    }
  });
  const share = (alt: number, sp: number) => {
    let n = 0; const N = 4000;
    for (let i = 0; i < N; i++) if (pickSpecies(alt, (i + 0.5) / N) === sp) n++;
    return n / N;
  };
  it('broadleaf dominates low, conifers high, larch only up high, scrub at the tree line', () => {
    expect(share(500, SP.BROADLEAF)).toBeGreaterThan(0.6);
    expect(share(1200, SP.BROADLEAF)).toBeGreaterThan(0.1);
    expect(share(1200, SP.BROADLEAF)).toBeLessThan(0.5);
    expect(share(1700, SP.BROADLEAF)).toBeLessThan(0.02);
    expect(share(1700, SP.SPRUCE) + share(1700, SP.FIR)).toBeGreaterThan(0.6);
    expect(share(600, SP.LARCH)).toBeLessThan(0.03);
    expect(share(2050, SP.LARCH)).toBeGreaterThan(0.12);
    expect(share(2200, SP.SCRUB)).toBeGreaterThan(0.3);
  });
  it('no trees above the tree line', () => {
    expect(altitudeDensity(TREE_LINE + 1)).toBe(0);
    expect(altitudeDensity(800)).toBe(1);
    expect(altitudeDensity(2100)).toBeLessThan(1);
    expect(altitudeDensity(2100)).toBeGreaterThan(0);
  });
});

describe('placement', () => {
  it('is deterministic (same seed -> identical trees) and seed-sensitive', () => {
    const a = run(params()).r, b = run(params()).r, c = run(params({ seed: 2 })).r;
    expect(a.count).toBeGreaterThan(500);
    expect(a.count).toBe(b.count);
    expect(same(a.data, b.data)).toBe(true);
    expect(same(a.data, c.data)).toBe(false);
  });

  it('is independent of the resumable step size', () => {
    const g = new CellGenerator(params());
    while (!g.step(7)) { /* tiny slices */ }
    const a = g.result(), b = run(params()).r;
    expect(same(a.data, b.data)).toBe(true);
  });

  it('density is about one tree per slot and keep subsets are nested', () => {
    const full = run(params()).r;
    const slots = (256 / SLOT) ** 2;
    expect(full.count).toBeGreaterThan(slots * 0.85);
    expect(full.count).toBeLessThan(slots * 1.2);
    const part = run(params({ keep: 0.3 })).r;
    expect(part.count / full.count).toBeGreaterThan(0.2);
    expect(part.count / full.count).toBeLessThan(0.4);
    const pos = (r: typeof full) => { const f = new Float32Array(r.data); const s = new Set<string>(); for (let i = 0; i < r.count; i++) s.add(`${f[i * 5].toFixed(3)},${f[i * 5 + 2].toFixed(3)}`); return s; };
    const sf = pos(full);
    for (const k of pos(part)) expect(sf.has(k)).toBe(true);
  });

  it('only places trees where the mask says forest', () => {
    const dense = new Uint8Array(MS * MS);
    for (let row = 0; row < MS; row++) for (let col = 0; col < MS / 2; col++) dense[row * MS + col] = 255; // west half
    const { g, r } = run(params({ dense }));
    expect(r.count).toBeGreaterThan(100);
    const f = new Float32Array(r.data);
    for (let i = 0; i < r.count; i++) expect(f[i * 5] + g.cx).toBeLessThan(1000 + 128 + 1e-3);
    expect(run(params({ dense: null })).r.count).toBe(0);
  });

  it('rejects water and steep terrain, thins loose forest, makes scrub from shrub polygons', () => {
    expect(run(params({ water: fullMask() })).r.count).toBe(0);
    expect(run(params({ normalAt: () => new Float64Array([0.8, 0.6, 0]) })).r.count).toBe(0); // 53 degrees
    const loose = run(params({ dense: null, loose: fullMask() })).r.count, dense = run(params()).r.count;
    expect(loose / dense).toBeGreaterThan(0.35);
    expect(loose / dense).toBeLessThan(0.65);
    const sh = run(params({ dense: null, shrub: fullMask() })).r;
    expect(sh.count).toBeGreaterThan(100);
    expect(sh.start[SP.SCRUB + 1] - sh.start[SP.SCRUB]).toBe(sh.count);
  });

  it('never places trees above the tree line, and never at unknown height', () => {
    expect(run(params({ heightAt: () => 2600 })).r.count).toBe(0);
    const r = run(params({ heightAt: (x) => (x < 1128 ? null : 700) })).r;
    expect(r.incomplete).toBeGreaterThan(50);
    const f = new Float32Array(r.data);
    for (let i = 0; i < r.count; i++) { expect(f[i * 5 + 1]).toBe(700); }
  });

  it('species follow altitude', () => {
    const lo = run(params({ heightAt: () => 500 })).r, hi = run(params({ heightAt: () => 1700 })).r;
    const n = (r: typeof lo, sp: number) => r.start[sp + 1] - r.start[sp];
    const broad = (r: typeof lo) => BROADLEAF_SPECIES.reduce((a, sp) => a + n(r, sp), 0);
    expect(broad(lo) / lo.count).toBeGreaterThan(0.5);
    expect(broad(hi) / hi.count).toBeLessThan(0.05);
    expect(n(hi, SP.SPRUCE) + n(hi, SP.FIR)).toBeGreaterThan(hi.count * 0.5);
  });

  it('instance buffer is sorted by species with valid data', () => {
    const r = run(params({ heightAt: () => 1300 })).r;
    expect(r.data.byteLength).toBe(r.count * INSTANCE_STRIDE);
    expect(r.start[SPECIES_COUNT]).toBe(r.count);
    const b = new Uint8Array(r.data), f = new Float32Array(r.data);
    for (let s = 0; s < SPECIES_COUNT; s++) {
      for (let i = r.start[s]; i < r.start[s + 1]; i++) {
        expect(b[i * INSTANCE_STRIDE + 19]).toBe(s);
        for (let k = 0; k < 4; k++) expect(Number.isFinite(f[i * 5 + k])).toBe(true);
      }
    }
  });

  it('single trees outside forest are added, inside forest ignored', () => {
    const extra = [1010, -1990, 1100, -1900];
    const outside = run(params({ dense: null, extra })).r;
    expect(outside.count).toBe(2);
    expect(run(params({ extra })).r.count).toBe(run(params()).r.count);
  });

  it('re-snaps tree bases to improved terrain', () => {
    const { g, r } = run(params());
    const range = { minY: Infinity, maxY: -Infinity };
    const next = resnapInstances(r.data, r.count, g.cx, g.cz, () => 640, 0, r.count, range);
    expect(next).toBe(r.count);
    const f = new Float32Array(r.data);
    expect(f[1]).toBe(640);
    expect(range.minY).toBe(640);
    expect(probePoints(0, 0, 100).length).toBe(10);
  });
});

describe('urban / airport placement', () => {
  it('rejects trees inside the reject mask (buildings, roads, airport margin)', () => {
    const reject = new Uint8Array(MS * MS);
    for (let row = 0; row < MS; row++) for (let col = 0; col < MS / 2; col++) reject[row * MS + col] = 255;
    const { g, r } = run(params({ reject }));
    expect(r.count).toBeGreaterThan(100);
    const f = new Float32Array(r.data);
    for (let i = 0; i < r.count; i++) expect(f[i * 5] + g.cx).toBeGreaterThanOrEqual(1000 + 128 - 1e-3);
    expect(run(params({ reject: fullMask() })).r.count).toBe(0);
  });
  it('thins residential and nearly clears industrial land', () => {
    const base = run(params()).r.count;
    const res = run(params({ urbanRes: fullMask() })).r.count;
    const dense = run(params({ urbanDense: fullMask() })).r.count;
    expect(res / base).toBeGreaterThan(URBAN_RES_KEEP * 0.6);
    expect(res / base).toBeLessThan(URBAN_RES_KEEP * 1.5);
    expect(dense / base).toBeLessThan(URBAN_DENSE_KEEP * 2.5);
    expect(dense).toBeLessThan(res);
  });
  it('keeps mapped single trees more likely than forest slots in residential land', () => {
    const extra: number[] = [];
    for (let i = 0; i < 400; i++) extra.push(1001 + (i % 20) * 12.1, -1999 + Math.floor(i / 20) * 12.3);
    const r = run(params({ dense: null, urbanRes: fullMask(), extra, seed: 5 })).r;
    expect(r.count / 400).toBeGreaterThan(0.3);
    expect(r.count / 400).toBeLessThan(0.7);
  });
});

describe('landmask helpers', () => {
  it('rasterises a strip of the right width and dilates', () => {
    // one horizontal road through the middle of a 256 m area, 64 px => 4 m/px
    const set = { coords: new Float32Array([0, 0, 256, 0]), lineOffsets: new Uint32Array([0, 2]), classes: new Uint8Array([4]), flags: new Uint8Array([0]) };
    const src: LineSource[] = [{ set, originX: 0, originZ: 128, hw: roadHalfWidth }];
    const m = rasterizeStrips(src, 0, 0, 256, 64, new Uint8Array(64 * 64));
    let rows = 0;
    for (let r = 0; r < 64; r++) if (m[r * 64 + 10]) rows++;
    expect(rows).toBeGreaterThanOrEqual(2);
    expect(rows).toBeLessThanOrEqual(4);
    expect(m[32 * 64 + 10]).toBe(255);
    expect(m[5 * 64 + 10]).toBe(0);
    const d = dilate(m, 64, 3);
    let drows = 0;
    for (let r = 0; r < 64; r++) if (d[r * 64 + 10]) drows++;
    expect(drows).toBe(rows + 6);
  });
  it('ignores footpaths, bridges and tunnels', () => {
    const mk = (cls: number, flags: number) => ({ coords: new Float32Array([0, 0, 256, 0]), lineOffsets: new Uint32Array([0, 2]), classes: new Uint8Array([cls]), flags: new Uint8Array([flags]) });
    const run1 = (set: ReturnType<typeof mk>) => rasterizeStrips([{ set, originX: 0, originZ: 128, hw: roadHalfWidth }], 0, 0, 256, 64, new Uint8Array(64 * 64)).some((v) => v);
    expect(run1(mk(9, 0))).toBe(false);
    expect(run1(mk(4, 2))).toBe(false);
    expect(run1(mk(4, 1))).toBe(false);
    expect(run1(mk(4, 0))).toBe(true);
  });
});

describe('foliage atlas', () => {
  const atlas = buildAtlas();
  it('is deterministic with a full mip chain and sensible coverage', () => {
    expect(atlas.levels.length).toBe(MAX_LEVEL + 1);
    expect(atlas.levels[0].length).toBe(ATLAS_SIZE * ATLAS_SIZE * 4);
    expect(atlas.levels[MAX_LEVEL].length).toBe((ATLAS_SIZE >> MAX_LEVEL) ** 2 * 4);
    const again = buildAtlas();
    expect(again.levels[0].every((v, i) => v === atlas.levels[0][i])).toBe(true);
    for (let id = 0; id < TILE_COUNT; id++) {
      const c = tileCoverage(atlas, id, 0);
      expect(c).toBeGreaterThan(0.08);
      expect(c).toBeLessThan(0.8);
      // alpha-tested coverage is kept through the mips (otherwise crowns thin out with distance)
      for (let L = 1; L <= MAX_LEVEL; L++) expect(Math.abs(tileCoverage(atlas, id, L) - c)).toBeLessThan(0.07);
    }
    expect(ALPHA_CUT).toBeGreaterThan(0.2);
  });
  it('leaves unused tiles empty and borders transparent', () => {
    expect(tileCoverage(atlas, 12, 0)).toBe(0);
    for (let id = 0; id < TILE_COUNT; id++) {
      const tx = (id % 4) * 128, ty = Math.floor(id / 4) * 128;
      for (let k = 0; k < 128; k++) {
        expect(atlas.levels[0][((ty + 0) * ATLAS_SIZE + tx + k) * 4 + 3]).toBe(0);
        expect(atlas.levels[0][((ty + 127) * ATLAS_SIZE + tx + k) * 4 + 3]).toBe(0);
        expect(atlas.levels[0][((ty + k) * ATLAS_SIZE + tx + 0) * 4 + 3]).toBe(0);
        expect(atlas.levels[0][((ty + k) * ATLAS_SIZE + tx + 127) * 4 + 3]).toBe(0);
      }
    }
  });
});

describe('grass placement', () => {
  const MSK = 64;
  const gp = (over: Partial<GrassGenParams> = {}): GrassGenParams => ({
    minX: 64, minZ: -128, size: GRASS_CELL, cls: new Uint8Array(MSK * MSK).fill(GrassClass.MEADOW), clsMinX: 0, clsMinZ: -128, clsSize: 128, clsMask: MSK,
    lod: 0, seed: 3, heightAt: () => 500, ...over,
  });
  const gen = (p: GrassGenParams) => { const g = new GrassCellGenerator(p); while (!g.step(500)) { /* sliced */ } return g.result(); };
  it('fills meadow densely, is deterministic and sized to the budget', () => {
    const a = gen(gp()), b = gen(gp());
    expect(a.count).toBeGreaterThan(15000); // >= 15 tufts per m2: a closed carpet
    expect(a.count).toBeLessThan(145 * 145);
    expect(same(a.data, b.data)).toBe(true);
    expect(a.incomplete).toBe(0);
    const far = gen(gp({ lod: 2 }));
    expect(far.count).toBeGreaterThan(100);
    expect(far.count).toBeLessThan(30 * 30);
    expect(a.data.byteLength).toBe(a.count * GRASS_STRIDE);
  });
  it('never places grass on cleared classes, steep slopes, high altitude or unknown terrain', () => {
    expect(gen(gp({ cls: new Uint8Array(MSK * MSK) })).count).toBe(0);
    expect(gen(gp({ heightAt: (x) => 500 + x * 3 })).count).toBe(0); // 72 degrees
    expect(gen(gp({ heightAt: () => 3000 })).count).toBe(0);
    const half = gen(gp({ heightAt: (x) => (x < 80 ? null : 500) }));
    expect(half.incomplete).toBeGreaterThan(10);
    const f = new Float32Array(half.data);
    for (let i = 0; i < half.count; i++) expect(f[i * 6] + 64 + 16).toBeGreaterThanOrEqual(80 - 1.5);
  });
  it('forest floor is sparser than meadow, class byte is stored', () => {
    const m = gen(gp()), fo = gen(gp({ cls: new Uint8Array(MSK * MSK).fill(GrassClass.FOREST) }));
    expect(fo.count).toBeLessThan(m.count * 0.75);
    const b = new Uint8Array(fo.data);
    for (let i = 0; i < Math.min(50, fo.count); i++) expect(b[i * GRASS_STRIDE + 19]).toBe(GrassClass.FOREST);
  });
  it('tuft meshes are valid', () => {
    for (const m of buildGrassMeshes()) {
      const nv = m.vertices.length / VERTEX_FLOATS;
      expect(nv).toBeLessThan(65536);
      for (const v of m.vertices) expect(Number.isFinite(v)).toBe(true);
      for (const i of m.indices) expect(i).toBeLessThan(nv);
      expect(m.triangles).toBeGreaterThan(8);
      for (let v = 0; v < nv; v++) expect(Math.hypot(m.vertices[v * 12 + 3], m.vertices[v * 12 + 4], m.vertices[v * 12 + 5])).toBeCloseTo(1, 4);
    }
  });
});

describe('meshes', () => {
  const all = buildAllMeshes();
  it('all species x LOD meshes are valid', () => {
    for (let s = 0; s < SPECIES_COUNT; s++) {
      for (let l = 0; l < 3; l++) {
        const m = all[s][l];
        const nv = m.vertices.length / VERTEX_FLOATS;
        expect(nv).toBeGreaterThan(3);
        expect(nv).toBeLessThan(65536);
        expect(m.indices.length % 3).toBe(0);
        expect(m.triangles).toBeGreaterThan(l === 2 ? 3 : 20);
        for (const v of m.vertices) expect(Number.isFinite(v)).toBe(true);
        for (const i of m.indices) expect(i).toBeLessThan(nv);
        let maxY = -Infinity, minY = Infinity;
        for (let v = 0; v < nv; v++) {
          const o = v * VERTEX_FLOATS;
          expect(Math.hypot(m.vertices[o + 3], m.vertices[o + 4], m.vertices[o + 5])).toBeCloseTo(1, 4);
          const ao = m.vertices[o + 8], part = m.vertices[o + 9], sway = m.vertices[o + 10];
          expect(ao).toBeGreaterThanOrEqual(0); expect(ao).toBeLessThanOrEqual(1);
          expect(Number.isInteger(part) && part >= 0 && part <= 12).toBe(true);
          if (l === 2) expect(part === 0 || part === 1).toBe(true);
          expect(sway).toBeGreaterThanOrEqual(0); expect(sway).toBeLessThanOrEqual(1);
          expect(m.vertices[o + 11]).toBeCloseTo(SPECIES[s].height, 4);
          maxY = Math.max(maxY, m.vertices[o + 1]); minY = Math.min(minY, m.vertices[o + 1]);
          const u = m.vertices[o + 6], vv = m.vertices[o + 7];
          if (part >= 1 && part <= 11) { expect(u).toBeGreaterThanOrEqual(0); expect(u).toBeLessThanOrEqual(1); expect(vv).toBeGreaterThanOrEqual(0); expect(vv).toBeLessThanOrEqual(1); }
        }
        if (l < 2) {
          expect(maxY).toBeLessThan(SPECIES[s].height * 1.2);
          expect(maxY).toBeGreaterThan(SPECIES[s].height * 0.8);
          expect(minY).toBeGreaterThanOrEqual(-0.5);
        }
      }
    }
  });
  it('LOD0/1 carry bark, alpha cards and (mostly) a core; budgets stay realistic', () => {
    for (let s = 0; s < SPECIES_COUNT; s++) {
      for (let l = 0; l < 2; l++) {
        const m = all[s][l];
        const parts = new Set<number>();
        for (let v = 0; v < m.vertices.length / VERTEX_FLOATS; v++) parts.add(m.vertices[v * VERTEX_FLOATS + 9]);
        if (s !== 4) expect(parts.has(0)).toBe(true);
        expect([...parts].some((p) => p >= 1 && p <= 11)).toBe(true);
      }
      expect(all[s][0].triangles).toBeLessThan(2200);
      expect(all[s][1].triangles).toBeLessThan(600);
    }
  });
  it('LODs reduce triangle count; bark and core triangles face outward, no degenerate triangles', () => {
    for (let s = 0; s < SPECIES_COUNT; s++) {
      expect(all[s][0].triangles).toBeGreaterThan(all[s][1].triangles);
      expect(all[s][1].triangles).toBeGreaterThanOrEqual(all[s][2].triangles);
    }
    for (let s = 0; s < SPECIES_COUNT; s++) {
      const m = all[s][0];
      let good = 0, n = 0, degenerate = 0;
      for (let t = 0; t < m.indices.length; t += 3) {
        const a = m.indices[t] * VERTEX_FLOATS, b = m.indices[t + 1] * VERTEX_FLOATS, c = m.indices[t + 2] * VERTEX_FLOATS;
        const V = m.vertices;
        const e1 = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]], e2 = [V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]];
        const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
        if (Math.hypot(g[0], g[1], g[2]) < 1e-9) degenerate++;
        const part = V[a + 9];
        if (part !== 0 && part !== 12) continue; // cards are double sided
        const vn = [V[a + 3] + V[b + 3] + V[c + 3], V[a + 4] + V[b + 4] + V[c + 4], V[a + 5] + V[b + 5] + V[c + 5]];
        n++;
        if (g[0] * vn[0] + g[1] * vn[1] + g[2] * vn[2] >= -1e-9) good++;
      }
      expect(degenerate / (m.indices.length / 3)).toBeLessThan(0.02);
      expect(good / n).toBeGreaterThan(0.85);
    }
  });
});

describe('tree silhouettes', () => {
  const all = buildAllMeshes();
  interface Sil { below: number; meanY: number; widthH: number; yminH: number; ymaxH: number }
  function sil(s: number, l: number): Sil {
    const m = all[s][l], V = m.vertices, H = SPECIES[s].height;
    let area = 0, below = 0, cy = 0, rmax = 0, ymin = Infinity, ymax = -Infinity;
    for (let t = 0; t < m.indices.length; t += 3) {
      const A = m.indices[t] * 12, B = m.indices[t + 1] * 12, C = m.indices[t + 2] * 12;
      const part = V[A + 9];
      if (part < 1 || part > 11) continue; // foliage cards only
      const e1 = [V[B] - V[A], V[B + 1] - V[A + 1], V[B + 2] - V[A + 2]], e2 = [V[C] - V[A], V[C + 1] - V[A + 1], V[C + 2] - V[A + 2]];
      const g = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const ar = 0.5 * Math.hypot(g[0], g[1], g[2]);
      const yc = (V[A + 1] + V[B + 1] + V[C + 1]) / 3;
      area += ar; cy += ar * yc; if (yc < 0.5 * H) below += ar;
      for (const k of [A, B, C]) { rmax = Math.max(rmax, Math.hypot(V[k], V[k + 2])); ymin = Math.min(ymin, V[k + 1]); ymax = Math.max(ymax, V[k + 1]); }
    }
    return { below: below / area, meanY: cy / area / H, widthH: (2 * rmax) / H, yminH: ymin / H, ymaxH: ymax / H };
  }
  // [species, min width/H, max width/H, max crown bottom (y/H), min foliage share below 0.5 H, max mean foliage height / H]
  const BROAD: [number, number, number, number, number, number][] = [
    [SP.BROADLEAF, 0.6, 1.0, 0.36, 0.15, 0.74], [SP.MAPLE, 0.6, 0.95, 0.36, 0.15, 0.74], [SP.LINDEN, 0.8, 1.15, 0.26, 0.2, 0.7],
    [SP.OAK, 0.9, 1.3, 0.28, 0.2, 0.7], [SP.BIRCH, 0.4, 0.7, 0.4, 0.12, 0.74],
  ];
  it('broadleaf trees are round / egg shaped crowns that start low, not palms on a long bare trunk', () => {
    for (const [s, w0, w1, bottom, below, meanY] of BROAD) {
      for (let l = 0; l < 2; l++) {
        const r = sil(s, l);
        expect(r.widthH, `${SPECIES[s].name} LOD${l} width`).toBeGreaterThan(w0);
        expect(r.widthH, `${SPECIES[s].name} LOD${l} width`).toBeLessThan(w1);
        expect(r.yminH, `${SPECIES[s].name} LOD${l} crown bottom`).toBeLessThan(bottom);
        expect(r.below, `${SPECIES[s].name} LOD${l} leaf share below 0.5H`).toBeGreaterThan(below);
        expect(r.meanY, `${SPECIES[s].name} LOD${l} mean leaf height`).toBeLessThan(meanY);
        expect(r.ymaxH).toBeGreaterThan(0.95);
      }
    }
  });
  it('avenue / garden trees have a short clear trunk', () => {
    expect(CROWNS[SP.LINDEN].bottom).toBeLessThan(CROWNS[SP.BROADLEAF].bottom);
    expect(sil(SP.LINDEN, 0).yminH).toBeLessThan(0.22);
  });
  it('conifers keep branches near the ground and are slender but not umbrellas', () => {
    const C: [number, number, number, number][] = [[SP.SPRUCE, 0.2, 0.42, 0.1], [SP.FIR, 0.3, 0.55, 0.12], [SP.LARCH, 0.22, 0.45, 0.2], [SP.ARVE, 0.28, 0.55, 0.16]];
    for (const [s, w0, w1, bottom] of C) {
      for (let l = 0; l < 2; l++) {
        const r = sil(s, l);
        expect(r.widthH, `${SPECIES[s].name} LOD${l}`).toBeGreaterThan(w0);
        expect(r.widthH, `${SPECIES[s].name} LOD${l}`).toBeLessThan(w1);
        expect(r.yminH).toBeLessThan(bottom);
        expect(r.below).toBeGreaterThan(0.55); // wide at the bottom, narrowing upwards
        expect(r.meanY).toBeLessThan(0.5);
      }
    }
  });
  it('LOD1 shows the same outline as LOD0 (no shape change while cross-fading)', () => {
    for (let s = 0; s < SPECIES_COUNT; s++) {
      if (s === SP.SCRUB) continue;
      const a = sil(s, 0), b = sil(s, 1);
      expect(Math.abs(b.widthH - a.widthH) / a.widthH, SPECIES[s].name).toBeLessThan(0.16);
      expect(Math.abs(b.yminH - a.yminH), SPECIES[s].name).toBeLessThan(0.07);
      expect(Math.abs(b.meanY - a.meanY), SPECIES[s].name).toBeLessThan(0.09);
    }
  });
  it('crown envelope is egg shaped and bounded', () => {
    for (const sp of BROADLEAF_SPECIES) {
      const c = CROWNS[sp];
      expect(crownWidth(0, c)).toBeCloseTo(0, 6);
      expect(crownWidth(1, c)).toBeCloseTo(0, 6);
      let best = 0, at = 0;
      for (let t = 0; t <= 1; t += 0.01) { const w = crownWidth(t, c); if (w > best) { best = w; at = t; } }
      expect(best).toBeCloseTo(1, 1);
      expect(at).toBeGreaterThan(0.3);
      expect(at).toBeLessThan(0.55);
    }
  });
  it('broadleaf mix: forests mostly beech, settlements mostly linden / maple / birch', () => {
    const share = (alt: number, urban: boolean, sp: number) => { let n = 0; const N = 4000; for (let i = 0; i < N; i++) if (pickBroadleaf(alt, urban, (i + 0.5) / N) === sp) n++; return n / N; };
    expect(share(600, false, SP.BROADLEAF)).toBeGreaterThan(0.4);
    expect(share(600, false, SP.OAK)).toBeGreaterThan(0.03);
    expect(share(1300, false, SP.OAK)).toBe(0);
    expect(share(500, true, SP.LINDEN)).toBeGreaterThan(0.3);
    expect(share(500, false, SP.LINDEN)).toBeLessThan(0.05);
  });
});

describe('grass: ferns, flowers, defaults', () => {
  const MSK = 64;
  const gp = (cls: number): GrassGenParams => ({
    minX: 64, minZ: -128, size: GRASS_CELL, cls: new Uint8Array(MSK * MSK).fill(cls), clsMinX: 0, clsMinZ: -128, clsSize: 128, clsMask: MSK,
    lod: 0, seed: 3, heightAt: () => 500,
  });
  it('splits forest floor (ferns) from grass tufts in the instance buffer', () => {
    const g = new GrassCellGenerator(gp(GrassClass.UNDERGROWTH));
    while (!g.step(500)) { /* sliced */ }
    const r = g.result();
    expect(r.count).toBeGreaterThan(300);
    expect(r.split).toBe(0);
    expect(isFernClass(GrassClass.FOREST)).toBe(true);
    const g2 = new GrassCellGenerator(gp(GrassClass.MEADOW));
    while (!g2.step(500)) { /* sliced */ }
    expect(g2.result().split).toBe(g2.result().count);
  });
  it('meadows reach into the alpine belt and are dense (tens of thousands per hectare scale)', () => {
    const g = new GrassCellGenerator({ ...gp(GrassClass.MEADOW), heightAt: () => 2200 });
    while (!g.step(500)) { /* sliced */ }
    expect(g.result().count).toBeGreaterThan(1500);
    // 32 m cell, >= 3 tufts per m2 on level ground at low altitude
    const g3 = new GrassCellGenerator(gp(GrassClass.MEADOW));
    while (!g3.step(500)) { /* sliced */ }
    expect(g3.result().count / (GRASS_CELL * GRASS_CELL)).toBeGreaterThan(2.5);
  });
  it('near tuft carries flower stalks and blossoms', () => {
    const m = buildGrassMeshes()[0];
    const flags = new Set<number>();
    for (let v = 0; v < m.vertices.length / 12; v++) flags.add(m.vertices[v * 12 + 10]);
    expect(flags.has(0) && flags.has(1) && flags.has(2)).toBe(true);
    expect(buildGrassMeshes().length).toBe(5);
  });
});

describe('grass: size, pavement exclusion, colour', () => {
  const MSK = 64;
  const gp = (over: Partial<GrassGenParams> = {}): GrassGenParams => ({
    minX: 64, minZ: -128, size: GRASS_CELL, cls: new Uint8Array(MSK * MSK).fill(GrassClass.MEADOW), clsMinX: 0, clsMinZ: -128, clsSize: 128, clsMask: MSK,
    lod: 0, seed: 3, heightAt: () => 500, ...over,
  });
  const gen = (p: GrassGenParams) => { const g = new GrassCellGenerator(p); while (!g.step(500)) { /* sliced */ } return g.result(); };

  it('tufts are realistic lawn / meadow sized (no agaves) and shrink in detail with distance', () => {
    const [near, mid, far, fern] = buildGrassMeshes();
    const stats = (m: { vertices: Float32Array }) => {
      let maxY = 0, maxR = 0;
      for (let v = 0; v < m.vertices.length / 12; v++) {
        if (m.vertices[v * 12 + 10] === 2) continue; // blossoms
        maxY = Math.max(maxY, m.vertices[v * 12 + 1]);
        maxR = Math.max(maxR, Math.hypot(m.vertices[v * 12], m.vertices[v * 12 + 2]));
      }
      return { maxY, maxR };
    };
    // 1.3 (max instance scale) * 1.25 (meadow class) is the largest factor the shader applies
    for (const m of [near, mid, far]) expect(stats(m).maxY * 1.3 * 1.25).toBeLessThan(0.55);
    expect(stats(near).maxY).toBeGreaterThan(0.15);
    expect(stats(fern).maxY).toBeLessThan(0.6);
    // blades widen with the LOD (fewer, broader instead of sub-pixel noise)
    expect(GRASS_TUFT.w[0][1]).toBeLessThan(0.01);
    expect(GRASS_TUFT.w[1][0]).toBeGreaterThan(GRASS_TUFT.w[0][0]);
    expect(GRASS_TUFT.w[2][0]).toBeGreaterThan(GRASS_TUFT.w[1][0]);
    expect(GRASS_TUFT.blades[0]).toBeGreaterThan(GRASS_TUFT.blades[2]);
    expect(GRASS_TUFT.h[0][0]).toBeGreaterThanOrEqual(0.05);
  });

  it('near carpet closes the ground: tuft radius ~ spacing, > 100 blades and ~20 tufts per m2', () => {
    const L = GRASS_LOD[0];
    expect(GRASS_TUFT.spread[0]).toBeGreaterThanOrEqual(0.6 * L.spacing);
    // every set: radius covers at least half the mean spacing
    for (let i = 0; i < 3; i++) expect(GRASS_TUFT.spread[i]).toBeGreaterThanOrEqual(0.5 * GRASS_LOD[i].spacing * 0.7);
    const near = buildGrassMeshes()[0];
    const bladesPerTuft = GRASS_TUFT.blades[0];
    expect(near.triangles / 3).toBeGreaterThanOrEqual(bladesPerTuft);
    const r = gen(gp({ size: L.cell, minX: 64, minZ: -128 }));
    const perM2 = r.count / (L.cell * L.cell);
    expect(perM2).toBeGreaterThan(15);
    expect(perM2 * bladesPerTuft).toBeGreaterThan(100);
  });

  it('instance budget: dense set inside 12.5 m, everything within the 60000 cap', () => {
    // expected tufts of all sets for a camera on open meadow (class density 1, no masks): area of each distance band * density
    const dens = (i: number) => 1 / (GRASS_LOD[i].spacing ** 2) * 0.86;
    const ring = (r0: number, r1: number) => Math.PI * (r1 * r1 - r0 * r0);
    const n0 = Math.PI * 12.5 ** 2 * dens(0);
    const n1 = ring(8.5, 34) * dens(1);
    const n2 = ring(26, 85) * dens(2);
    expect(n0).toBeGreaterThan(5000); // 12.5 m radius: thousands of tufts
    expect(n0 + n1 + n2).toBeLessThan(60000);
  });

  it('stores the orthophoto colour per tuft and drops tufts on grey / brown ground', () => {
    const grn = gen(gp({ groundColor: () => [0.3, 0.45, 0.15] }));
    const all = gen(gp());
    expect(grn.count).toBe(all.count);
    expect(grn.colourMissing).toBe(0);
    const b = new Uint8Array(grn.data);
    for (let i = 0; i < grn.count; i += 97) {
      const o = i * GRASS_STRIDE + 20;
      expect(Math.abs(b[o] - Math.round(0.3 * 255))).toBeLessThanOrEqual(1);
      expect(Math.abs(b[o + 1] - Math.round(0.45 * 255))).toBeLessThanOrEqual(1);
      expect(b[o + 3]).toBe(255);
    }
    const none = gen(gp({ groundColor: () => null }));
    expect(none.colourMissing).toBeGreaterThan(0);
    expect(none.count).toBe(all.count); // no imagery: nothing rejected, palette fallback (known flag 0)
    expect(new Uint8Array(none.data)[23]).toBe(0);
    expect(gen(gp({ groundColor: () => [0.55, 0.55, 0.56] })).count).toBe(0); // concrete
  });

  it('rejects ground that is not grass coloured (pavement, soil, snow, water) when a colour query exists', () => {
    expect(isGrassColour(0.25, 0.4, 0.15)).toBe(true); // green
    expect(isGrassColour(0.5, 0.52, 0.2)).toBe(true); // dry yellow-green
    expect(isGrassColour(0.45, 0.45, 0.46)).toBe(false); // asphalt
    expect(isGrassColour(0.7, 0.7, 0.68)).toBe(false); // concrete
    expect(isGrassColour(0.45, 0.33, 0.22)).toBe(false); // soil / rock
    expect(isGrassColour(0.95, 0.96, 0.98)).toBe(false); // snow
    expect(isGrassColour(0.1, 0.2, 0.35)).toBe(false); // water
    const all = gen(gp());
    const half = gen(gp({ groundColor: (x) => (x < 80 ? [0.45, 0.45, 0.46] : [0.25, 0.4, 0.15]) }));
    expect(half.count).toBeGreaterThan(all.count * 0.4);
    expect(half.count).toBeLessThan(all.count * 0.65);
  });

  it('pavement phases clear the class grid exactly where the airport query says pavement', () => {
    const b: GrassBlock = { key: 'k', minX: 0, minZ: 0, phase: 10, tiles: [], cls: new Uint8Array(MSK * MSK).fill(GrassClass.MEADOW), ready: false, retryAt: 0, lastUse: 0, born: 0, provisional: false };
    // a 30 m wide runway along x at z = 60 m
    const pave = { ready: () => true, at: (_x: number, z: number) => Math.abs(z - 60) <= 15 };
    const svc = {} as never;
    expect(stepBlock(b, svc, 0, pave)).toBe(true);
    expect(stepBlock(b, svc, 0, pave)).toBe(true);
    expect(b.ready).toBe(true);
    const px = 128 / MSK;
    let onPave = 0, offPave = 0, grassNear = 0;
    for (let r = 0; r < MSK; r++) {
      for (let c = 0; c < MSK; c++) {
        const z = (r + 0.5) * px, v = b.cls[r * MSK + c];
        if (Math.abs(z - 60) <= 15) { onPave++; expect(v).toBe(0); }
        else if (Math.abs(z - 60) > 15 + 2 * px) { offPave++; expect(v).toBe(GrassClass.MEADOW); }
        else grassNear += v ? 1 : 0;
      }
    }
    expect(onPave).toBeGreaterThan(0);
    expect(offPave).toBeGreaterThan(0);
    expect(grassNear).toBeLessThan(MSK * 4); // only a thin safety margin is cleared
  });

  it('waits for terrain before rasterizing pavement', () => {
    const b: GrassBlock = { key: 'k', minX: 0, minZ: 0, phase: 10, tiles: [], cls: new Uint8Array(MSK * MSK).fill(GrassClass.MEADOW), ready: false, retryAt: 0, lastUse: 0, born: 0, provisional: false };
    const pave = { ready: () => false, at: () => true };
    expect(stepBlock(b, {} as never, 5, pave)).toBe(false);
    expect(b.phase).toBe(10);
    expect(b.retryAt).toBeGreaterThan(5);
    expect(b.cls.every((v) => v === GrassClass.MEADOW)).toBe(true);
  });
});
