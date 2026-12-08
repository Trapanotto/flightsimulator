import { describe, expect, it } from 'vitest';
import { FA18_GEOMETRY, fa18Builders, fa18RestState, registerFA18 } from '../models/fa18';
import { BEACON_RED, checkClosed, evaluateParts, MAX_DECALS, MAX_OCCLUDERS, MAX_PAINT, MAX_STAINS, mPoint, NAV_GREEN, NAV_RED, NAV_WHITE, occlusionAt, OIL, SOOT, STROBE_WHITE, validateMesh, type AnimContext, type V3 } from '../lib';
import { buildCockpit } from '../cockpit/system';
import { fa18Contains } from '../cockpit/cockpits/fa18';
import { getAircraftModel, hasAircraftModel } from '../render/system';
import { AIRCRAFT_INFO } from '../../sim';

registerFA18();
const model = getAircraftModel('fa18');
const ctx = (over: Partial<ReturnType<typeof fa18RestState>> = {}, extra: Partial<AnimContext> = {}): AnimContext => ({
  state: { ...fa18RestState(), ...over }, time: 1, dt: 0.016, propAngle: [], propBlur: [], canopyOpen: 0, doorOpen: 0, interior: false, smooth: {}, ...extra,
});
const mats = () => model.parts.map(() => new Float64Array(16));
const idx = (n: string) => { const i = model.parts.findIndex((p) => p.name === n); expect(i, n).toBeGreaterThanOrEqual(0); return i; };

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

/** Model-space bounds of a part's rest-pose vertices transformed by its animation matrix. */
function partBounds(name: string, m: Float64Array) {
  const mesh = model.lods[0].mesh, v = mesh.vertices, pi = idx(name);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < mesh.vertexCount; i++) {
    if (Math.round(v[i * 16 + 15]) !== pi) continue;
    const p = mPoint(m, v[i * 16], v[i * 16 + 1], v[i * 16 + 2]);
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]); }
  }
  return { min, max };
}

describe('F/A-18C model', () => {
  it('registers under fa18', () => {
    expect(hasAircraftModel('fa18')).toBe(true);
    expect(model.id).toBe('fa18');
  });
  it('mesh validity of all LODs', () => {
    for (const lod of model.lods) {
      for (const m of [lod.mesh, lod.glass!]) expect(meshStats(m)).toEqual({ nan: 0, bad: 0, degenerate: 0 });
      let maxPart = 0;
      for (let i = 0; i < lod.mesh.vertexCount; i++) maxPart = Math.max(maxPart, lod.mesh.vertices[i * 16 + 15]);
      expect(maxPart).toBeLessThan(model.parts.length);
    }
  });
  it('closed solids are watertight with outward normals (LOD0 + LOD1)', () => {
    for (const detail of [1, 0.45]) {
      const o = fa18Builders(detail);
      for (const b of [o.b, o.glass]) {
        const r = validateMesh(b);
        expect(r.nanValues + r.badIndices + r.degenerate + r.badNormals).toBe(0);
        expect(r.normalDisagreement).toBeLessThan(0.01);
      }
      const closed = o.b.chunks.filter((c) => c.closed);
      expect(closed.length).toBeGreaterThan(100);
      const bad = closed.map((c) => checkClosed(o.b, c)).filter((r) => r.openEdges || r.nonManifoldEdges || r.flippedEdges || r.volume <= 0);
      expect(bad.map((r) => `${r.name} open=${r.openEdges} nm=${r.nonManifoldEdges} fl=${r.flippedEdges} v=${r.volume.toFixed(5)}`)).toEqual([]);
    }
  });
  it('triangle budget', () => {
    const t0 = model.lods[0].mesh.triangleCount + model.lods[0].glass!.triangleCount;
    const t1 = model.lods[1].mesh.triangleCount + model.lods[1].glass!.triangleCount;
    console.log('F/A-18 triangles LOD0', t0, 'LOD1', t1, 'parts', model.parts.length);
    expect(t0).toBeGreaterThan(90000);
    expect(t0).toBeLessThan(140000);
    expect(t1).toBeLessThan(60000);
  });
  it('overall dimensions within 3 % of the published / sim values', () => {
    const info = AIRCRAFT_INFO.fa18;
    const bb = model.lods[0].mesh.bounds;
    const span = bb.max[0] - bb.min[0], length = bb.max[2] - bb.min[2], height = bb.max[1] - FA18_GEOMETRY.groundY;
    console.log('span', span.toFixed(3), 'length', length.toFixed(3), 'height', height.toFixed(3), 'minY', bb.min[1].toFixed(3), 'z', bb.min[2].toFixed(2), bb.max[2].toFixed(2));
    expect(Math.abs(span / info.span - 1)).toBeLessThan(0.03);
    expect(Math.abs(length / info.length - 1)).toBeLessThan(0.03);
    expect(Math.abs(height / info.height - 1)).toBeLessThan(0.03);
    expect(Math.abs(bb.min[1] - FA18_GEOMETRY.groundY)).toBeLessThan(0.02);
    expect(Math.abs(bb.max[0] + bb.min[0])).toBeLessThan(1e-3); // symmetric
  });
  it('wheel contact points match the sim within 5 cm (geometry and anchors)', () => {
    const info = AIRCRAFT_INFO.fa18;
    const out = mats();
    evaluateParts(model.parts, ctx(), out);
    for (let k = 0; k < 3; k++) {
      const s = info.wheels[k], a = model.anchors.wheels[k];
      expect(Math.hypot(a.contact[0] - s[0], a.contact[1] - s[1], a.contact[2] - s[2])).toBeLessThan(0.05);
      expect(Math.hypot(FA18_GEOMETRY.wheels[k][0] - s[0], FA18_GEOMETRY.wheels[k][1] - s[1], FA18_GEOMETRY.wheels[k][2] - s[2])).toBeLessThan(0.05);
      // actual tyre geometry: lowest point at the contact, centred on it
      const wb = partBounds(['noseWheel', 'mainWheelL', 'mainWheelR'][k], out[idx(['noseWheel', 'mainWheelL', 'mainWheelR'][k])]);
      expect(Math.abs(wb.min[1] - s[1])).toBeLessThan(0.05);
      expect(Math.abs((wb.min[0] + wb.max[0]) / 2 - s[0])).toBeLessThan(0.05);
      expect(Math.abs((wb.min[2] + wb.max[2]) / 2 - s[2])).toBeLessThan(0.05);
    }
    expect(model.parts[model.anchors.wheels[0].part].name).toBe('noseSlider');
  });
  it('eye point matches the sim within 5 cm', () => {
    const e = model.walk.seats[0].eye, s = AIRCRAFT_INFO.fa18.eyePoint;
    expect(Math.hypot(e[0] - s[0], e[1] - s[1], e[2] - s[2])).toBeLessThan(0.05);
  });
  it('part metadata', () => {
    let sum = 0;
    for (const p of model.parts) { sum += p.massFraction!; expect(p.com!.every(Number.isFinite)).toBe(true); }
    expect(sum).toBeCloseTo(1, 6);
    expect(model.parts.length).toBeLessThanOrEqual(64);
    const names = model.parts.map((p) => p.name);
    for (const n of ['fuselageNose', 'fuselageFront', 'fuselageCentre', 'fuselageAft', 'wingInnerL', 'wingOuterR', 'stabL', 'finR', 'finL', 'canopy', 'mainLegR', 'noseLeg', 'aim9L'])
      expect(model.parts[idx(n)].breakable, n).toBe(true);
    expect(names).toContain('ladder');
    for (let i = 1; i < model.parts.length; i++) expect(model.parts[i].parent).toBeLessThan(i);
  });
  it('hinges stay fixed under animation', () => {
    const out = mats();
    evaluateParts(model.parts, ctx({ aileronLeft: 0.3, aileronRight: -0.3, elevator: 0.25, rudder: -0.4, flaps: 0.6, gear: 0.5, steering: 0.4, aoa: 0.3, onGround: false, speedBrake: 1, engineRunning: true, afterburner: 1, throttle: 1, gearCompression: [0.5, 0.5, 0.5], wheelRotation: [1, 2, 3] }, { canopyOpen: 0.7, doorOpen: 0.5 }), out);
    const names = ['aileronL', 'aileronR', 'flapL', 'lefInnerR', 'lefOuterL', 'stabL', 'stabR', 'rudderL', 'rudderR', 'mainDoorR', 'mainLegL', 'noseLeg', 'noseDoorL', 'canopy', 'speedBrake', 'ladder', 'nozzlePetalsR0', 'nozzlePetalsL2'];
    for (const n of names) {
      const i = idx(n), p = model.parts[i];
      const parentM = p.parent >= 0 ? out[p.parent] : null;
      const a = mPoint(out[i], p.pivot[0], p.pivot[1], p.pivot[2]);
      const b = parentM ? mPoint(parentM, p.pivot[0], p.pivot[1], p.pivot[2]) : p.pivot;
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]), n).toBeLessThan(1e-9);
    }
  });
  it('controls move in the conventional sense', () => {
    const out = mats();
    const at = (n: string, s: AnimContext, pt: V3) => { evaluateParts(model.parts, s, out); return mPoint(out[idx(n)], pt[0], pt[1], pt[2]); };
    // aileron + = TE down (both sides)
    expect(at('aileronR', ctx({ aileronRight: 0.3 }), [4.5, -0.05, 2.4])[1]).toBeLessThan(-0.05);
    expect(at('aileronL', ctx({ aileronLeft: 0.3 }), [-4.5, -0.05, 2.4])[1]).toBeLessThan(-0.05);
    // elevator + (nose up) → stabilator TE up, both sides; right roll → right TE up / left TE down
    expect(at('stabR', ctx({ elevator: 0.2 }), [2.0, -0.05, 8.2])[1]).toBeGreaterThan(0);
    expect(at('stabL', ctx({ elevator: 0.2 }), [-2.0, -0.05, 8.2])[1]).toBeGreaterThan(0);
    expect(at('stabR', ctx({ aileronRight: -0.3, aileronLeft: 0.3 }), [2.0, -0.05, 8.2])[1]).toBeGreaterThan(-0.05);
    expect(at('stabL', ctx({ aileronRight: -0.3, aileronLeft: 0.3 }), [-2.0, -0.05, 8.2])[1]).toBeLessThan(-0.05);
    // rudder + (nose right) → both rudder TEs to +X
    const rR = model.parts[idx('rudderR')].pivot, rL = model.parts[idx('rudderL')].pivot;
    expect(at('rudderR', ctx({ rudder: 0.3 }), [rR[0], rR[1], rR[2] + 0.5])[0]).toBeGreaterThan(rR[0]);
    expect(at('rudderL', ctx({ rudder: 0.3 }), [rL[0], rL[1], rL[2] + 0.5])[0]).toBeGreaterThan(rL[0]);
    // flaps down, LEF droop with AoA
    expect(at('flapR', ctx({ flaps: 1 }), [2.5, 0.05, 2.7])[1]).toBeLessThan(-0.3);
    const lp = model.parts[idx('lefInnerR')].pivot;
    expect(at('lefInnerR', ctx({ aoa: 0.3, onGround: false }), [lp[0], lp[1], lp[2] - 0.4])[1]).toBeLessThan(lp[1] - 0.1);
    // speed brake TE up, canopy front up
    expect(at('speedBrake', ctx({ speedBrake: 1 }), [0, 0.5, 4.7])[1]).toBeGreaterThan(1.0);
    expect(at('canopy', ctx({}, { canopyOpen: 1 }), [0, 1.2, -4.6])[1]).toBeGreaterThan(2.0);
  });
  it('gear retracts into the fuselage, nozzles open in afterburner', () => {
    const out = mats();
    evaluateParts(model.parts, ctx({ gear: 0, onGround: false }), out);
    for (const n of ['mainWheelR', 'mainWheelL', 'noseWheel']) {
      const wb = partBounds(n, out[idx(n)]);
      console.log(n, 'stowed', wb.min.map((v) => v.toFixed(2)).join(','), '..', wb.max.map((v) => v.toFixed(2)).join(','));
      expect(wb.min[1], n).toBeGreaterThan(-0.95);
      expect(Math.max(Math.abs(wb.min[0]), Math.abs(wb.max[0])), n).toBeLessThan(1.25);
    }
    const exit: V3 = [0.5, -0.15 + 0.36, 7.98];
    const r = (s: AnimContext) => { evaluateParts(model.parts, s, out); return mPoint(out[idx('nozzlePetalsR1')], exit[0], exit[1], exit[2])[1]; };
    const mil = r(ctx({ engineRunning: true, throttle: 0.9 })), ab = r(ctx({ engineRunning: true, throttle: 1, afterburner: 1 }));
    expect(ab).toBeGreaterThan(mil + 0.05);
  });
  it('walk/exit/seat data, lights and anchors', () => {
    expect(model.walk.surfaces.length).toBe(4);
    for (const w of model.walk.surfaces) {
      const [a, b, , d] = w.corners;
      const n = [(b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]), (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]), (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])];
      expect(n[1]).toBeGreaterThan(0);
    }
    expect(model.walk.seats.map((s) => s.name)).toEqual(['pilot']);
    expect(model.walk.exits.map((e) => e.name)).toEqual(['cockpitLeft', 'ladderLeft']);
    expect(model.lights.filter((l) => l.type === 'strobe').length).toBe(2);
    expect(model.lights.filter((l) => l.type === 'formation').length).toBe(6);
    expect(model.anchors.exhausts.map((e) => e.kind)).toEqual(['jet', 'jet']);
    expect(model.livery.decals.length).toBeLessThanOrEqual(MAX_DECALS);
    expect(model.livery.paint.length).toBeLessThanOrEqual(MAX_PAINT);
  });
  it('nav / tail / strobe lights: colours, wingtip positions, parts and sectors', () => {
    const L = (n: string) => { const l = model.lights.find((x) => x.name === n); expect(l, n).toBeTruthy(); return l!; };
    const left = L('navLeft'), right = L('navRight');
    expect(left.color).toEqual(NAV_RED);
    expect(right.color).toEqual(NAV_GREEN);
    expect(model.parts[left.part].name).toBe('wingOuterL');
    expect(model.parts[right.part].name).toBe('wingOuterR');
    // at the tip rail, outboard of the wing tip
    expect(left.position[0]).toBeLessThan(-5.6);
    expect(right.position[0]).toBeGreaterThan(5.6);
    expect(left.position).toEqual([-right.position[0], right.position[1], right.position[2]]);
    // left light looks forward-left, 55° off the nose, 58° half sector
    const d = left.direction!;
    expect(d[0]).toBeLessThan(0); expect(d[2]).toBeLessThan(0);
    expect(Math.atan2(-d[0], -d[2]) * 180 / Math.PI).toBeCloseTo(55, 3);
    expect(left.sectorDeg).toBe(58);
    expect(right.direction![0]).toBeGreaterThan(0);
    for (const n of ['navTailLeft', 'navTailRight']) expect(L(n).color).toEqual(NAV_WHITE);
    for (const l of model.lights.filter((x) => x.type === 'strobe')) expect(l.color).toEqual(STROBE_WHITE);
    for (const l of model.lights.filter((x) => x.type === 'beacon')) expect(l.color).toEqual(BEACON_RED);
    // the lens geometry next to each nav light is tinted accordingly (red left, green right)
    const v = model.lods[0].mesh.vertices;
    for (const [l, ch] of [[left, 0], [right, 1]] as const) {
      let found = 0;
      for (let i = 0; i < model.lods[0].mesh.vertexCount; i++) {
        const o = i * 16;
        if (Math.hypot(v[o] - l.position[0], v[o + 1] - l.position[1], v[o + 2] - l.position[2]) > 0.1 || v[o + 13] < 0.05) continue;
        found++;
        expect(v[o + 8 + ch]).toBeGreaterThan(0.9);
      }
      expect(found).toBeGreaterThan(10);
    }
  });
  it('livery: occluders, stains (soot + oil), clearcoat, panel variation within limits', () => {
    const lv = model.livery;
    expect(lv.occluders!.length).toBeGreaterThanOrEqual(5);
    expect(lv.occluders!.length).toBeLessThanOrEqual(MAX_OCCLUDERS);
    for (const o of lv.occluders!) { expect(o.strength).toBeGreaterThan(0); expect(o.strength).toBeLessThanOrEqual(1); }
    expect(lv.stains.length).toBeLessThanOrEqual(MAX_STAINS);
    expect(lv.stains.some((s) => s.color === OIL)).toBe(true);
    expect(lv.stains.filter((s) => s.color === SOOT).length).toBeGreaterThanOrEqual(3);
    expect(lv.clearcoat).toBeLessThan(0.3);
    expect(lv.panelLines.variation).toBeGreaterThan(0);
    // intake mouths are occluded, the open wing top is not
    expect(occlusionAt(lv.occluders, [1.0, -0.2, -1.8])).toBeLessThan(0.6);
    expect(occlusionAt(lv.occluders, [4.0, 0.1, 0.5])).toBe(1);
  });
  it('cockpit duplicates live in parts hidden by the first-person cockpit', () => {
    const def = buildCockpit('fa18')!;
    for (const n of def.hideExteriorParts) idx(n);
    expect(def.hideExteriorParts).toContain('cockpitExterior');
    const ce = idx('cockpitExterior');
    // the HUD combiner glass and the glare shield / panel stand-ins are in that part
    const g = model.lods[0].glass!;
    let comb = 0;
    for (let i = 0; i < g.vertexCount; i++) {
      const o = i * 16;
      if (Math.abs(g.vertices[o]) < 0.1 && g.vertices[o + 1] > 0.65 && g.vertices[o + 1] < 0.85 && Math.abs(g.vertices[o + 2] - (FA18_GEOMETRY.noseZ + 3.355)) < 0.03) { comb++; expect(g.vertices[o + 15]).toBe(ce); }
    }
    expect(comb).toBeGreaterThan(0);
    const m = model.lods[0].mesh;
    let n = 0;
    for (let i = 0; i < m.vertexCount; i++) if (m.vertices[i * 16 + 15] === ce) n++;
    expect(n).toBeGreaterThan(50);
    // no exterior cockpit stand-in (in either LOD) leaves the cockpit envelope or the canopy
    for (const lod of model.lods) {
      const mm = lod.mesh;
      for (let i = 0; i < mm.vertexCount; i++) {
        if (mm.vertices[i * 16 + 15] !== ce) continue;
        const p: V3 = [mm.vertices[i * 16], mm.vertices[i * 16 + 1], mm.vertices[i * 16 + 2]];
        if (p[1] > 0.45) expect(fa18Contains(p), p.map((x) => x.toFixed(3)).join(',')).toBe(true);
      }
    }
  });
  it('wing pylons always, optional wing tanks as separate store parts', () => {
    const plain = fa18Builders(1), tanks = fa18Builders(1, { wingTanks: true });
    expect(plain.b.chunks.filter((c) => c.name.startsWith('pylon')).length).toBeGreaterThanOrEqual(4);
    expect(tanks.b.triangleCount).toBeGreaterThan(plain.b.triangleCount);
    for (const n of ['wingTankL', 'wingTankR', 'centreTank']) expect(model.parts[idx(n)].tags).toContain('store');
  });
});
