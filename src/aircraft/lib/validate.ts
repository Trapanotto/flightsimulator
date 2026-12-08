// Mesh validation helpers (used by unit tests; handy when authoring new aircraft).
import type { Chunk, MeshBuilder } from './meshBuilder';

export interface MeshReport {
  vertices: number;
  triangles: number;
  nanValues: number;
  badIndices: number;
  /** Triangles with area below the tolerance. */
  degenerate: number;
  /** Fraction of triangles whose winding disagrees with their averaged vertex normals. */
  normalDisagreement: number;
  /** Non-unit normals. */
  badNormals: number;
}

export function validateMesh(b: MeshBuilder, areaTol = 1e-10): MeshReport {
  const r: MeshReport = { vertices: b.vertexCount, triangles: b.triangleCount, nanValues: 0, badIndices: 0, degenerate: 0, normalDisagreement: 0, badNormals: 0 };
  for (const a of [b.pos, b.nrm, b.uv, b.col, b.mat, b.part]) for (const x of a) if (!Number.isFinite(x)) r.nanValues++;
  for (let i = 0; i < b.vertexCount; i++) if (Math.abs(Math.hypot(b.nrm[i * 3], b.nrm[i * 3 + 1], b.nrm[i * 3 + 2]) - 1) > 1e-3) r.badNormals++;
  let disagree = 0;
  for (let t = 0; t < b.triangleCount; t++) {
    const ids = [b.idx[t * 3], b.idx[t * 3 + 1], b.idx[t * 3 + 2]];
    if (ids.some((i) => !(i >= 0 && i < b.vertexCount) || !Number.isInteger(i))) { r.badIndices++; continue; }
    const [a, c, d] = ids.map((i) => i * 3);
    const P = b.pos;
    const ux = P[c] - P[a], uy = P[c + 1] - P[a + 1], uz = P[c + 2] - P[a + 2];
    const vx = P[d] - P[a], vy = P[d + 1] - P[a + 1], vz = P[d + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const area = 0.5 * Math.hypot(nx, ny, nz);
    if (area < areaTol) r.degenerate++;
    const N = b.nrm;
    const sx = N[a] + N[c] + N[d], sy = N[a + 1] + N[c + 1] + N[d + 1], sz = N[a + 2] + N[c + 2] + N[d + 2];
    if (nx * sx + ny * sy + nz * sz < 0) disagree++;
  }
  r.normalDisagreement = b.triangleCount ? disagree / b.triangleCount : 0;
  return r;
}

export interface ClosedReport { name: string; openEdges: number; nonManifoldEdges: number; flippedEdges: number; volume: number }

/** Closed-manifold check of a chunk: every welded edge used exactly twice with opposite directions. */
export function checkClosed(b: MeshBuilder, c: Chunk, weld = 1e5): ClosedReport {
  const key = new Map<string, number>();
  const vid = (i: number) => {
    const k = `${Math.round(b.pos[i * 3] * weld)},${Math.round(b.pos[i * 3 + 1] * weld)},${Math.round(b.pos[i * 3 + 2] * weld)}`;
    let v = key.get(k);
    if (v === undefined) { v = key.size; key.set(k, v); }
    return v;
  };
  const edges = new Map<string, number>(); // "a,b" directed counts
  for (let t = c.triStart; t < c.triEnd; t++) {
    const v = [vid(b.idx[t * 3]), vid(b.idx[t * 3 + 1]), vid(b.idx[t * 3 + 2])];
    for (let k = 0; k < 3; k++) {
      const a = v[k], d = v[(k + 1) % 3];
      if (a === d) continue;
      const e = `${a},${d}`;
      edges.set(e, (edges.get(e) ?? 0) + 1);
    }
  }
  let open = 0, nonManifold = 0, flipped = 0;
  for (const [e, n] of edges) {
    const [a, d] = e.split(',');
    const back = edges.get(`${d},${a}`) ?? 0;
    if (n > 1) flipped++;
    if (back === 0) open++;
    else if (n + back > 2) nonManifold++;
  }
  return { name: c.name, openEdges: open, nonManifoldEdges: nonManifold, flippedEdges: flipped, volume: b.signedVolume(c.triStart, c.triEnd) };
}
