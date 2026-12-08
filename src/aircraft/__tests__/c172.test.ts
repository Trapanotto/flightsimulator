import { describe, expect, it } from 'vitest';
import { buildC172, buildC172F, C172_GEOMETRY, C172F_GEOMETRY, c172Builders, c172RestState, registerC172Models } from '../models/c172';
import { checkClosed, evaluateParts, mPoint, validateMesh, type AircraftModel, type AnimContext, type V3 } from '../lib';
import { getAircraftModel, hasAircraftModel, registerAircraftModel } from '../render/system';
import { AIRCRAFT_INFO, getAircraftDef } from '../../sim/aircraft';

const land = buildC172();
const sea = buildC172F();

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
const ctxFor = (model: AircraftModel) => (over: Partial<ReturnType<typeof c172RestState>> = {}, extra: Partial<AnimContext> = {}): AnimContext => ({
  state: { ...c172RestState(model.id as 'c172'), ...over }, time: 1, dt: 0.016, propAngle: [0.3], propBlur: [0], canopyOpen: 0, doorOpen: 0, interior: false, smooth: {}, ...extra,
});
const idx = (m: AircraftModel, n: string) => { const i = m.parts.findIndex((p) => p.name === n); expect(i, n).toBeGreaterThanOrEqual(0); return i; };
/** Model-space bounds of all vertices of one part (rest pose). */
function partBounds(m: AircraftModel, name: string, filter: (y: number) => boolean = () => true) {
  const i = idx(m, name), mesh = m.lods[0].mesh, v = mesh.vertices;
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < mesh.vertexCount; k++) if (v[k * 16 + 15] === i && filter(v[k * 16 + 1])) for (let j = 0; j < 3; j++) { min[j] = Math.min(min[j], v[k * 16 + j]); max[j] = Math.max(max[j], v[k * 16 + j]); }
  return { min, max };
}
const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe.each([['c172', land, false], ['c172f', sea, true]] as [string, AircraftModel, boolean][])('%s model', (id, model, floats) => {
  const ctx = ctxFor(model);
  const mats = () => model.parts.map(() => new Float64Array(16));

  it('mesh validity of all LODs', () => {
    expect(model.id).toBe(id);
    expect(model.parts.length).toBeLessThanOrEqual(64);
    for (const lod of model.lods) {
      for (const m of [lod.mesh, lod.glass!]) expect(meshStats(m)).toEqual({ nan: 0, bad: 0, degenerate: 0 });
      let maxPart = 0;
      for (let i = 0; i < lod.mesh.vertexCount; i++) maxPart = Math.max(maxPart, lod.mesh.vertices[i * 16 + 15]);
      expect(maxPart).toBeLessThan(model.parts.length);
    }
  });

  it('closed solids are watertight with outward normals (LOD0 + LOD1)', () => {
    for (const detail of [1, 0.42]) {
      const o = c172Builders(detail, floats);
      for (const b of [o.b, o.glass]) {
        const r = validateMesh(b);
        expect(r.nanValues + r.badIndices + r.degenerate + r.badNormals).toBe(0);
        expect(r.normalDisagreement).toBeLessThan(0.01);
      }
      const closed = o.b.chunks.filter((c) => c.closed);
      expect(closed.length).toBeGreaterThan(60);
      const bad = closed.map((c) => checkClosed(o.b, c)).filter((r) => r.openEdges || r.nonManifoldEdges || r.flippedEdges || r.volume <= 0);
      expect(bad.map((r) => `${r.name} open=${r.openEdges} nm=${r.nonManifoldEdges} fl=${r.flippedEdges} v=${r.volume.toFixed(6)}`)).toEqual([]);
    }
  });

  it('triangle budget', () => {
    const t0 = model.lods[0].mesh.triangleCount + model.lods[0].glass!.triangleCount;
    const t1 = model.lods[1].mesh.triangleCount + model.lods[1].glass!.triangleCount;
    console.log(id, 'triangles LOD0', t0, 'LOD1', t1, 'parts', model.parts.length);
    expect(t0).toBeGreaterThan(60000);
    expect(t0).toBeLessThan(110000);
    expect(t1).toBeLessThan(32000);
  });

  it('part metadata + breakable structure', () => {
    let sum = 0;
    for (const p of model.parts) { sum += p.massFraction!; expect(p.com!.every(Number.isFinite)).toBe(true); }
    expect(sum).toBeCloseTo(1, 6);
    for (let i = 1; i < model.parts.length; i++) expect(model.parts[i].parent).toBeLessThan(i);
    const breakable = model.parts.filter((p) => p.breakable).map((p) => p.name);
    const need = ['fuselageFront', 'cabin', 'tailCone', 'wingInnerL', 'wingInnerR', 'wingOuterL', 'wingOuterR', 'strutL', 'strutR', 'fin', 'stabL', 'stabR', 'blade0', 'blade1', 'doorL', 'doorR'];
    for (const n of [...need, ...(floats ? ['floatL', 'floatR'] : ['noseLeg', 'mainLegL', 'mainLegR'])]) expect(breakable).toContain(n);
  });

  it('hinges stay fixed under animation', () => {
    const out = mats();
    evaluateParts(model.parts, ctx({ aileronLeft: 0.3, aileronRight: -0.2, elevator: 0.25, rudder: -0.4, flaps: 0.66, gear: 0.4, steering: 0.4, gearCompression: [0.5, 0.5, 0.5], wheelRotation: [1, 2, 3] }, { doorOpen: 0.7 }), out);
    const names = ['aileronL', 'aileronR', 'elevatorL', 'elevatorR', 'trimTabR', 'rudder', 'doorL', 'propHub', 'yokeL', ...(floats ? ['noseGearL', 'mainGearR', 'waterRudderL', 'mainWheelR'] : ['noseSteer', 'noseWheel', 'mainLegL', 'mainWheelR'])];
    for (const n of names) {
      const i = idx(model, n), p = model.parts[i];
      const parentM = p.parent >= 0 ? out[p.parent] : null;
      const a = mPoint(out[i], p.pivot[0], p.pivot[1], p.pivot[2]);
      const b = parentM ? mPoint(parentM, p.pivot[0], p.pivot[1], p.pivot[2]) : p.pivot;
      expect(dist(a, b), n).toBeLessThan(1e-9);
    }
  });

  it('control surfaces, door and flaps move in the conventional sense', () => {
    const out = mats();
    const o = c172Builders(0.42, floats);
    const te = (n: string, hinge: string, s: AnimContext) => {
      const h = o.hinges[hinge];
      const pt: V3 = [h.pivot[0] + h.aft[0] * h.chord, h.pivot[1] + h.aft[1] * h.chord, h.pivot[2] + h.aft[2] * h.chord];
      evaluateParts(model.parts, s, out);
      return { rest: pt, moved: mPoint(out[idx(model, n)], pt[0], pt[1], pt[2]) };
    };
    let r = te('aileronR', 'aileronR', ctx({ aileronRight: 0.3 }));
    expect(r.moved[1]).toBeLessThan(r.rest[1]);
    r = te('aileronL', 'aileronL', ctx({ aileronLeft: 0.3 }));
    expect(r.moved[1]).toBeLessThan(r.rest[1]);
    r = te('elevatorR', 'elevatorR', ctx({ elevator: 0.3 }));
    expect(r.moved[1]).toBeGreaterThan(r.rest[1]);
    r = te('elevatorL', 'elevatorL', ctx({ elevator: 0.3 }));
    expect(r.moved[1]).toBeGreaterThan(r.rest[1]);
    r = te('rudder', 'rudder', ctx({ rudder: 0.3 }));
    expect(r.moved[0]).toBeGreaterThan(r.rest[0] + 0.05);
    // flaps full: trailing edge down and aft
    r = te('flapL', 'flapL', ctx({ flaps: 1 }));
    expect(r.moved[1]).toBeLessThan(r.rest[1] - 0.15);
    expect(r.moved[2]).toBeGreaterThan(r.rest[2] + 0.02);
    // left door opens outward (rear edge to −X)
    evaluateParts(model.parts, ctx({}, { doorOpen: 1 }), out);
    const rear = mPoint(out[idx(model, 'doorL')], -0.55, 0.0, 0.1);
    expect(rear[0]).toBeLessThan(-1.2);
    const rightRear = mPoint(out[idx(model, 'doorR')], 0.55, 0.0, 0.1);
    expect(rightRear[0]).toBeCloseTo(0.55, 6);
  });

  it('overall dimensions within 3 %', () => {
    const bb = model.lods[0].mesh.bounds;
    const span = bb.max[0] - bb.min[0], length = bb.max[2] - bb.min[2];
    const ground = floats ? C172F_GEOMETRY.groundY : C172_GEOMETRY.groundY;
    const height = bb.max[1] - ground;
    console.log(id, 'span', span.toFixed(3), 'length', length.toFixed(3), 'height', height.toFixed(3), 'minY', bb.min[1].toFixed(3), 'z', bb.min[2].toFixed(3), bb.max[2].toFixed(3));
    expect(Math.abs(span / 11.0 - 1)).toBeLessThan(0.03);
    if (!floats) {
      expect(Math.abs(length / 8.28 - 1)).toBeLessThan(0.03);
      expect(Math.abs(height / 2.72 - 1)).toBeLessThan(0.03);
      expect(Math.abs(bb.min[1] - C172_GEOMETRY.groundY)).toBeLessThan(0.04);
    } else {
      // the floats reach 1.4 m ahead of the spinner; landplane length is kept by the airframe itself
      expect(Math.abs(length / C172F_GEOMETRY.length - 1)).toBeLessThan(0.03);
      expect(Math.abs(bb.min[1] - C172F_GEOMETRY.groundY)).toBeLessThan(0.04);
    }
  });

  it('wheel / float contact geometry matches the flight model (≤ 5 cm)', () => {
    const info = AIRCRAFT_INFO[id as 'c172' | 'c172f'];
    const G = floats ? C172F_GEOMETRY : C172_GEOMETRY;
    for (let k = 0; k < 3; k++) {
      expect(dist(G.wheels[k], info.wheels[k])).toBeLessThan(0.05);
      expect(dist(model.anchors.wheels[k].contact, info.wheels[k])).toBeLessThan(0.05);
    }
    // lowest tyre point of each modelled wheel sits on its contact point
    const wheelParts = floats ? [['noseWheelL', C172F_GEOMETRY.bowWheels[0]], ['noseWheelR', C172F_GEOMETRY.bowWheels[1]], ['mainWheelL', info.wheels[1]], ['mainWheelR', info.wheels[2]]] : [['noseWheel', info.wheels[0]], ['mainWheelL', info.wheels[1]], ['mainWheelR', info.wheels[2]]];
    for (const [n, c] of wheelParts as [string, V3][]) {
      const pb = partBounds(model, n);
      expect(Math.abs(pb.min[1] - c[1]), n).toBeLessThan(0.02);
      expect(Math.abs((pb.min[0] + pb.max[0]) / 2 - c[0]), n).toBeLessThan(0.05);
      expect(Math.abs((pb.min[2] + pb.max[2]) / 2 - c[2]), n).toBeLessThan(0.05);
    }
    if (floats) {
      const def = getAircraftDef('c172f');
      for (const f of def.floats!) {
        const pb = partBounds(model, f.x < 0 ? 'floatL' : 'floatR', (y) => y < -1.3); // hull below the deck (no strut cage)
        const keel = f.keel;
        expect(Math.abs(partBounds(model, f.x < 0 ? 'floatL' : 'floatR').min[2] - keel[0][0])).toBeLessThan(0.05); // bow (incl. bumper)
        expect(Math.abs((pb.min[0] + pb.max[0]) / 2 - f.x)).toBeLessThan(0.05);
        expect(Math.abs(pb.min[1] - Math.min(...keel.map((k) => k[1])))).toBeLessThan(0.05); // flat keel ahead of the step
        expect(pb.max[0] - pb.min[0]).toBeGreaterThan(f.beam - 0.05);
      }
      // gear up: wheels inside the floats (above the keel)
      const out = mats();
      evaluateParts(model.parts, ctx({ gear: 0 }), out);
      for (const n of ['noseWheelL', 'mainWheelR']) {
        const p = model.parts[idx(model, n)];
        const a = mPoint(out[idx(model, n)], p.pivot[0], p.pivot[1], p.pivot[2]);
        expect(a[1], n).toBeGreaterThan(-1.5);
      }
      expect(model.walk.surfaces.map((w) => w.name)).toEqual(expect.arrayContaining(['floatDeckL', 'floatDeckR']));
      const w = (model as AircraftModel & { water: { name: string }[] }).water.map((a) => a.name);
      expect(w).toEqual(['bowL', 'stepL', 'sternL', 'bowR', 'stepR', 'sternR']);
    } else {
      // spring-steel main leg flex raises the axle by the strut travel
      const out = mats();
      evaluateParts(model.parts, ctx({ gearCompression: [1, 1, 1] }), out);
      const p = model.parts[idx(model, 'mainWheelR')];
      const a = mPoint(out[idx(model, 'mainWheelR')], p.pivot[0], p.pivot[1], p.pivot[2]);
      expect(a[1] - p.pivot[1]).toBeCloseTo(C172_GEOMETRY.strutTravel.main, 2);
      const nw = model.parts[idx(model, 'noseWheel')];
      const n = mPoint(out[idx(model, 'noseWheel')], nw.pivot[0], nw.pivot[1], nw.pivot[2]);
      expect(n[1] - nw.pivot[1]).toBeGreaterThan(0.13);
    }
    console.log(id, 'eye', model.walk.seats[0].eye.map((x) => x.toFixed(3)).join(','), 'sim eye', info.eyePoint.join(','));
  });

  it('walk/exit/seat data, lights and livery', () => {
    for (const w of model.walk.surfaces) {
      const [a, b, , d] = w.corners;
      const n = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]);
      expect(n, w.name).toBeGreaterThan(0);
    }
    expect(model.walk.surfaces.map((w) => w.name)).toEqual(expect.arrayContaining(['cabinFloor']));
    // high-wing: nothing to climb on, exits end on the ground / float deck
    expect(model.walk.surfaces.some((w) => /wing/i.test(w.name))).toBe(false);
    expect(model.walk.exits.map((e) => e.name)).toEqual(['doorLeft', 'doorRight']);
    expect(model.lights.filter((l) => l.type === 'strobe').length).toBe(2);
    expect(model.lights.map((l) => l.name)).toEqual(expect.arrayContaining(['navLeft', 'navRight', 'navTail', 'beacon', 'landing', 'taxi']));
    expect(model.livery.decals.length).toBeLessThanOrEqual(12);
    expect(model.livery.paint.length).toBeLessThanOrEqual(12);
    const reg = model.livery.atlas.find((a) => a.key === 'reg');
    expect(reg && 'text' in reg ? reg.text : '').toBe(floats ? 'HB-CWF' : 'HB-CQW');
  });
});

describe('C172 registration + proportions', () => {
  it('both ids register', () => {
    registerC172Models(registerAircraftModel);
    expect(hasAircraftModel('c172')).toBe(true);
    expect(hasAircraftModel('c172f')).toBe(true);
    expect(getAircraftModel('c172').id).toBe('c172');
    expect(getAircraftModel('c172f').id).toBe('c172f');
  });
  it('cabin, wing and strut proportions', () => {
    const bb = (n: string) => partBounds(land, n);
    const cabin = bb('cabin');
    const width = cabin.max[0] - cabin.min[0];
    expect(width).toBeGreaterThan(1.04);
    expect(width).toBeLessThan(1.16);
    // wing sits on top of the cabin; strut runs from the lower fuselage to ~45 % semispan
    const wing = bb('wingInnerR');
    expect(wing.min[1]).toBeGreaterThan(0.78);
    expect(wing.max[1]).toBeLessThan(1.4); // incl. the comm antennas on the centre section
    const strut = bb('strutR');
    expect(strut.min[1]).toBeLessThan(-0.4);
    expect(strut.max[0]).toBeGreaterThan(2.3);
    // tail: stab span 3.45 m, fin top + beacon at 2.72 m above ground
    const st = [bb('stabL'), bb('stabR'), bb('elevatorL'), bb('elevatorR')];
    expect(Math.max(...st.map((s) => s.max[0])) - Math.min(...st.map((s) => s.min[0]))).toBeCloseTo(3.54, 1);
    const ail = bb('aileronR');
    expect(ail.max[0]).toBeGreaterThan(5.0);
    // propeller disc 75 in
    const bl = bb('blade0');
    expect(Math.max(Math.abs(bl.min[1] + 0.05), Math.abs(bl.max[1] + 0.05), Math.abs(bl.max[0]), Math.abs(bl.min[0]))).toBeCloseTo(0.95, 1);
  });
});
