import { describe, expect, it } from 'vitest';
import {
  MeshBuilder, loft, superellipse, chineProfile, tubProfile, naca4, naca5, naca6like, airfoilEval, wing, mirrorHinge,
  lathe, cylinder, cone, sphere, capsule, torus, tube, extrudeOutline, plate, wheel, oleo, propeller, spinner, canopy, intakeLip, fillet,
  validateMesh, checkClosed, floatHull, floatStruts, buildFigure, bakeFigure, figureMatrices, SEATED_POSE, FIGURE_JOINTS,
  mHinge, mPoint, earClip, layoutAtlas, packDecals, mirrorDecal, decalNormal, packPaint, paintMask, resampleClosed,
  evaluateParts, hingeAnim, PartList, type AnimContext, type V2, type V3,
} from '../lib';

function expectValid(b: MeshBuilder, opts: { closedChunks?: boolean } = {}) {
  const r = validateMesh(b);
  expect(r.nanValues).toBe(0);
  expect(r.badIndices).toBe(0);
  expect(r.degenerate).toBe(0);
  expect(r.badNormals).toBe(0);
  expect(r.normalDisagreement).toBeLessThan(0.02);
  if (opts.closedChunks !== false) {
    for (const c of b.chunks.filter((c) => c.closed)) {
      const cr = checkClosed(b, c);
      expect({ name: cr.name, open: cr.openEdges, nm: cr.nonManifoldEdges, fl: cr.flippedEdges }).toEqual({ name: c.name, open: 0, nm: 0, fl: 0 });
      expect(cr.volume).toBeGreaterThan(0);
    }
  }
  return r;
}

describe('MeshBuilder', () => {
  it('transforms, mirrors with winding fix and bounds', () => {
    const b = new MeshBuilder();
    b.translate(1, 0, 0);
    cylinder(b, [0, 0, 0], [0, 1, 0], 0.2);
    const v0 = b.signedVolume();
    b.mirrorX({ partMap: { 0: 3 } });
    expect(b.signedVolume()).toBeCloseTo(2 * v0, 6);
    const bb = b.bounds();
    expect(bb.min[0]).toBeCloseTo(-1.2, 5);
    expect(bb.max[0]).toBeCloseTo(1.2, 5);
    expect(b.part.includes(3)).toBe(true);
    expectValid(b);
  });
  it('mirrored transform keeps outward winding', () => {
    const b = new MeshBuilder();
    b.scale(-1, 1, 1);
    sphere(b, [0.5, 0, 0], 0.3);
    expect(b.signedVolume()).toBeGreaterThan(0);
    expectValid(b);
  });
  it('build outputs interleaved data', () => {
    const b = new MeshBuilder();
    sphere(b, [0, 0, 0], 1, 16);
    const md = b.build();
    expect(md.vertices.length).toBe(md.vertexCount * 16);
    expect(Math.max(...md.indices)).toBeLessThan(md.vertexCount);
    expect(md.bounds.max[1]).toBeCloseTo(1, 3);
  });
  it('flat shading', () => {
    const b = new MeshBuilder();
    extrudeOutline(b, [[0, 0], [1, 0], [1, 1], [0, 1]], 0.2);
    b.flatShade();
    expectValid(b);
  });
});

describe('profiles + loft', () => {
  it('superellipse starts at the top centre, CCW', () => {
    const p = superellipse({ width: 2, heightTop: 1, heightBottom: 0.5, nTop: 2.5, nBottom: 2, n: 40 });
    expect(p.length).toBe(40);
    expect(p[0][0]).toBeCloseTo(0, 6);
    expect(p[0][1]).toBeCloseTo(1, 6);
    expect(p[1][0]).toBeLessThan(0);
    const q = resampleClosed(p, 40);
    expect(q[0][1]).toBeCloseTo(1, 6);
  });
  it('closed loft with caps is watertight and dimensioned', () => {
    const b = new MeshBuilder();
    const st = [-2, -1, 0, 1, 2].map((z, i) => ({ z, profile: superellipse({ width: 1 + 0.1 * i, height: 0.8, n: 32 }) }));
    const res = loft(b, st, { start: { type: 'point', length: 0.5 }, end: { type: 'round', length: 0.3 } });
    expectValid(b);
    const bb = b.bounds();
    expect(bb.min[2]).toBeCloseTo(-2.5, 5);
    expect(bb.max[2]).toBeCloseTo(2.3, 5);
    expect(res.halfWidthAt(0, 0)).toBeCloseTo(0.6, 2);
    expect(res.topAt(0)).toBeCloseTo(0.4, 2);
  });
  it('loft cuts produce separate closed pieces per part', () => {
    const b = new MeshBuilder();
    const st = [0, 1, 2, 3].map((z) => ({ z, profile: chineProfile({ width: 1, height: 0.7, chineExtent: 0.1, n: 40 }) }));
    loft(b, st, { cuts: [{ z: 1.5, part: 2 }], start: { type: 'flat' }, end: { type: 'flat' } });
    expect(b.chunks.filter((c) => c.closed).length).toBe(2);
    expect(new Set(b.part)).toEqual(new Set([0, 2]));
    expectValid(b);
  });
  it('tub profile loft and open loft', () => {
    const b = new MeshBuilder();
    loft(b, [0, 1, 2].map((z) => ({ z, profile: tubProfile({ width: 1, height: 1, tubHalfWidth: 0.35, floorY: 0, depth: z / 2, n: 64 }) })));
    expectValid(b);
  });
});

describe('airfoils + wing', () => {
  it('NACA generators', () => {
    const a = naca4('2412');
    expect(Math.max(...a.yUpper.map((y, i) => y - a.yLower[i]))).toBeCloseTo(0.12, 2);
    const c = naca5('23015');
    expect(c.yUpper[c.yUpper.length - 1]).toBeCloseTo(c.yLower[c.yLower.length - 1], 9);
    const l = naca6like({ thickness: 0.15, maxThicknessAt: 0.4, camber: 0.02 });
    const e = airfoilEval(l, 0.4);
    expect(e.yu - e.yl).toBeCloseTo(0.15, 2);
  });
  it('wing with surfaces, breaks and round tip', () => {
    const b = new MeshBuilder();
    const w = wing(b, {
      root: [0.3, 0, -1], rootChord: 2, tipChord: 1, span: 4, sweepLE: 12, dihedral: 5, twist: -2, airfoilRoot: '23015', airfoilTip: '23012',
      tipShape: 'round', tipLength: 0.15, sections: 6, chordPoints: 20,
      surfaces: [{ name: 'flap', kind: 'flap', spanStart: 0.05, spanEnd: 0.5, chord: 0.28, part: 2 },
        { name: 'ail', kind: 'aileron', spanStart: 0.55, spanEnd: 0.95, chord: 0.25, part: 3 },
        { name: 'tab', kind: 'tab', spanStart: 0.7, spanEnd: 0.8, chord: 0.08, part: 4 },
        { name: 'slat', kind: 'slat', spanStart: 0.6, spanEnd: 0.9, chord: 0.15, part: 5 }],
      breaks: [{ span: 0.52, part: 1 }],
    });
    expectValid(b);
    expect(w.surfaces.length).toBe(4);
    const ail = w.surfaces.find((s) => s.name === 'ail')!;
    expect(ail.axis[0]).toBeGreaterThan(0.9);
    // hinge keeps its pivot fixed and positive rotation moves the TE down
    const m = mHinge(new Float64Array(16), ail.pivot, ail.axis, 0.3);
    const p = mPoint(m, ail.pivot[0], ail.pivot[1], ail.pivot[2]);
    expect(Math.hypot(p[0] - ail.pivot[0], p[1] - ail.pivot[1], p[2] - ail.pivot[2])).toBeLessThan(1e-9);
    const te = w.point(0.75, 1);
    expect(mPoint(m, te[0], te[1], te[2])[1]).toBeLessThan(te[1]);
    const left = mirrorHinge(ail, 7);
    const ml = mHinge(new Float64Array(16), left.pivot, left.axis, 0.3);
    const tel: V3 = [-te[0], te[1], te[2]];
    expect(mPoint(ml, tel[0], tel[1], tel[2])[1]).toBeCloseTo(mPoint(m, te[0], te[1], te[2])[1], 9);
    const bb = b.bounds();
    expect(bb.max[0]).toBeGreaterThan(0.3 + 4 * Math.cos(5 * Math.PI / 180));
  });
  it('vertical fin with rudder (dihedral 90)', () => {
    const b = new MeshBuilder();
    const f = wing(b, { root: [0, 0, 0], rootChord: 1.5, tipChord: 0.8, span: 1.7, sweepLE: 35, dihedral: 90, airfoilRoot: '0010', sections: 4, chordPoints: 16, surfaces: [{ name: 'rudder', kind: 'rudder', spanStart: 0, spanEnd: 1, chord: 0.35, part: 1 }] });
    expectValid(b);
    expect(b.bounds().max[1]).toBeCloseTo(1.7, 1);
    expect(f.surfaces[0].axis[1]).toBeGreaterThan(0.7);
  });
});

describe('primitives', () => {
  it('all closed primitives are watertight', () => {
    const b = new MeshBuilder();
    cylinder(b, [0, 0, 0], [0, 0, 1], 0.1);
    cone(b, [1, 0, 0], [1, 1, 0], 0.2);
    sphere(b, [2, 0, 0], [0.3, 0.2, 0.4]);
    capsule(b, [3, 0, 0], [3, 1, 0], 0.1);
    torus(b, [4, 0, 0], [0, 1, 0], 0.4, 0.1);
    tube(b, [[5, 0, 0], [5, 0.5, 0.2], [5.2, 1, 0.5]], [0.05, 0.06, 0.04], { caps: 'round' });
    tube(b, [[6, 0, 0], [6, 1, 0]], 1, { section: [[-0.1, -0.02], [0.1, -0.02], [0.1, 0.02], [-0.1, 0.02]] });
    extrudeOutline(b, [[0, 0], [1, 0], [1, 0.3], [0.5, 0.2], [0, 0.6]], 0.05, { bevel: 0.01 });
    plate(b, [[0, 0, 2], [1, 0, 2], [1, 1, 2], [0, 1, 2]], 0.02);
    lathe(b, [[0, 0], [0.2, 0.1], [0.25, 0.5], [0, 0.7]]);
    b.push().translate(8, 0, 0); wheel(b, { radius: 0.3, width: 0.15 }); b.pop();
    b.push().translate(9, 0, 0); spinner(b, 0.3, 0.6); b.pop();
    b.push().translate(10, 0, 0); propeller(b, { blades: 5, radius: 1.2, rootRadius: 0.2, chord: (t) => 0.18 - 0.08 * t, pitch: (t) => 50 - 30 * t, sweep: (t) => 0.2 * t * t, thickness: (t) => 0.2 - 0.14 * t, bladeParts: [1, 2, 3, 4, 5] }); b.pop();
    oleo(b, { top: [11, 0, 0], bottom: [11, -0.8, 0], rOuter: 0.05, rInner: 0.035, travel: 0.15, upperPart: 6, lowerPart: 7 });
    expectValid(b);
    expect(b.chunks.filter((c) => c.closed).length).toBeGreaterThan(20);
  });
  it('open surfaces: canopy, intake, fillet', () => {
    const b = new MeshBuilder(), g = new MeshBuilder();
    const res = canopy(b, g, { stations: [{ z: -2, halfWidth: 0.4, sillY: 0.6, height: 0.05 }, { z: -1.5, halfWidth: 0.45, sillY: 0.6, height: 0.5 }, { z: 0, halfWidth: 0.45, sillY: 0.6, height: 0.55 }, { z: 1, halfWidth: 0.4, sillY: 0.62, height: 0.1 }], frames: [{ z: -1.5, width: 0.05, thickness: 0.03 }], rails: { width: 0.04, thickness: 0.03 } });
    expect(res.topAt(0)).toBeCloseTo(1.15, 2);
    expectValid(g);
    // glass normals face up at the top
    const top = g.pos.findIndex((_, i) => i % 3 === 1 && g.pos[i] > 1.14);
    expect(g.nrm[top]).toBeGreaterThan(0.5);
    expectValid(b);
    const c = new MeshBuilder();
    intakeLip(c, { width: 0.4, height: 0.25, lip: 0.03, depth: 0.5 });
    fillet(c, { path: [[0.5, 0, 0], [0.5, 0, 1], [0.5, 0, 2]], dirA: [0, 1, 0], dirB: [1, 0, 0], radius: [0.02, 0.1, 0.02] });
    expectValid(c);
  });
  it('earClip triangulates concave polygons', () => {
    const p: V2[] = [[0, 0], [2, 0], [2, 2], [1, 1], [0, 2]];
    expect(earClip(p).length).toBe(3);
  });
});

describe('floats + figure', () => {
  it('float hull is closed, stepped and sized', () => {
    const b = new MeshBuilder();
    const f = floatHull(b, { length: 6, beam: 0.8, depth: 0.6, waterRudder: true, rudderPart: 2 });
    floatStruts(b, [[[0, 0, 1.5], [0, 1, 1.4]], [[-1, 0.2, 2], [1, 0.2, 2]]]);
    expectValid(b);
    const bb = b.bounds();
    expect(bb.max[2] - bb.min[2]).toBeGreaterThan(5.8);
    expect(f.keelY(f.stepZ / 6 + 0.01)).toBeGreaterThan(f.keelY(f.stepZ / 6 - 0.01));
    expect(f.chineY(0.5)).toBeGreaterThan(f.keelY(0.5));
  });
  it('figure builds per joint parts and poses', () => {
    const b = new MeshBuilder();
    const rig = buildFigure(b, { partBase: 10 });
    expect(rig.parts.length).toBe(FIGURE_JOINTS.length);
    expectValid(b);
    const bb = b.bounds();
    expect(bb.max[1] - bb.min[1]).toBeGreaterThan(1.7);
    expect(bb.max[1] - bb.min[1]).toBeLessThan(1.9);
    const mats = figureMatrices(SEATED_POSE);
    expect(mats.length).toBe(FIGURE_JOINTS.length);
    const c = new MeshBuilder();
    const { headPivot } = bakeFigure(c, SEATED_POSE, { bodyPart: 1, headPart: 2 });
    expect(headPivot[1]).toBeGreaterThan(0.4);
    expectValid(c);
  });
});

describe('livery + parts', () => {
  it('atlas layout, decals and paint', () => {
    const lay = layoutAtlas([{ key: 'a', kind: 'swissRoundel', width: 128, height: 128 }, { key: 'b', kind: 'text', width: 300, height: 80, text: 'A-107', color: '#fff' }]);
    expect(lay.uv.a[2]).toBeGreaterThan(lay.uv.a[0]);
    const d = { source: 'b', center: [0.5, 0, 2] as V3, right: [0, 0, -1] as V3, up: [0, 1, 0] as V3, width: 0.6, height: 0.2 };
    expect(decalNormal(d)[0]).toBeCloseTo(1, 9);
    expect(decalNormal(mirrorDecal(d))[0]).toBeCloseTo(-1, 9);
    expect(packDecals([d, mirrorDecal(d)], lay).count).toBe(2);
    const r = { group: 1, color: [1, 0, 0] as [number, number, number], shape: { type: 'above' as const, curve: [0, 0, 0, 0] as [number, number, number, number] } };
    expect(paintMask(r, [0, 1, 0])).toBe(1);
    expect(packPaint([r]).count).toBe(1);
  });
  it('hinge animation keeps the pivot fixed through the hierarchy', () => {
    const pl = new PartList();
    const a = pl.add({ name: 'a', pivot: [1, 2, 3], axis: [0, 1, 0], animate: hingeAnim(() => 0.7) });
    pl.add({ name: 'b', parent: a, pivot: [1, 1, 4], axis: [1, 0, 0], animate: hingeAnim(() => -0.4) });
    const out = pl.parts.map(() => new Float64Array(16));
    evaluateParts(pl.parts, { smooth: {} } as unknown as AnimContext, out);
    const p = mPoint(out[a], 1, 2, 3);
    expect(p[0]).toBeCloseTo(1, 9); expect(p[2]).toBeCloseTo(3, 9);
  });
});
