// Uniform-grid acceleration structure mapping 2D cells -> triangles (CSR layout), plus
// point location with barycentric interpolation. Pure; used by the worker and by heightAt.

export interface TriGrid {
  /** Grid resolution (cells per axis). */
  n: number;
  minX: number;
  minY: number;
  /** Cells per unit. */
  invCellX: number;
  invCellY: number;
  /** cellStart[c]..cellStart[c+1] index into `tris`. Length n*n+1. */
  cellStart: Uint32Array;
  tris: Uint32Array;
}

/**
 * Build a grid over the 2D coordinates (px[i], py[i]) of `triCount` triangles taken from
 * `indices`. Coordinates are read with a stride (e.g. xz of an xyz array: stride 3, offsets 0 and 2).
 */
export function buildTriGrid(
  pos: ArrayLike<number>, stride: number, ox: number, oy: number,
  indices: ArrayLike<number>, triCount: number, n?: number,
): TriGrid {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let t = 0; t < triCount * 3; t++) {
    const i = indices[t] * stride;
    const x = pos[i + ox], y = pos[i + oy];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (!(maxX > minX)) { maxX = minX + 1; }
  if (!(maxY > minY)) { maxY = minY + 1; }
  const res = n ?? Math.max(4, Math.min(64, Math.round(Math.sqrt(triCount / 2))));
  const invCellX = res / (maxX - minX), invCellY = res / (maxY - minY);
  const counts = new Uint32Array(res * res + 1);
  const cell = (v: number, mn: number, inv: number) => { const c = Math.floor((v - mn) * inv); return c < 0 ? 0 : c >= res ? res - 1 : c; };
  // pass 1: count
  for (let pass = 0; pass < 2; pass++) {
    const fill = pass === 1 ? new Uint32Array(counts) : null;
    let tris: Uint32Array | null = null;
    if (pass === 1) { tris = new Uint32Array(counts[res * res]); }
    for (let t = 0; t < triCount; t++) {
      const a = indices[t * 3] * stride, b = indices[t * 3 + 1] * stride, c = indices[t * 3 + 2] * stride;
      const x0 = Math.min(pos[a + ox], pos[b + ox], pos[c + ox]), x1 = Math.max(pos[a + ox], pos[b + ox], pos[c + ox]);
      const y0 = Math.min(pos[a + oy], pos[b + oy], pos[c + oy]), y1 = Math.max(pos[a + oy], pos[b + oy], pos[c + oy]);
      const cx0 = cell(x0, minX, invCellX), cx1 = cell(x1, minX, invCellX);
      const cy0 = cell(y0, minY, invCellY), cy1 = cell(y1, minY, invCellY);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) {
        const ci = cy * res + cx;
        if (pass === 0) counts[ci + 1]++;
        else tris![fill![ci]++] = t;
      }
    }
    if (pass === 0) { for (let i = 1; i <= res * res; i++) counts[i] += counts[i - 1]; }
    else return { n: res, minX, minY, invCellX, invCellY, cellStart: counts, tris: tris! };
  }
  throw new Error('unreachable');
}

/** Result of locating a point: triangle index and barycentric weights. */
export interface TriHit { tri: number; w0: number; w1: number; w2: number }

/**
 * Find the triangle containing (x, y). Returns false when outside the mesh. A small
 * tolerance accepts points on shared edges (gaps from float rounding).
 */
export function locate(
  g: TriGrid, pos: ArrayLike<number>, stride: number, ox: number, oy: number,
  indices: ArrayLike<number>, x: number, y: number, out: TriHit,
): boolean {
  const cx = Math.floor((x - g.minX) * g.invCellX), cy = Math.floor((y - g.minY) * g.invCellY);
  if (cx < -1 || cy < -1 || cx > g.n || cy > g.n) return false;
  const ci = Math.min(g.n - 1, Math.max(0, cy)) * g.n + Math.min(g.n - 1, Math.max(0, cx));
  let best = -1, bestErr = Infinity, b0 = 0, b1 = 0, b2 = 0;
  for (let k = g.cellStart[ci]; k < g.cellStart[ci + 1]; k++) {
    const t = g.tris[k];
    const a = indices[t * 3] * stride, b = indices[t * 3 + 1] * stride, c = indices[t * 3 + 2] * stride;
    const ax = pos[a + ox], ay = pos[a + oy], bx = pos[b + ox], by = pos[b + oy], qx = pos[c + ox], qy = pos[c + oy];
    const d = (by - qy) * (ax - qx) + (qx - bx) * (ay - qy);
    if (d === 0) continue;
    const w0 = ((by - qy) * (x - qx) + (qx - bx) * (y - qy)) / d;
    const w1 = ((qy - ay) * (x - qx) + (ax - qx) * (y - qy)) / d;
    const w2 = 1 - w0 - w1;
    const err = Math.max(-w0, -w1, -w2);
    if (err <= 0) { out.tri = t; out.w0 = w0; out.w1 = w1; out.w2 = w2; return true; }
    if (err < bestErr) { bestErr = err; best = t; b0 = w0; b1 = w1; b2 = w2; }
  }
  if (best >= 0 && bestErr < 1e-4) {
    // clamp onto the edge
    const s0 = Math.max(0, b0), s1 = Math.max(0, b1), s2 = Math.max(0, b2), s = s0 + s1 + s2;
    out.tri = best; out.w0 = s0 / s; out.w1 = s1 / s; out.w2 = s2 / s;
    return true;
  }
  return false;
}
