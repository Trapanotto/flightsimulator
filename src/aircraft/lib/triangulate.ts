// Simple-polygon triangulation (ear clipping) and 2D polygon helpers.
import type { V2 } from './xform';

export function polygonArea(p: V2[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[i], r = p[(i + 1) % p.length];
    a += q[0] * r[1] - r[0] * q[1];
  }
  return a / 2;
}

function cross(o: V2, a: V2, b: V2) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }

function inTri(p: V2, a: V2, b: V2, c: V2) {
  const d1 = cross(a, b, p), d2 = cross(b, c, p), d3 = cross(c, a, p);
  const neg = d1 < -1e-14 || d2 < -1e-14 || d3 < -1e-14;
  const pos = d1 > 1e-14 || d2 > 1e-14 || d3 > 1e-14;
  return !(neg && pos);
}

/**
 * Ear-clipping triangulation of a simple polygon. Returns index triples into `p`, wound like the
 * input (CCW input → CCW triangles). Handles collinear points; O(n²).
 */
export function earClip(p: V2[]): [number, number, number][] {
  const n = p.length;
  const out: [number, number, number][] = [];
  if (n < 3) return out;
  const ccw = polygonArea(p) >= 0;
  const idx: number[] = [];
  for (let i = 0; i < n; i++) idx.push(i);
  const isConvex = (a: V2, b: V2, c: V2) => (ccw ? cross(a, b, c) : -cross(a, b, c)) > 1e-14;
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = p[i0], b = p[i1], c = p[i2];
      if (!isConvex(a, b, c)) continue;
      let ok = true;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        const q = p[j];
        if ((q[0] === a[0] && q[1] === a[1]) || (q[0] === b[0] && q[1] === b[1]) || (q[0] === c[0] && q[1] === c[1])) continue;
        if (inTri(q, a, b, c)) { ok = false; break; }
      }
      if (!ok) continue;
      out.push([i0, i1, i2]);
      idx.splice(k, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // remove a degenerate (collinear) vertex, or fall back to a fan
      let removed = false;
      for (let k = 0; k < idx.length; k++) {
        const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
        if (Math.abs(cross(p[i0], p[i1], p[i2])) <= 1e-14) { idx.splice(k, 1); removed = true; break; }
      }
      if (!removed) {
        for (let k = 1; k < idx.length - 1; k++) out.push([idx[0], idx[k], idx[k + 1]]);
        return out;
      }
    }
  }
  if (idx.length === 3 && Math.abs(cross(p[idx[0]], p[idx[1]], p[idx[2]])) > 1e-14) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

/** Offset a closed polygon inwards by `d` (miter join, clamped) – used for bevels. Positive d shrinks a CCW polygon. */
export function insetPolygon(p: V2[], d: number): V2[] {
  const n = p.length;
  const sgn = polygonArea(p) >= 0 ? 1 : -1;
  const out: V2[] = [];
  for (let i = 0; i < n; i++) {
    const a = p[(i + n - 1) % n], b = p[i], c = p[(i + 1) % n];
    let e1x = b[0] - a[0], e1y = b[1] - a[1];
    let e2x = c[0] - b[0], e2y = c[1] - b[1];
    const l1 = Math.hypot(e1x, e1y) || 1, l2 = Math.hypot(e2x, e2y) || 1;
    e1x /= l1; e1y /= l1; e2x /= l2; e2y /= l2;
    // inward normals (left of edge for CCW)
    const n1x = -e1y * sgn, n1y = e1x * sgn, n2x = -e2y * sgn, n2y = e2x * sgn;
    let mx = n1x + n2x, my = n1y + n2y;
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml; my /= ml;
    const cosh = mx * n1x + my * n1y;
    const k = d / Math.max(0.35, cosh);
    out.push([b[0] + mx * k, b[1] + my * k]);
  }
  return out;
}
