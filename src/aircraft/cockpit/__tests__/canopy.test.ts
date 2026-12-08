// Cockpit geometry must stay behind the exterior canopy / windshield glass as seen from the eye: a cockpit vertex
// whose line of sight from the design eye crosses the exterior glass pokes out through the canopy (e.g. glare-shield
// corners). Checked against the real exterior LOD0 glass mesh (rest pose), not just the analytic contains().
import { describe, expect, it } from 'vitest';
import { VERTEX_FLOATS, type MeshData } from '../../lib/meshBuilder';
import type { AircraftModel } from '../../lib/model';
import { buildA320 } from '../../models/a320';
import { buildC172, buildC172F } from '../../models/c172';
import { buildFA18 } from '../../models/fa18';
import { buildPC21 } from '../../models/pc21';
import { buildCockpit } from '../system';

const EXTERIOR: Record<string, () => AircraftModel> = { pc21: buildPC21, c172: buildC172, c172f: buildC172F, fa18: () => buildFA18(), a320: buildA320 };

interface Tri { a: number[]; e1: number[]; e2: number[]; min: number[]; max: number[] }

function glassTris(m: AircraftModel, hidden: string[]): Tri[] {
  const g = m.lods[0].glass as MeshData;
  const hide = new Set<number>();
  m.parts.forEach((p, i) => { if (hidden.includes(p.name) || hide.has(p.parent)) hide.add(i); });
  const v = g.vertices, out: Tri[] = [];
  const P = (i: number) => [v[i * VERTEX_FLOATS], v[i * VERTEX_FLOATS + 1], v[i * VERTEX_FLOATS + 2]];
  for (let t = 0; t < g.indices.length; t += 3) {
    const ia = g.indices[t], ib = g.indices[t + 1], ic = g.indices[t + 2];
    if (hide.has(v[ia * VERTEX_FLOATS + 15])) continue;
    const a = P(ia), b = P(ib), c = P(ic);
    out.push({ a, e1: [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2: [c[0] - a[0], c[1] - a[1], c[2] - a[2]], min: [0, 1, 2].map((k) => Math.min(a[k], b[k], c[k])), max: [0, 1, 2].map((k) => Math.max(a[k], b[k], c[k])) });
  }
  return out;
}

/** Segment o → o + d (t in 0..1) against a triangle: parameter t or −1. */
function segTri(o: number[], d: number[], T: Tri) {
  const { a, e1, e2 } = T;
  const px = d[1] * e2[2] - d[2] * e2[1], py = d[2] * e2[0] - d[0] * e2[2], pz = d[0] * e2[1] - d[1] * e2[0];
  const det = e1[0] * px + e1[1] * py + e1[2] * pz;
  if (Math.abs(det) < 1e-14) return -1;
  const inv = 1 / det;
  const tx = o[0] - a[0], ty = o[1] - a[1], tz = o[2] - a[2];
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return -1;
  const qx = ty * e1[2] - tz * e1[1], qy = tz * e1[0] - tx * e1[2], qz = tx * e1[1] - ty * e1[0];
  const w = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (w < 0 || u + w > 1) return -1;
  return (e2[0] * qx + e2[1] * qy + e2[2] * qz) * inv;
}

describe.each(Object.keys(EXTERIOR))('cockpit %s vs exterior glass', (id) => {
  it('no cockpit vertex is seen through (i.e. lies outside) the exterior canopy / windshield', () => {
    const def = buildCockpit(id)!;
    const ext = EXTERIOR[id]();
    const tris = glassTris(ext, def.hideExteriorParts);
    expect(tris.length).toBeGreaterThan(0);
    const eye = def.eye;
    // sanity: a point 3 m ahead (slightly up) is seen through the windshield
    const ahead = [0, 0.15, -3];
    expect(tris.some((T) => { const t = segTri(eye, ahead, T); return t > 0 && t < 1; })).toBe(true);
    const bad: string[] = [];
    for (const mesh of [def.full.build(), def.low.build()]) {
      const v = mesh.vertices;
      for (let i = 0; i < mesh.vertexCount && bad.length < 12; i++) {
        const p = [v[i * VERTEX_FLOATS], v[i * VERTEX_FLOATS + 1], v[i * VERTEX_FLOATS + 2]];
        const d = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
        const lo = [0, 1, 2].map((k) => Math.min(eye[k], p[k])), hi = [0, 1, 2].map((k) => Math.max(eye[k], p[k]));
        for (const T of tris) {
          if (T.max[0] < lo[0] || T.min[0] > hi[0] || T.max[1] < lo[1] || T.min[1] > hi[1] || T.max[2] < lo[2] || T.min[2] > hi[2]) continue;
          const t = segTri(eye, d, T);
          // allow 3 mm of contact (frames/seals touching the inner glass surface)
          const L = Math.hypot(d[0], d[1], d[2]);
          if (t > 0 && t < 1 - 0.003 / Math.max(L, 1e-6)) { bad.push(p.map((x) => x.toFixed(3)).join(',') + ` (t=${t.toFixed(3)})`); break; }
        }
      }
    }
    expect(bad).toEqual([]);
  }, 60_000);
});
