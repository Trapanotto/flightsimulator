import { describe, expect, it } from 'vitest';
import { A320_GEOMETRY, a320Builders, a320RestState, buildA320, registerA320 } from '../models/a320';
import { FLIGHT_DECK, FLOOR, halfWidthAt, ROWS, section } from '../models/a320Cabin';
import { A320_GEOMETRY as PHYS } from '../../sim/aircraft/a320';
import {
  BEACON_RED, checkClosed, evaluateParts, MAX_OCCLUDERS, MAX_STAINS, mPoint, NAV_GREEN, NAV_RED, NAV_WHITE, occlusionAt, packOccluders, packStains,
  STROBE_WHITE, validateMesh, type AnimContext, type V3, type WalkSurface,
} from '../lib';
import { getAircraftModel } from '../render/system';
import { surfaceHeightAt } from '../../character/walker';

const model = buildA320();
const ctx = (over: Partial<ReturnType<typeof a320RestState>> = {}, extra: Partial<AnimContext> = {}): AnimContext => ({
  state: { ...a320RestState(), ...over }, time: 1, dt: 0.016, propAngle: [], propBlur: [], canopyOpen: 0, doorOpen: 0, interior: false, smooth: {}, ...extra,
});
const mats = () => model.parts.map(() => new Float64Array(16));
const idx = (n: string) => { const i = model.parts.findIndex((p) => p.name === n); expect(i, n).toBeGreaterThanOrEqual(0); return i; };
const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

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

describe('A320 model', () => {
  it('mesh validity of all LODs', () => {
    for (const lod of model.lods) {
      for (const m of [lod.mesh, lod.glass!]) expect(meshStats(m)).toEqual({ nan: 0, bad: 0, degenerate: 0 });
      let maxPart = 0;
      for (let i = 0; i < lod.mesh.vertexCount; i++) maxPart = Math.max(maxPart, lod.mesh.vertices[i * 16 + 15]);
      expect(maxPart).toBeLessThan(model.parts.length);
    }
    expect(model.parts.length).toBeLessThanOrEqual(64);
  });

  it('closed solids are watertight with positive volume (LOD0 + LOD1)', () => {
    for (const detail of [1, 0.45]) {
      const o = a320Builders(detail);
      for (const b of [o.b, o.glass]) {
        const r = validateMesh(b);
        expect(r.nanValues + r.badIndices + r.degenerate + r.badNormals).toBe(0);
      }
      const closed = o.b.chunks.filter((c) => c.closed);
      expect(closed.length).toBeGreaterThan(40);
      const bad = closed.map((c) => checkClosed(o.b, c)).filter((r) => r.openEdges || r.nonManifoldEdges || r.flippedEdges || r.volume <= 0);
      expect(bad.map((r) => `${r.name} open=${r.openEdges} nm=${r.nonManifoldEdges} fl=${r.flippedEdges} v=${r.volume.toFixed(5)}`)).toEqual([]);
    }
  });

  it('triangle budget', () => {
    const t0 = model.lods[0].mesh.triangleCount + model.lods[0].glass!.triangleCount;
    const t1 = model.lods[1].mesh.triangleCount + model.lods[1].glass!.triangleCount;
    console.log('A320 triangles LOD0', t0, 'LOD1', t1, 'parts', model.parts.length);
    expect(t0).toBeGreaterThan(180000);
    expect(t0).toBeLessThan(300000);
    expect(t1).toBeGreaterThan(25000);
    expect(t1).toBeLessThan(55000);
  });

  it('overall dimensions within 2 %', () => {
    const bb = model.lods[0].mesh.bounds;
    const span = bb.max[0] - bb.min[0], length = bb.max[2] - bb.min[2], height = bb.max[1] - A320_GEOMETRY.groundY;
    console.log('span', span.toFixed(3), 'length', length.toFixed(3), 'height', height.toFixed(3), 'minY', bb.min[1].toFixed(3));
    expect(Math.abs(span / 34.1 - 1)).toBeLessThan(0.02);
    expect(Math.abs(length / 37.57 - 1)).toBeLessThan(0.02);
    expect(Math.abs(height / 11.76 - 1)).toBeLessThan(0.02);
    // fuselage cross-section 3.95 × 4.14 m
    const s = section(0);
    expect(Math.abs((2 * s.hw) / 3.95 - 1)).toBeLessThan(0.02);
    expect(Math.abs((s.top - s.bot) / 4.14 - 1)).toBeLessThan(0.02);
    expect(Math.abs(bb.min[1] - A320_GEOMETRY.groundY)).toBeLessThan(0.03);
  });

  it('gear track / wheelbase within 5 cm and matching the flight model', () => {
    const [n, l, r] = A320_GEOMETRY.wheels;
    expect(Math.abs(r[0] - l[0] - 7.59)).toBeLessThan(0.05);
    expect(Math.abs(l[2] - n[2] - 12.64)).toBeLessThan(0.05);
    expect(dist(n, PHYS.noseWheel)).toBeLessThan(0.05);
    expect(dist(l, PHYS.mainWheelL)).toBeLessThan(0.05);
    expect(dist(r, PHYS.mainWheelR)).toBeLessThan(0.05);
    expect(Math.abs(A320_GEOMETRY.noseTip - PHYS.noseTip)).toBeLessThan(0.05);
    expect(Math.abs(A320_GEOMETRY.tailEnd - PHYS.tailEnd)).toBeLessThan(0.05);
    // overwing exits and aft door: same z as the flight model (within 5 cm)
    expect(Math.abs(A320_GEOMETRY.overwingExits[0][2] - PHYS.overwingExitFwd[2])).toBeLessThan(0.05);
    expect(Math.abs(A320_GEOMETRY.overwingExits[1][2] - PHYS.overwingExitAft[2])).toBeLessThan(0.05);
    expect(Math.abs(A320_GEOMETRY.door4L[2] - PHYS.doorAft[2])).toBeLessThan(0.05);
    // the anchors use the same points; the lowest wheel geometry touches the ground plane
    const w = model.anchors.wheels;
    for (let i = 0; i < 3; i++) expect(dist(w[i].contact, A320_GEOMETRY.wheels[i])).toBeLessThan(1e-9);
    // eye point: inside the flight deck (the flight model's eye y 1.75 / z −16.0 is outside the fuselage; reported)
    const eye = model.walk.seats[0].eye;
    expect(eye[0]).toBeCloseTo(PHYS.eye[0], 2);
    expect(eye[1]).toBeLessThan(section(eye[2]).top);
    expect(Math.abs(eye[0])).toBeLessThan(halfWidthAt(eye[2], eye[1]));
  });

  it('part metadata', () => {
    let sum = 0;
    for (const p of model.parts) { sum += p.massFraction!; expect(p.com!.every(Number.isFinite)).toBe(true); }
    expect(sum).toBeCloseTo(1, 6);
    const names = model.parts.map((p) => p.name);
    for (const n of ['fuselageNose', 'fuselageFwd', 'fuselageCentre', 'fuselageAft', 'tailCone', 'wingInnerL', 'wingOuterR', 'engineL', 'stabL', 'stabR', 'fin', 'mainLegR', 'noseLeg', 'door1L', 'flapOutL', 'slatOutR', 'spoilerOutL']) expect(names).toContain(n);
    for (let i = 1; i < model.parts.length; i++) expect(model.parts[i].parent).toBeLessThan(i);
    for (const n of ['fuselageNose', 'wingOuterL', 'engineR', 'fin', 'stabL', 'mainLegL']) expect(model.parts[idx(n)].breakable).toBe(true);
  });

  it('hinges stay fixed under animation', () => {
    const out = mats();
    evaluateParts(model.parts, ctx({ aileronLeft: 0.3, aileronRight: -0.3, elevator: 0.25, rudder: -0.4, flaps: 0.6, speedBrake: 1, gear: 0.5, steering: 0.4, gearCompression: [0.5, 0.5, 0.5], wheelRotation: [1, 2, 3] }), out);
    for (const n of ['aileronL', 'aileronR', 'elevatorL', 'elevatorR', 'rudder', 'mainLegR', 'mainLegL', 'noseLeg', 'mainDoorR', 'noseDoorL', 'spoilerInR', 'spoilerOutL', 'stabR', 'mainWheelR', 'fanL', 'cockpitDoor']) {
      const i = idx(n), p = model.parts[i];
      const parentM = p.parent >= 0 ? out[p.parent] : null;
      const a = mPoint(out[i], p.pivot[0], p.pivot[1], p.pivot[2]);
      const b = parentM ? mPoint(parentM, p.pivot[0], p.pivot[1], p.pivot[2]) : p.pivot;
      expect(dist(a, b), n).toBeLessThan(1e-9);
    }
  });

  it('controls, high lift, gear and doors move in the conventional sense', () => {
    const out = mats();
    const at = (n: string, s: AnimContext, pt: V3) => { evaluateParts(model.parts, s, out); return mPoint(out[idx(n)], pt[0], pt[1], pt[2]); };
    const p = model.parts;
    const ailTE: V3 = [14.5, 0, 0];
    {
      const h = p[idx('aileronR')];
      const te: V3 = [h.pivot[0], h.pivot[1], h.pivot[2] + 0.6];
      void ailTE;
      expect(at('aileronR', ctx({ aileronRight: 0.3 }), te)[1]).toBeLessThan(te[1]);
    }
    {
      const h = p[idx('elevatorR')];
      const te: V3 = [h.pivot[0], h.pivot[1], h.pivot[2] + 0.6];
      expect(at('elevatorR', ctx({ elevator: 0.3 }), te)[1]).toBeGreaterThan(te[1]);
      const hl = p[idx('elevatorL')];
      const tl: V3 = [hl.pivot[0], hl.pivot[1], hl.pivot[2] + 0.6];
      expect(at('elevatorL', ctx({ elevator: 0.3 }), tl)[1]).toBeGreaterThan(tl[1]);
    }
    {
      const h = p[idx('rudder')];
      const te: V3 = [0, h.pivot[1], h.pivot[2] + 0.8];
      expect(at('rudder', ctx({ rudder: 0.3 }), te)[0]).toBeGreaterThan(0);
    }
    // flaps FULL: trailing edge moves aft and down
    for (const n of ['flapInR', 'flapOutL']) {
      const h = p[idx(n)];
      const te: V3 = [h.pivot[0], h.pivot[1], h.pivot[2] + 1.0];
      const q = at(n, ctx({ flaps: 1 }), te);
      expect(q[2], n).toBeGreaterThan(te[2] + 0.3);
      expect(q[1], n).toBeLessThan(te[1] - 0.3);
      // CONF 0 → no motion
      expect(dist(at(n, ctx({ flaps: 0 }), te), te)).toBeLessThan(1e-9);
    }
    // slats: leading edge forward/down
    {
      const h = p[idx('slatOutR')];
      const q = at('slatOutR', ctx({ flaps: 1 }), [h.pivot[0], h.pivot[1], h.pivot[2] - 0.3]);
      expect(q[2]).toBeLessThan(h.pivot[2] - 0.3);
      expect(q[1]).toBeLessThan(h.pivot[1]);
    }
    // spoilers rise with speed brake
    for (const n of ['spoilerInR', 'spoilerOutL']) {
      const h = p[idx(n)];
      const te: V3 = [h.pivot[0], h.pivot[1], h.pivot[2] + 0.5];
      expect(at(n, ctx({ speedBrake: 1 }), te)[1], n).toBeGreaterThan(te[1] + 0.2);
    }
    // gear up: wheels end up inside the fuselage / wing contour
    const wc = A320_GEOMETRY.wheels[2];
    expect(at('mainWheelR', ctx({ gear: 0 }), [wc[0], wc[1] + MAINR, wc[2]])[1]).toBeGreaterThan(-2.3);
    const nc = A320_GEOMETRY.wheels[0];
    const nw = at('noseWheel', ctx({ gear: 0 }), [nc[0], nc[1] + 0.38, nc[2]]);
    expect(nw[1]).toBeGreaterThan(-2.2);
    expect(nw[2]).toBeLessThan(nc[2]); // forward retraction
    // door 1L opens outward and forward with doorOpen
    {
      const c: V3 = [-1.95, FLOOR + 0.9, A320_GEOMETRY.door1L[2]];
      const q = at('door1L', ctx({}, { doorOpen: 1 }), c);
      expect(q[0]).toBeLessThan(-2.0);
      expect(q[2]).toBeLessThan(c[2] - 0.5);
      expect(dist(at('door1L', ctx(), c), c)).toBeLessThan(1e-9);
    }
  });

  it('walk surfaces: inside the shell, connected from door 1L to the aft galley and the flight deck', () => {
    const S = model.walk.surfaces;
    for (const w of S) {
      const [a, b, , d] = w.corners;
      const n = [(b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]), (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]), (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0])];
      expect(n[1], w.name).toBeGreaterThan(0);
    }
    const cabin = S.filter((s) => /cabin|floor/i.test(s.name));
    expect(cabin.length).toBeGreaterThan(5);
    // every cabin quad corner lies inside the fuselage cross-section at floor height
    for (const s of cabin) for (const c of s.corners) {
      if (Math.abs(c[1] - FLOOR) > 0.05) continue;
      expect(Math.abs(c[0]), `${s.name} ${c}`).toBeLessThan(halfWidthAt(c[2], FLOOR + 0.05) + 0.02);
    }
    const heightAt = (x: number, z: number) => {
      let best: number | null = null;
      for (const s of S) { const h = surfaceHeightAt(s as WalkSurface, x, z); if (h !== null && (best === null || Math.abs(h - FLOOR) < Math.abs(best - FLOOR))) best = h; }
      return best;
    };
    // walk along the aisle from the flight deck to the aft galley in 5 cm steps
    for (let z = FLIGHT_DECK.pedestal.z[1] + 0.1; z < 15.3; z += 0.05) {
      const h = heightAt(0, z);
      expect(h, `aisle z=${z.toFixed(2)}`).not.toBeNull();
      expect(Math.abs(h! - FLOOR), `aisle z=${z.toFixed(2)}`).toBeLessThan(0.02);
    }
    // from the aisle to door 1L sill
    const d1 = A320_GEOMETRY.door1L;
    for (let x = 0; x > d1[0]; x -= 0.05) expect(heightAt(x, d1[2]), `door1 x=${x.toFixed(2)}`).not.toBeNull();
    // stairs reach the ground
    const st = S.find((s) => s.name === 'stairs1L')!;
    expect(Math.min(...st.corners.map((c) => c[1]))).toBeLessThan(A320_GEOMETRY.groundY + 0.4);
    // exits snap to surfaces
    for (const e of model.walk.exits) {
      let near = false;
      for (const s of S) if (surfaceHeightAt(s, e.position[0], e.position[2]) !== null) near = true;
      expect(near, e.name).toBe(true);
    }
  });

  it('seats, lights, livery, registration', () => {
    const seats = model.walk.seats;
    expect(seats[0].name).toBe('captain');
    expect(seats[1].name).toBe('firstOfficer');
    expect(seats.length).toBeGreaterThan(4);
    expect(seats[0].pilotParts.length).toBe(2);
    expect(A320_GEOMETRY.cabin.seats).toBeGreaterThanOrEqual(168);
    expect(ROWS.length).toBeGreaterThanOrEqual(28);
    expect(model.walk.exits.map((e) => e.name)).toEqual(['door1L', 'overwingL', 'overwingR', 'door4L']);
    expect(model.lights.filter((l) => l.type === 'strobe').length).toBe(3);
    expect(model.lights.filter((l) => l.type === 'beacon').length).toBe(2);
    expect(model.livery.decals.length).toBeLessThanOrEqual(16);
    expect(model.livery.stains.length).toBeLessThanOrEqual(MAX_STAINS);
    expect(model.livery.stains.length).toBeGreaterThanOrEqual(6);
    expect(model.livery.occluders?.length ?? 0).toBeGreaterThanOrEqual(5);
    expect(model.livery.occluders!.length).toBeLessThanOrEqual(MAX_OCCLUDERS);
    expect(model.livery.paint.length).toBeLessThanOrEqual(12);
    expect(model.livery.clearcoat).toBeGreaterThan(0.5);
    // packers accept the livery
    expect(packStains(model.livery.stains).count).toBe(model.livery.stains.length);
    expect(packOccluders(model.livery.occluders).count).toBe(model.livery.occluders!.length);
    // the wing-root / gear-bay occluders darken the junctions, not the open fuselage side
    expect(occlusionAt(model.livery.occluders, [1.98, -1.25, -0.6])).toBeLessThan(0.75);
    expect(occlusionAt(model.livery.occluders, [-1.98, -1.25, -0.6])).toBeLessThan(0.75);
    expect(occlusionAt(model.livery.occluders, [1.97, 0.8, -8])).toBeCloseTo(1, 6);
    registerA320();
    expect(getAircraftModel('a320')?.id).toBe('a320');
  });

  it('light colours, sides and directions', () => {
    const L = (n: string) => { const l = model.lights.find((q) => q.name === n); expect(l, n).toBeDefined(); return l!; };
    expect(L('navLeft').color).toEqual(NAV_RED);
    expect(L('navRight').color).toEqual(NAV_GREEN);
    expect(L('navTail').color).toEqual(NAV_WHITE);
    expect(L('navLeft').position[0]).toBeLessThan(-16.5);
    expect(L('navRight').position[0]).toBeGreaterThan(16.5);
    expect(model.parts[L('navLeft').part].name).toBe('wingOuterL');
    expect(model.parts[L('navRight').part].name).toBe('wingOuterR');
    // sectors: left light shines forward-left, right forward-right, tail aft
    expect(L('navLeft').direction![0]).toBeLessThan(-0.5); expect(L('navLeft').direction![2]).toBeLessThan(0);
    expect(L('navRight').direction![0]).toBeGreaterThan(0.5); expect(L('navRight').direction![2]).toBeLessThan(0);
    expect(L('navTail').direction![2]).toBeGreaterThan(0.99);
    expect(L('navTail').position[2]).toBeGreaterThan(A320_GEOMETRY.tailEnd - 0.2);
    for (const l of model.lights.filter((q) => q.type === 'strobe')) expect(l.color, l.name).toEqual(STROBE_WHITE);
    for (const l of model.lights.filter((q) => q.type === 'beacon')) expect(l.color, l.name).toEqual(BEACON_RED);
    expect(L('beaconTop').position[1]).toBeGreaterThan(1.9);
    expect(L('beaconBottom').position[1]).toBeLessThan(-2.1);
  });

  it('fan: spinner rotates with N1, blades fade out at high rpm, fans keep turning the same way', () => {
    const fanL = idx('fanL'), fanR = idx('fanR'), blL = idx('fanBladesL'), blR = idx('fanBladesR');
    expect(model.parts[blL].parent).toBe(fanL);
    expect(model.parts[blR].parent).toBe(fanR);
    const smooth: Record<string, number> = {};
    const c = ctx({ engineN: 0, engineRunning: false, tas: 0 }, { smooth });
    const out = mats();
    evaluateParts(model.parts, c, out);
    expect(model.parts[blR].visibility!(c)).toBeCloseTo(1, 6);
    // spool up to N1 0.8 for 5 s at 60 fps: angle advances smoothly, blades hidden
    const c2 = ctx({ engineN: 0.8, engineRunning: true }, { smooth, dt: 1 / 60 });
    let prev = 0, maxStep = 0;
    for (let i = 0; i < 300; i++) {
      evaluateParts(model.parts, c2, out);
      const a = smooth.a320FanR;
      maxStep = Math.max(maxStep, Math.abs(((a - prev + 3 * Math.PI) % (2 * Math.PI)) - Math.PI));
      prev = a;
    }
    expect(smooth.a320FanRw).toBeGreaterThan(15);
    expect(maxStep).toBeLessThan(0.4); // no visible stepping of the spiral
    expect(model.parts[blR].visibility!(c2)).toBe(0);
    expect(model.parts[blL].visibility!(c2)).toBe(0);
    // both fans rotate in the same sense about −z
    const p: V3 = [5.75 + 0.5, -2.42, -3.4], q: V3 = [-5.75 + 0.5, -2.42, -3.4];
    const a = mPoint(out[fanR], p[0], p[1], p[2]), b = mPoint(out[fanL], q[0], q[1], q[2]);
    expect(a[1] - p[1]).toBeCloseTo(b[1] - q[1], 6);
    expect(Number.isFinite(a[0] + a[1] + a[2])).toBe(true);
  });

  it('flight-deck furniture is a separate part; nose gear steering + compression share one bone', () => {
    const fd = idx('flightDeck');
    expect(model.parts[fd].parent).toBe(idx('fuselageNose'));
    const v = model.lods[0].mesh.vertices;
    let n = 0;
    const bb = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (let i = 0; i < model.lods[0].mesh.vertexCount; i++) {
      if (v[i * 16 + 15] !== fd) continue;
      n++;
      for (let k = 0; k < 3; k++) { bb.min[k] = Math.min(bb.min[k], v[i * 16 + k]); bb.max[k] = Math.max(bb.max[k], v[i * 16 + k]); }
    }
    expect(n).toBeGreaterThan(100);
    expect(bb.min[2]).toBeGreaterThan(-16.0);
    expect(bb.max[2]).toBeLessThan(-13.6);
    // nose wheel: steering turns about the strut, compression lifts it
    const out = mats();
    const nc = A320_GEOMETRY.wheels[0];
    evaluateParts(model.parts, ctx({ steering: 0.5, gearCompression: [1, 0, 0] }), out);
    const w = mPoint(out[idx('noseWheel')], 0.28, nc[1] + 0.38, nc[2]);
    expect(w[1]).toBeCloseTo(nc[1] + 0.38 + A320_GEOMETRY.strutTravel.nose, 6);
    expect(Math.hypot(w[0], w[2] - nc[2])).toBeCloseTo(0.28, 6);
    expect(Math.abs(w[2] - nc[2])).toBeGreaterThan(0.1);
  });

  it('view from the captain eye: windscreen and side windows are open (≥ +20° up ahead), posts are slim', () => {
    const mesh = model.lods[0].mesh, v = mesh.vertices, ix = mesh.indices;
    const skip = new Set(['flightDeck', 'pilotBodyCaptain', 'pilotHeadCaptain', 'pilotBodyFO', 'pilotHeadFO'].map(idx));
    const tris: number[] = [];
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t];
      if (skip.has(v[a * 16 + 15])) continue;
      // only geometry near the flight deck
      if (v[a * 16 + 2] > -12.5) continue;
      tris.push(ix[t], ix[t + 1], ix[t + 2]);
    }
    const hit = (o: V3, d: V3) => {
      let best = Infinity;
      for (let t = 0; t < tris.length; t += 3) {
        const A = tris[t] * 16, B = tris[t + 1] * 16, C = tris[t + 2] * 16;
        const e1 = [v[B] - v[A], v[B + 1] - v[A + 1], v[B + 2] - v[A + 2]], e2 = [v[C] - v[A], v[C + 1] - v[A + 1], v[C + 2] - v[A + 2]];
        const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
        const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
        if (Math.abs(det) < 1e-12) continue;
        const tv = [o[0] - v[A], o[1] - v[A + 1], o[2] - v[A + 2]];
        const uu = (tv[0] * p[0] + tv[1] * p[1] + tv[2] * p[2]) / det;
        if (uu < 0 || uu > 1) continue;
        const q = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]];
        const ww = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
        if (ww < 0 || uu + ww > 1) continue;
        const s = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
        if (s > 1e-4 && s < best) best = s;
      }
      return best;
    };
    const eye: V3 = [-0.53, 0.7, -14.72];
    const dir = (az: number, el: number): V3 => { const a = az * DEG_T, b = el * DEG_T; return [Math.sin(a) * Math.cos(b), Math.sin(b), -Math.cos(a) * Math.cos(b)]; };
    // windscreen straight ahead, from below the glareshield line up to +22°
    for (const el of [-12, 0, 10, 20, 22]) for (const az of [-15, 0, 15]) expect(hit(eye, dir(az, el)), `az ${az} el ${el}`).toBe(Infinity);
    // side windows (sliding window beside the captain) and the centre post is narrow (both windscreens visible at ±3°)
    for (const [az, el] of [[-75, 5], [-90, 0], [-85, 10], [-70, -5], [-45, 5], [-100, 15]]) expect(hit(eye, dir(az, el)), `side az ${az} el ${el}`).toBe(Infinity);
    const toCentre = Math.atan2(0.53, 1.1) / DEG_T;
    for (const da of [-4, 4]) expect(hit(eye, dir(toCentre + da, 8)), `centre post ±${da}`).toBe(Infinity);
    // looking up at +50° hits the roof lining (the overhead area) close above
    expect(hit(eye, dir(0, 60))).toBeLessThan(0.6);
  });
});

const DEG_T = Math.PI / 180;

const MAINR = 0.57;
