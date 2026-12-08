import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { wgs84ToWorld } from '../../../core/geo';
import { decodeQuantizedMesh, octDecode, QM_MAX } from '../quantizedMesh';
import { childCoords, IMAGERY_LUT_N, inAvail, planImagery, tileAt, tileBounds, tileKey } from '../tileMath';
import { buildTileMesh, cpuHeightLocal, VERTEX_STRIDE } from '../tileMesh';
import type { TriHit } from '../triGrid';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const load = (name: string) => {
  const b = readFileSync(join(dir, name));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

describe('tile math', () => {
  it('maps the Matterhorn to 12/4270/3094 (TMS, y from south)', () => {
    expect(tileAt(7.6586, 45.9766, 12)).toEqual([4270, 3094]);
    const b = tileBounds(12, 4270, 3094);
    expect(b.west).toBeLessThan(7.6586); expect(b.east).toBeGreaterThan(7.6586);
    expect(b.south).toBeLessThan(45.9766); expect(b.north).toBeGreaterThan(45.9766);
  });
  it('children tile the parent', () => {
    const p = tileBounds(10, 1067, 773);
    const c0 = tileBounds(...childCoords(10, 1067, 773, 0));
    const c3 = tileBounds(...childCoords(10, 1067, 773, 3));
    expect(c0.west).toBe(p.west); expect(c0.south).toBe(p.south);
    expect(c3.east).toBe(p.east); expect(c3.north).toBe(p.north);
  });
  it('keys are unique', () => {
    expect(tileKey(18, 273297, 198030)).not.toBe(tileKey(18, 273298, 198030));
    expect(tileKey(17, 1, 0)).not.toBe(tileKey(18, 1, 0));
    expect(Number.isSafeInteger(tileKey(20, 2 ** 21 - 1, 2 ** 20 - 1))).toBe(true);
  });
  it('plans mercator imagery: 2 columns, 3-4 rows, monotone LUT', () => {
    const p = planImagery(12, 4270, 3094);
    expect(p.zoom).toBe(14);
    expect(p.cols).toBe(2);
    expect(p.rows).toBeGreaterThanOrEqual(3);
    expect(p.rows).toBeLessThanOrEqual(4);
    expect(p.xA).toBeCloseTo(0, 6);
    expect(p.xB).toBeCloseTo(2, 6);
    // texV 0 = south edge -> larger mercator y (south) than texV 1
    expect(p.yLut[0]).toBeGreaterThan(p.yLut[IMAGERY_LUT_N - 1]);
    expect(p.yLut[IMAGERY_LUT_N - 1]).toBeGreaterThanOrEqual(0);
    expect(p.yLut[0]).toBeLessThanOrEqual(p.rows);
    expect(p.texH).toBeGreaterThan(p.texW);
  });
});

describe('quantized-mesh decoder', () => {
  it('decodes 12/4304/3132 (Lake Constance)', () => {
    const qm = decodeQuantizedMesh(load('12_4304_3132.terrain'));
    expect(qm.vertexCount).toBe(48);
    expect(qm.header.minHeight).toBeCloseTo(391.37, 1);
    let max = 0;
    for (const i of qm.indices) max = Math.max(max, i);
    expect(max).toBe(qm.vertexCount - 1);
    for (let i = 0; i < qm.vertexCount; i++) {
      expect(qm.u[i]).toBeLessThanOrEqual(QM_MAX); expect(qm.v[i]).toBeLessThanOrEqual(QM_MAX); expect(qm.h[i]).toBeLessThanOrEqual(QM_MAX);
    }
    for (const i of qm.west) expect(qm.u[i]).toBe(0);
    for (const i of qm.east) expect(qm.u[i]).toBe(QM_MAX);
    for (const i of qm.south) expect(qm.v[i]).toBe(0);
    for (const i of qm.north) expect(qm.v[i]).toBe(QM_MAX);
    expect(qm.octNormals).not.toBeNull();
    expect(qm.metadata?.geometricerror).toBeGreaterThan(0);
  });
  it('triangles are counter-clockwise in (u east, v north)', () => {
    for (const f of ['12_4304_3132.terrain', '8_265_195.terrain', '0_1_0.terrain']) {
      const qm = decodeQuantizedMesh(load(f));
      let neg = 0;
      for (let t = 0; t < qm.indices.length; t += 3) {
        const a = qm.indices[t], b = qm.indices[t + 1], c = qm.indices[t + 2];
        const area = (qm.u[b] - qm.u[a]) * (qm.v[c] - qm.v[a]) - (qm.u[c] - qm.u[a]) * (qm.v[b] - qm.v[a]);
        if (area < 0) neg++;
      }
      expect(neg).toBe(0);
    }
  });
  it('reads availability metadata from the z0 tile', () => {
    const qm = decodeQuantizedMesh(load('0_1_0.terrain'));
    expect(Array.isArray(qm.metadata?.available)).toBe(true);
    // z4 tile over Switzerland (lon 8, lat 46.5) is available
    const [x, y] = tileAt(8, 46.5, 4);
    expect(inAvail(qm.metadata!.available![3], x, y)).toBe(true);
  });
  it('oct-decodes unit vectors', () => {
    const o = [0, 0, 0];
    octDecode(128, 128, o);
    expect(Math.hypot(o[0], o[1], o[2])).toBeCloseTo(1, 6);
    expect(o[2]).toBeGreaterThan(0.99);
  });
});

describe('tile mesh', () => {
  it('builds world-space vertices, normals and skirts', () => {
    const qm = decodeQuantizedMesh(load('12_4304_3132.terrain'));
    const m = buildTileMesh(qm, 12, 4304, 3132, { cpu: true });
    const b = tileBounds(12, 4304, 3132);
    const c = wgs84ToWorld((b.west + b.east) / 2, (b.south + b.north) / 2, 0);
    expect(Math.abs(m.origin[0] - c[0])).toBeLessThan(0.01);
    expect(Math.abs(m.origin[2] - c[2])).toBeLessThan(0.01);
    expect(m.vertexCount).toBe(48 + qm.west.length + qm.south.length + qm.east.length + qm.north.length);
    expect(m.indexCount).toBe(m.surfaceIndexCount + 6 * (qm.west.length + qm.south.length + qm.east.length + qm.north.length - 4));
    const f32 = new Float32Array(m.vertexData), i8 = new Int8Array(m.vertexData);
    let minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < qm.vertexCount; i++) {
      const wy = f32[i * 5 + 1] + m.origin[1];
      minY = Math.min(minY, wy); maxY = Math.max(maxY, wy);
      const ny = i8[i * VERTEX_STRIDE + 13] / 127;
      expect(ny).toBeGreaterThan(0.3); // gentle terrain: normals point up
    }
    expect(minY).toBeGreaterThan(391); expect(maxY).toBeLessThan(519);
    // tile is ~3.3 km x 4.9 km
    expect(m.bmax[0] - m.bmin[0]).toBeGreaterThan(3000); expect(m.bmax[0] - m.bmin[0]).toBeLessThan(3700);
    expect(m.bmax[2] - m.bmin[2]).toBeGreaterThan(4500); expect(m.bmax[2] - m.bmin[2]).toBeLessThan(5300);
  });
  it('skirt triangles face outwards', () => {
    const qm = decodeQuantizedMesh(load('12_4304_3132.terrain'));
    const m = buildTileMesh(qm, 12, 4304, 3132);
    const f32 = new Float32Array(m.vertexData);
    const P = (i: number) => [f32[i * 5], f32[i * 5 + 1], f32[i * 5 + 2]];
    const cx = (m.bmin[0] + m.bmax[0]) / 2, cz = (m.bmin[2] + m.bmax[2]) / 2;
    let bad = 0;
    for (let t = m.surfaceIndexCount; t < m.indexCount; t += 3) {
      const a = P(m.indexData[t]), b = P(m.indexData[t + 1]), c = P(m.indexData[t + 2]);
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const nx = e1[1] * e2[2] - e1[2] * e2[1], nz = e1[0] * e2[1] - e1[1] * e2[0];
      const ox = a[0] - cx, oz = a[2] - cz;
      if (nx * ox + nz * oz < 0) bad++;
    }
    expect(bad).toBe(0);
  });
  it('surface triangles face up (front face CCW seen from above)', () => {
    const qm = decodeQuantizedMesh(load('8_265_195.terrain'));
    const m = buildTileMesh(qm, 8, 265, 195, { resample: 33 });
    expect(m.vertexCount).toBe(33 * 33 + 4 * 33);
    const f32 = new Float32Array(m.vertexData);
    for (let t = 0; t < m.surfaceIndexCount; t += 3) {
      const [a, b, c] = [m.indexData[t], m.indexData[t + 1], m.indexData[t + 2]];
      const e1 = [f32[b * 5] - f32[a * 5], f32[b * 5 + 2] - f32[a * 5 + 2]], e2 = [f32[c * 5] - f32[a * 5], f32[c * 5 + 2] - f32[a * 5 + 2]];
      // y component of cross(e1, e2) = e1z*e2x - e1x*e2z
      expect(e1[1] * e2[0] - e1[0] * e2[1]).toBeGreaterThan(0);
    }
  });
  it('cpu height lookup interpolates the mesh exactly', () => {
    const qm = decodeQuantizedMesh(load('12_4274_3140.terrain'));
    const m = buildTileMesh(qm, 12, 4274, 3140, { cpu: true });
    const cpu = m.cpu!;
    const hit: TriHit = { tri: 0, w0: 0, w1: 0, w2: 0 };
    // at every vertex the lookup returns the vertex height
    for (let i = 0; i < qm.vertexCount; i++) {
      const x = cpu.pos[i * 3], z = cpu.pos[i * 3 + 2];
      expect(cpuHeightLocal(cpu, x, z, hit)).toBe(true);
      const [a, b, c] = [cpu.idx[hit.tri * 3], cpu.idx[hit.tri * 3 + 1], cpu.idx[hit.tri * 3 + 2]];
      const h = cpu.pos[a * 3 + 1] * hit.w0 + cpu.pos[b * 3 + 1] * hit.w1 + cpu.pos[c * 3 + 1] * hit.w2;
      expect(Math.abs(h - cpu.pos[i * 3 + 1])).toBeLessThan(1e-3);
    }
    // a centroid lies in its own triangle
    const t = 3;
    const [a, b, c] = [cpu.idx[t * 3], cpu.idx[t * 3 + 1], cpu.idx[t * 3 + 2]];
    const x = (cpu.pos[a * 3] + cpu.pos[b * 3] + cpu.pos[c * 3]) / 3, z = (cpu.pos[a * 3 + 2] + cpu.pos[b * 3 + 2] + cpu.pos[c * 3 + 2]) / 3;
    expect(cpuHeightLocal(cpu, x, z, hit)).toBe(true);
    expect(hit.tri).toBe(t);
    expect(hit.w0).toBeCloseTo(1 / 3, 4);
    // far outside -> miss
    expect(cpuHeightLocal(cpu, 1e6, 1e6, hit)).toBe(false);
    const wy = (cpu.pos[a * 3 + 1] + cpu.pos[b * 3 + 1] + cpu.pos[c * 3 + 1]) / 3 + m.origin[1];
    expect(wy).toBeGreaterThan(230); expect(wy).toBeLessThan(448);
  });
  it('neighbouring tiles share identical edge positions', () => {
    // same tile built twice from different neighbours is deterministic; check the east edge of
    // a tile equals the projection used by the west edge of its neighbour (same lon/lat -> same world xz)
    const qm = decodeQuantizedMesh(load('12_4304_3132.terrain'));
    const m = buildTileMesh(qm, 12, 4304, 3132);
    const f32 = new Float32Array(m.vertexData);
    const b = tileBounds(12, 4304, 3132);
    for (const i of qm.east) {
      const lat = b.south + (qm.v[i] / QM_MAX) * (b.north - b.south);
      const w = wgs84ToWorld(b.east, lat, 0);
      expect(Math.abs(f32[i * 5] + m.origin[0] - w[0])).toBeLessThan(0.05);
      expect(Math.abs(f32[i * 5 + 2] + m.origin[2] - w[2])).toBeLessThan(0.05);
    }
  });
});

describe('imagery reprojection LUT', () => {
  it('piecewise-linear LUT matches exact mercator y even on coarse tiles', async () => {
    const { latToMercY } = await import('../../../core/geo');
    for (const [z, x, y] of [[4, 16, 12], [9, 533, 386], [16, 68324, 49507]] as const) {
      const p = planImagery(z, x, y);
      const b = tileBounds(z, x, y);
      const n = 2 ** p.zoom;
      for (let k = 0; k < 200; k++) {
        const v = (k + 0.5) / 200;
        const exact = latToMercY(b.south + v * (b.north - b.south)) * n - p.ty0;
        const fv = v * (IMAGERY_LUT_N - 1), i = Math.min(IMAGERY_LUT_N - 2, Math.floor(fv));
        const approx = p.yLut[i] + (p.yLut[i + 1] - p.yLut[i]) * (fv - i);
        expect(Math.abs(approx - exact) * 256).toBeLessThan(0.05); // < 0.05 source pixel
      }
      expect(p.cols * p.rows).toBeLessThanOrEqual(16);
    }
  });
});

describe('detail textures', () => {
  it('have mean height ~0.5 and centred gradients', async () => {
    const { generateGroundData, generateRockData } = await import('../detailTextures');
    for (const d of [generateGroundData(), generateRockData()]) {
      let h = 0, gx = 0, gy = 0;
      const n = d.length / 4;
      for (let i = 0; i < n; i++) { gx += d[i * 4]; gy += d[i * 4 + 1]; h += d[i * 4 + 2]; }
      expect(Math.abs(h / n - 127.5)).toBeLessThan(25);
      expect(Math.abs(gx / n - 127.5)).toBeLessThan(3);
      expect(Math.abs(gy / n - 127.5)).toBeLessThan(3);
    }
  });
});
