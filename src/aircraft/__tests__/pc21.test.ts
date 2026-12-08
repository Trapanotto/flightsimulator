import { describe, expect, it } from 'vitest';
import { buildPC21, PC21_GEOMETRY, pc21Builders, pc21RestState } from '../models/pc21';
import { checkClosed, evaluateParts, mPoint, validateMesh, type AnimContext, type V3 } from '../lib';
import { MAX_DECALS } from '../lib/livery';

const model = buildPC21();
const ctx = (over: Partial<ReturnType<typeof pc21RestState>> = {}): AnimContext => ({
  state: { ...pc21RestState(), ...over }, time: 1, dt: 0.016, propAngle: [0.3], propBlur: [0], canopyOpen: 0, doorOpen: 0, interior: false, smooth: {},
});
const mats = () => model.parts.map(() => new Float64Array(16));

function meshStats(m: { vertices: Float32Array; indices: Uint32Array; vertexCount: number }) {
  let nan = 0, bad = 0, degenerate = 0;
  for (const x of m.vertices) if (!Number.isFinite(x)) nan++;
  const v = m.vertices;
  for (let t = 0; t < m.indices.length / 3; t++) {
    const [a, b, c] = [m.indices[t * 3], m.indices[t * 3 + 1], m.indices[t * 3 + 2]];
    if (a >= m.vertexCount || b >= m.vertexCount || c >= m.vertexCount) { bad++; continue; }
    const P = (i: number) => [v[i * 16], v[i * 16 + 1], v[i * 16 + 2]];
    const p = P(a), q = P(b), r = P(c);
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], w = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const area = 0.5 * Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]);
    if (area < 1e-11) degenerate++;
  }
  return { nan, bad, degenerate };
}

describe('PC-21 model', () => {
  it('mesh validity of all LODs', () => {
    for (const lod of model.lods) {
      for (const m of [lod.mesh, lod.glass!]) {
        const s = meshStats(m);
        expect(s).toEqual({ nan: 0, bad: 0, degenerate: 0 });
      }
      let maxPart = 0;
      for (let i = 0; i < lod.mesh.vertexCount; i++) maxPart = Math.max(maxPart, lod.mesh.vertices[i * 16 + 15]);
      expect(maxPart).toBeLessThan(model.parts.length);
    }
  });
  it('closed solids are watertight with outward normals (LOD0 + LOD1)', () => {
    for (const detail of [1, 0.45]) {
      const o = pc21Builders(detail);
      for (const b of [o.b, o.glass]) {
        const r = validateMesh(b);
        expect(r.nanValues + r.badIndices + r.degenerate + r.badNormals).toBe(0);
        expect(r.normalDisagreement).toBeLessThan(0.01);
      }
      const closed = o.b.chunks.filter((c) => c.closed);
      expect(closed.length).toBeGreaterThan(60);
      const bad = closed.map((c) => checkClosed(o.b, c)).filter((r) => r.openEdges || r.nonManifoldEdges || r.flippedEdges || r.volume <= 0);
      expect(bad.map((r) => `${r.name} open=${r.openEdges} nm=${r.nonManifoldEdges} fl=${r.flippedEdges} v=${r.volume.toFixed(5)}`)).toEqual([]);
    }
  });
  it('triangle budget', () => {
    const t0 = model.lods[0].mesh.triangleCount + model.lods[0].glass!.triangleCount;
    const t1 = model.lods[1].mesh.triangleCount + model.lods[1].glass!.triangleCount;
    console.log('PC-21 triangles LOD0', t0, 'LOD1', t1, 'parts', model.parts.length);
    expect(t0).toBeGreaterThan(60000);
    expect(t0).toBeLessThan(120000);
    expect(t1).toBeLessThan(t0 * 0.5);
  });
  it('overall dimensions within 3 %', () => {
    const bb = model.lods[0].mesh.bounds;
    const span = bb.max[0] - bb.min[0], length = bb.max[2] - bb.min[2], height = bb.max[1] - PC21_GEOMETRY.groundY;
    console.log('span', span.toFixed(3), 'length', length.toFixed(3), 'height', height.toFixed(3), 'minY', bb.min[1].toFixed(3));
    expect(Math.abs(span / 9.11 - 1)).toBeLessThan(0.03);
    expect(Math.abs(length / 11.23 - 1)).toBeLessThan(0.03);
    expect(Math.abs(height / 3.75 - 1)).toBeLessThan(0.03);
    expect(Math.abs(bb.min[1] - PC21_GEOMETRY.groundY)).toBeLessThan(0.02);
  });
  it('part metadata', () => {
    let sum = 0;
    for (const p of model.parts) { sum += p.massFraction!; expect(p.com!.every(Number.isFinite)).toBe(true); }
    expect(sum).toBeCloseTo(1, 6);
    const names = model.parts.map((p) => p.name);
    for (const n of ['fuselageFront', 'fuselageCentre', 'fuselageTail', 'wingInnerL', 'wingOuterR', 'stabL', 'fin', 'canopy', 'mainLegR', 'blade0']) expect(names).toContain(n);
    for (let i = 1; i < model.parts.length; i++) expect(model.parts[i].parent).toBeLessThan(i);
  });
  it('hinges stay fixed under animation', () => {
    const out = mats();
    evaluateParts(model.parts, ctx({ aileronLeft: 0.3, aileronRight: -0.3, elevator: 0.25, rudder: -0.4, flaps: 0, gear: 0.5, steering: 0.4, gearCompression: [0.5, 0.5, 0.5], wheelRotation: [1, 2, 3] }), out);
    const names = ['aileronL', 'aileronR', 'elevatorL', 'elevatorR', 'rudder', 'mainDoorR', 'noseDoorL', 'canopy', 'propHub', 'speedBrake'];
    for (const n of names) {
      const i = model.parts.findIndex((p) => p.name === n);
      const p = model.parts[i];
      // local transform must fix the pivot: compare with the parent's transform of the pivot
      const parentM = p.parent >= 0 ? out[p.parent] : null;
      const a = mPoint(out[i], p.pivot[0], p.pivot[1], p.pivot[2]);
      const b = parentM ? mPoint(parentM, p.pivot[0], p.pivot[1], p.pivot[2]) : p.pivot;
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(1e-9);
    }
  });
  it('control surfaces move in the conventional sense', () => {
    const out = mats();
    const idx = (n: string) => model.parts.findIndex((p) => p.name === n);
    const te = (n: string, s: AnimContext, pt: V3) => { evaluateParts(model.parts, s, out); return mPoint(out[idx(n)], pt[0], pt[1], pt[2]); };
    // right aileron TE down for positive deflection
    const ailTE: V3 = [3.5, -0.2, 1.2];
    expect(te('aileronR', ctx({ aileronRight: 0.3 }), ailTE)[1]).toBeLessThan(ailTE[1]);
    // elevator nose-up command → TE up
    const elTE: V3 = [1.0, 0.24, 5.65];
    expect(te('elevatorR', ctx({ elevator: 0.3 }), elTE)[1]).toBeGreaterThan(elTE[1]);
    expect(te('elevatorL', ctx({ elevator: 0.3 }), [-1.0, 0.24, 5.65])[1]).toBeGreaterThan(0.24);
    // rudder + (nose right) → TE to +X
    expect(te('rudder', ctx({ rudder: 0.3 }), [0, 1.2, 6.0])[0]).toBeGreaterThan(0);
    // gear up: wheel moves up into the wing/fuselage
    const wc = PC21_GEOMETRY.wheels[2];
    const up = te('mainWheelR', ctx({ gear: 0 }), [wc[0], wc[1] + 0.27, wc[2]]);
    expect(up[1]).toBeGreaterThan(-0.75);
    const nw = te('noseWheel', ctx({ gear: 0 }), [0, -1.4, -2.85]);
    expect(nw[1]).toBeGreaterThan(-0.72);
    // canopy opens to the right: left sill rises
    const sill = te('canopy', { ...ctx(), canopyOpen: 1 }, [-0.45, 0.6, -0.5]);
    expect(sill[1]).toBeGreaterThan(1.2);
  });
  it('walk/exit/seat data and lights', () => {
    expect(model.walk.surfaces.length).toBe(2);
    for (const w of model.walk.surfaces) {
      const [a, b, , d] = w.corners;
      const n = [(b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]), (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]), (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])];
      expect(n[1]).toBeGreaterThan(0);
    }
    expect(model.walk.seats.map((s) => s.name)).toEqual(['front', 'rear']);
    expect(model.lights.filter((l) => l.type === 'strobe').length).toBe(2);
    expect(model.livery.decals.length).toBeLessThanOrEqual(MAX_DECALS);
  });
});
