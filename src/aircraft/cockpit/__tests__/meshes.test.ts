import { describe, expect, it } from 'vitest';
import { createState } from '../../../sim/model';
import { VERTEX_FLOATS, type MeshData } from '../../lib/meshBuilder';
import { createMockCtx, mockStats } from '../ctx';
import { InstrumentModel } from '../instruments';
import type { CockpitDef } from '../model';
import { BonePose } from '../runtime';
import { buildCockpit } from '../system';

const IDS = ['pc21', 'fa18', 'c172', 'c172f', 'a320'] as const;
const defs = new Map<string, CockpitDef>();
const meshes = new Map<string, { full: MeshData; low: MeshData; glass: MeshData; hud: MeshData | null }>();
for (const id of IDS) {
  const d = buildCockpit(id)!;
  defs.set(id, d);
  meshes.set(id, { full: d.full.build(), low: d.low.build(), glass: d.glass.build(), hud: d.hudMesh ? d.hudMesh.build() : null });
}

function checkMesh(m: MeshData, maxTris: number) {
  expect(m.vertices.length).toBe(m.vertexCount * VERTEX_FLOATS);
  for (let i = 0; i < m.vertices.length; i++) if (!Number.isFinite(m.vertices[i])) throw new Error('non-finite vertex data at ' + i);
  for (let i = 0; i < m.indices.length; i++) if (m.indices[i] >= m.vertexCount) throw new Error('index out of range');
  expect(m.triangleCount).toBeLessThanOrEqual(maxTris);
}

/** Ray/triangle (Möller–Trumbore): distance along the unit ray or −1. */
function rayTri(o: number[], d: number[], v: Float32Array, a: number, b: number, c: number) {
  const ax = v[a * VERTEX_FLOATS], ay = v[a * VERTEX_FLOATS + 1], az = v[a * VERTEX_FLOATS + 2];
  const e1x = v[b * VERTEX_FLOATS] - ax, e1y = v[b * VERTEX_FLOATS + 1] - ay, e1z = v[b * VERTEX_FLOATS + 2] - az;
  const e2x = v[c * VERTEX_FLOATS] - ax, e2y = v[c * VERTEX_FLOATS + 1] - ay, e2z = v[c * VERTEX_FLOATS + 2] - az;
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return -1;
  const inv = 1 / det;
  const tx = o[0] - ax, ty = o[1] - ay, tz = o[2] - az;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return -1;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const w = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (w < 0 || u + w > 1) return -1;
  return (e2x * qx + e2y * qy + e2z * qz) * inv;
}

describe.each(IDS)('cockpit %s', (id) => {
  const def = defs.get(id)!;
  const m = meshes.get(id)!;

  it('meshes are valid and within the triangle budget', () => {
    checkMesh(m.full, 150_000);
    checkMesh(m.low, 20_000);
    checkMesh(m.glass, 20_000);
    if (m.hud) checkMesh(m.hud, 100);
    expect(m.full.triangleCount).toBeGreaterThan(5000);
  });

  it('bones: count, parents, part indices', () => {
    expect(def.bones.length).toBeLessThanOrEqual(64);
    def.bones.forEach((b, i) => { if (i > 0) { expect(b.parent).toBeGreaterThanOrEqual(0); expect(b.parent).toBeLessThan(i); } });
    for (const mm of [m.full, m.low, m.glass]) {
      for (let i = 0; i < mm.vertexCount; i++) {
        const part = mm.vertices[i * VERTEX_FLOATS + 15];
        if (part < 0 || part >= def.bones.length || part !== Math.round(part)) throw new Error('bad part ' + part);
      }
    }
    for (let i = 0; i < m.low.vertexCount; i++) expect(m.low.vertices[i * VERTEX_FLOATS + 15]).toBe(0);
  });

  it('every vertex lies inside the exterior cabin / canopy envelope', () => {
    const bad: string[] = [];
    for (const [name, mm] of [['full', m.full], ['low', m.low], ['glass', m.glass], ['hud', m.hud]] as [string, MeshData | null][]) {
      if (!mm) continue;
      for (let i = 0; i < mm.vertexCount; i++) {
        const p: [number, number, number] = [mm.vertices[i * VERTEX_FLOATS], mm.vertices[i * VERTEX_FLOATS + 1], mm.vertices[i * VERTEX_FLOATS + 2]];
        const inBox = p.every((x, k) => x >= def.envelope.min[k] - 1e-6 && x <= def.envelope.max[k] + 1e-6);
        if (!inBox || (def.contains && !def.contains(p))) { if (bad.length < 40) bad.push(`${name} ${p.map((x) => x.toFixed(3)).join(',')}`); }
      }
    }
    expect(bad).toEqual([]);
  });

  it('textured / display / lamp surfaces are not buried in the exterior solid blocks', () => {
    const bad: string[] = [];
    for (const mm of [m.full]) {
      for (let i = 0; i < mm.vertexCount; i++) {
        const o = i * VERTEX_FLOATS;
        if (mm.vertices[o + 14] < 2) continue; // textured surfaces only (rest pose)
        const p = [mm.vertices[o], mm.vertices[o + 1], mm.vertices[o + 2]];
        for (const s of def.exteriorSolids ?? []) {
          if (p.every((x, k) => x > s.min[k] + 0.004 && x < s.max[k] - 0.004)) { if (bad.length < 8) bad.push(p.map((x) => x.toFixed(3)).join(',')); break; }
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it('instruments are in front of the eye, within a 60° view cone, with a clear line of sight', () => {
    const eye = def.eye;
    const v = m.full.vertices, idx = m.full.indices;
    for (const [name, p] of def.viewPoints) {
      const d = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
      const L = Math.hypot(d[0], d[1], d[2]);
      d[0] /= L; d[1] /= L; d[2] /= L;
      expect(d[2], name + ' must be forward').toBeLessThan(-0.3);
      // within ±30° of a forward view pitched down by at most 25° (C172: 35°, low eye relative to the panel)
      const maxDown = id.startsWith('c172') ? 35 : 25;
      const elev = Math.asin(d[1]) * 180 / Math.PI;
      const az = Math.atan2(d[0], -d[2]) * 180 / Math.PI;
      expect(elev, name + ' elevation').toBeGreaterThan(-maxDown - 30);
      expect(elev, name + ' elevation').toBeLessThan(30);
      expect(Math.abs(az), name + ' azimuth').toBeLessThan(45);
      expect(L).toBeGreaterThan(0.25); expect(L).toBeLessThan(1.0);
      // nothing between the eye and the target (ignore the last 2 cm: the instrument itself / its bezel)
      let hit = '';
      for (let t = 0; t < idx.length && !hit; t += 3) {
        const s = rayTri(eye, d, v, idx[t], idx[t + 1], idx[t + 2]);
        if (s > 0.02 && s < L - 0.02) hit = `${name} blocked at ${s.toFixed(3)} m of ${L.toFixed(3)}`;
      }
      expect(hit).toBe('');
    }
  });

  it('bones animate to finite matrices for extreme states', () => {
    const pose = new BonePose(def);
    const s = createState(id as never);
    const inst = new InstrumentModel(id as never);
    const cases = [
      () => { s.controls.pitch = 1; s.controls.roll = -1; s.controls.yaw = 1; s.throttle = 1; s.controls.flaps = 1; s.controls.gearDown = false; s.controls.trim = 1; },
      () => { Object.assign(s, { throttle: NaN }); s.controls.pitch = NaN; s.controls.trim = NaN; inst.att.roll = Math.PI; inst.att.pitch = -1.5; },
      () => { inst.altPtr.hundreds = 1e9; inst.iasKt = 1e6; inst.vsiFpm = -1e6; inst.att.roll = NaN; },
    ];
    for (const f of cases) {
      f();
      const p = pose.evaluate({ s, inst, dt: 0.016, time: 1, smooth: {} });
      for (let i = 0; i < p.length; i++) expect(Number.isFinite(p[i])).toBe(true);
    }
  });

  it('static atlas painters run on a mock canvas without NaN', () => {
    mockStats.nonFinite = 0;
    def.staticAtlas.paintAll(createMockCtx());
    expect(mockStats.nonFinite).toBe(0);
    expect(def.staticAtlas.used).toBeLessThanOrEqual(def.staticAtlas.height);
    expect(def.displayAtlas.used).toBeLessThanOrEqual(def.displayAtlas.height);
  });
});

describe('geometry fit', () => {
  it('PC-21 panel face stays aft of the exterior static panel box (z −1.72) where they overlap', () => {
    const m = meshes.get('pc21')!.full;
    // the exterior box (x ±0.34, y 0.30–0.64, z −2.02…−1.72) must be hidden: some cockpit surface must cover
    // each sample of its aft face when seen from the eye
    const def = defs.get('pc21')!;
    let covered = 0, total = 0;
    for (let x = -0.3; x <= 0.3; x += 0.1) for (let y = 0.34; y <= 0.62; y += 0.07) {
      total++;
      const p = [x, y, -1.72];
      const d = [p[0] - def.eye[0], p[1] - def.eye[1], p[2] - def.eye[2]];
      const L = Math.hypot(d[0], d[1], d[2]); d[0] /= L; d[1] /= L; d[2] /= L;
      for (let t = 0; t < m.indices.length; t += 3) {
        const s = rayTri(def.eye, d, m.vertices, m.indices[t], m.indices[t + 1], m.indices[t + 2]);
        if (s > 0 && s < L - 0.003) { covered++; break; }
      }
    }
    expect(covered).toBe(total);
  });
});
