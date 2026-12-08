import { describe, expect, it } from 'vitest';
import { AIRPORTS, getAirport } from '../data';
import { DECAL_FLOATS, INST_FLOATS, PAVE_FLOATS, buildAirportGeo, type InstKind } from '../buildGeo';
import { getLayout } from '../layout';
import { buildAirportLights, LIGHT_FLOATS } from '../lights';
import {
  TEMPLATE_FLOATS, buildAirlinerTemplate, buildBoxTemplate, buildCylinderTemplate, buildLightTemplate, buildPrismTemplate,
  type TemplateMesh,
} from '../templates';
import { RunwayFrame, pathLength, resamplePath, smoothPath, headingOf, dirOfHeading, type P2 } from '../geom';
import { PAVE_FS, DECAL_FS, PAVE_VS, DECAL_VS, GLYPH_LIB } from '../surfaceShaders';
import { PLANE_FS, STRUCT_FS, STRUCT_SHADOW_VS, STRUCT_VS } from '../structShaders';

const flat = (ap: { elevation: number }) => (_x: number, _z: number) => ap.elevation + 0.0;

describe('airport geometry', () => {
  it('builds valid pavement / decal / instance buffers for every airport', () => {
    for (const ap of AIRPORTS) {
      const geo = buildAirportGeo(ap, getLayout(ap), flat(ap));
      const nv = geo.pave.vertices.length / PAVE_FLOATS;
      expect(Number.isInteger(nv), ap.icao).toBe(true);
      for (const i of geo.pave.indices) expect(i).toBeLessThan(nv);
      for (const v of geo.pave.vertices) expect(Number.isFinite(v)).toBe(true);
      const nd = geo.decals.vertices.length / DECAL_FLOATS;
      for (const i of geo.decals.indices) expect(i).toBeLessThan(nd);
      for (const k of Object.keys(geo.inst) as InstKind[]) {
        expect(geo.inst[k].length % INST_FLOATS).toBe(0);
        for (const v of geo.inst[k]) expect(Number.isFinite(v)).toBe(true);
      }
      // relative positions stay small (float32 friendly)
      for (let i = 0; i < nv; i++) expect(Math.abs(geo.pave.vertices[i * PAVE_FLOATS])).toBeLessThan(6000);
      const hard = ap.runways.some((r) => r.surface !== 'grass');
      if (hard) expect(geo.pave.count, ap.icao).toBeGreaterThan(0);
    }
  });

  it('LSZH has aprons, runway paint decals and instances of every kind', () => {
    const ap = getAirport('LSZH')!;
    const geo = buildAirportGeo(ap, getLayout(ap), flat(ap));
    expect(geo.pave.count).toBeGreaterThan(600);
    expect(geo.decals.count).toBeGreaterThan(100);
    expect(geo.instCount.box).toBeGreaterThan(60);
    expect(geo.instCount.prism).toBe(2);
    expect(geo.instCount.cyl).toBe(6);
    expect(geo.instCount.airliner).toBeGreaterThan(15);
  });

  it('the runway strip follows the sampled terrain', () => {
    const ap = getAirport('LSZH')!;
    const geo = buildAirportGeo(ap, getLayout(ap), (x, z) => ap.elevation + 0.001 * (x - ap.position[0]));
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < geo.pave.vertices.length / PAVE_FLOATS; i++) { const y = geo.pave.vertices[i * PAVE_FLOATS + 1]; min = Math.min(min, y); max = Math.max(max, y); }
    expect(max - min).toBeGreaterThan(1);
  });

  it('taxiway lights exist at lighted airports and are finite', () => {
    const ap = getAirport('LSZH')!;
    const withTaxi = buildAirportLights(ap, (_x, _z) => null);
    const noTaxi = buildAirportLights(ap, (_x, _z) => null, { ...getLayout(ap), taxiways: [], masts: [], structs: [] });
    expect(withTaxi.count).toBeGreaterThan(noTaxi.count + 200);
    for (const v of withTaxi.data) expect(Number.isFinite(v)).toBe(true);
    expect(withTaxi.data.length).toBe(withTaxi.count * LIGHT_FLOATS);
    // green centreline + blue edge colours present
    let green = 0, blue = 0;
    for (let i = 0; i < withTaxi.count; i++) {
      const r = withTaxi.data[i * LIGHT_FLOATS + 4], g = withTaxi.data[i * LIGHT_FLOATS + 5], b = withTaxi.data[i * LIGHT_FLOATS + 6];
      if (g > 0.9 && r < 0.1 && b < 0.3 && withTaxi.data[i * LIGHT_FLOATS + 7] === 170) green++;
      if (b > 0.9 && r < 0.1 && withTaxi.data[i * LIGHT_FLOATS + 7] === 130) blue++;
    }
    expect(green).toBeGreaterThan(100);
    expect(blue).toBeGreaterThan(100);
  });
});

function checkTemplate(t: TemplateMesh, name: string, outward: boolean) {
  const nv = t.vertexCount;
  expect(t.vertices.length).toBe(nv * TEMPLATE_FLOATS);
  expect(t.indices.length % 3).toBe(0);
  for (const i of t.indices) expect(i).toBeLessThan(nv);
  let c = [0, 0, 0];
  for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) c[k] += t.vertices[i * TEMPLATE_FLOATS + k] / nv;
  for (let i = 0; i < nv; i++) expect(Math.hypot(t.vertices[i * 8 + 3], t.vertices[i * 8 + 4], t.vertices[i * 8 + 5]), `${name} normal`).toBeCloseTo(1, 3);
  // triangle winding agrees with the stored normal (back-face culling is on)
  let bad = 0;
  for (let i = 0; i < t.indices.length; i += 3) {
    const a = t.indices[i], b = t.indices[i + 1], d = t.indices[i + 2];
    const P = (v: number, k: number) => t.vertices[v * 8 + k];
    const e1 = [P(b, 0) - P(a, 0), P(b, 1) - P(a, 1), P(b, 2) - P(a, 2)], e2 = [P(d, 0) - P(a, 0), P(d, 1) - P(a, 1), P(d, 2) - P(a, 2)];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const l = Math.hypot(n[0], n[1], n[2]);
    if (l < 1e-12) continue;
    const dotN = (n[0] * P(a, 3) + n[1] * P(a, 4) + n[2] * P(a, 5)) / l;
    if (dotN < 0.3) bad++;
  }
  expect(bad, `${name} winding`).toBe(0);
  void outward;
}

describe('template meshes', () => {
  it('have consistent normals / winding', () => {
    checkTemplate(buildBoxTemplate(), 'box', true);
    checkTemplate(buildPrismTemplate(), 'prism', true);
    checkTemplate(buildCylinderTemplate(), 'cyl', true);
    checkTemplate(buildAirlinerTemplate(), 'airliner', true);
    checkTemplate(buildLightTemplate(), 'light', true);
  });
  it('box is a unit box standing on y = 0; airliner is ~1 long and ~0.95 wide', () => {
    const b = buildBoxTemplate();
    let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < b.vertexCount; i++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], b.vertices[i * 8 + k]); mx[k] = Math.max(mx[k], b.vertices[i * 8 + k]); }
    expect(mn).toEqual([-0.5, 0, -0.5]);
    expect(mx).toEqual([0.5, 1, 0.5]);
    const a = buildAirlinerTemplate();
    mn = [Infinity, Infinity, Infinity]; mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < a.vertexCount; i++) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], a.vertices[i * 8 + k]); mx[k] = Math.max(mx[k], a.vertices[i * 8 + k]); }
    expect(mx[2] - mn[2]).toBeGreaterThan(0.98);
    expect(mx[0] - mn[0]).toBeGreaterThan(0.9);
    expect(mn[1]).toBeGreaterThanOrEqual(-0.001);
    expect(a.vertexCount).toBeLessThan(65536);
  });
});

describe('geometry helpers', () => {
  it('RunwayFrame at/to are inverse and left is to the left', () => {
    const rw = getAirport('LSZH')!.runways[1];
    const fr = new RunwayFrame(rw);
    const p = fr.at(500, 40);
    const [s, l] = fr.to(p[0], p[1]);
    expect(s).toBeCloseTo(500, 3);
    expect(l).toBeCloseTo(40, 3);
    // heading 10/28: left of an east-pointing runway is north (-z)
    expect(fr.at(0, 10)[1]).toBeLessThan(fr.at(0, 0)[1]);
  });
  it('smoothPath rounds corners without changing the end points and keeps the length close', () => {
    const pts: P2[] = [[0, 0], [200, 0], [200, 200]];
    const sm = smoothPath(pts, 40);
    expect(sm[0]).toEqual([0, 0]);
    expect(sm[sm.length - 1]).toEqual([200, 200]);
    expect(sm.length).toBeGreaterThan(5);
    const len = pathLength(sm);
    expect(len).toBeLessThan(400);
    expect(len).toBeGreaterThan(380);
    // no point cuts the original corner
    for (const p of sm) expect(Math.hypot(p[0] - 200, p[1] - 0)).toBeGreaterThan(5);
    const r = resamplePath(sm, 10);
    for (let i = 1; i < r.p.length; i++) expect(Math.hypot(r.p[i][0] - r.p[i - 1][0], r.p[i][1] - r.p[i - 1][1])).toBeLessThan(10.001);
  });
  it('headingOf / dirOfHeading are inverse', () => {
    for (const h of [0, 1, 2, 3, 5]) { const d = dirOfHeading(h); expect(headingOf(d[0], d[1])).toBeCloseTo(h, 6); }
  });
});

describe('GLSL sources', () => {
  const reserved = ['patch', 'sample', 'filter', 'input', 'output', 'common', 'partition', 'active', 'asm', 'class', 'union', 'enum', 'typedef', 'template', 'this', 'resource', 'goto', 'inline', 'noinline', 'public', 'static', 'extern', 'external', 'interface', 'long', 'short', 'half', 'fixed', 'unsigned', 'superp', 'namespace', 'using', 'sizeof', 'cast', 'volatile', 'smooth', 'flat', 'shared', 'buffer'];
  const sources: Record<string, string> = { PAVE_VS, PAVE_FS, DECAL_VS, DECAL_FS, GLYPH_LIB, STRUCT_VS, STRUCT_FS, PLANE_FS, STRUCT_SHADOW_VS };
  it('use no reserved words as identifiers and have balanced braces', () => {
    for (const [name, src] of Object.entries(sources)) {
      const code = src.replace(/\/\/.*$/gm, '');
      for (const w of reserved) {
        // declarations like "float patch", "vec3 sample", "int filter" or a function parameter of that name
        const re = new RegExp(`\\b(float|int|bool|vec[234]|mat[234]|uint)\\s+${w}\\b`);
        expect(re.test(code), `${name}: ${w}`).toBe(false);
      }
      const o = (code.match(/\{/g) ?? []).length, c = (code.match(/\}/g) ?? []).length;
      expect(o, name).toBe(c);
      const po = (code.match(/\(/g) ?? []).length, pc = (code.match(/\)/g) ?? []).length;
      expect(po, name).toBe(pc);
    }
  });
});
