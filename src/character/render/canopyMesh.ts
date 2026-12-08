// Procedural 9-cell ram-air canopy (Swiss red/white cells), suspension lines, brake lines, risers and slider.
// Canopy frame: origin between the jumper's shoulders, +Y up (towards the canopy), −Z = flight direction,
// +X = right. Every vertex carries an inflated and a packed (snivel) position; the vertex shader blends,
// stretches, deflects the brakes, ripples and collapses them (see canopyShaders.ts).

/** Interleaved floats per vertex. */
export const CANOPY_VERTEX_FLOATS = 22;
// layout: pos3 | nrm3 | misc4 (kind, side, chordFrac, spanFrac/width) | col3 | packed3 | other3 | otherPacked3
export const KIND_UPPER = 0;
export const KIND_LOWER = 1;
export const KIND_RIB = 2;
export const KIND_LINE = 3;
export const KIND_SLIDER = 4;

export const CANOPY_SPAN = 7.4;
export const CANOPY_CHORD = 2.9;
/** Height of the canopy's lower surface centre above the shoulders (m). */
export const CANOPY_HEIGHT = 4.7;
export const CELLS = 9;
const ARC_R = 5.6;
const LINK_Y = 0.62;

export interface CanopyMeshData {
  vertices: Float32Array;
  indices: Uint32Array;
  /** Index range of the cloth (triangles) and of the line ribbons (also triangles). */
  clothCount: number;
  lineStart: number;
  lineCount: number;
  vertexCount: number;
}

type V3 = [number, number, number];
const RED: V3 = [0.58, 0.02, 0.028];
const WHITE: V3 = [0.62, 0.62, 0.6];
const LINE: V3 = [0.3, 0.3, 0.32];
const WEBBING: V3 = [0.16, 0.16, 0.18];

/** Airfoil half-profile: thickness distribution (fraction of chord) at chord position c ∈ [0,1]. */
function thickness(c: number): number {
  const t = 0.17;
  return 5 * t * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c * c * c - 0.1036 * c * c * c * c);
}

class Buf {
  v: number[] = [];
  i: number[] = [];
  get n() { return this.v.length / CANOPY_VERTEX_FLOATS; }
  vert(p: V3, n: V3, misc: [number, number, number, number], col: V3, packed: V3, other: V3 = p, otherPacked: V3 = packed): number {
    this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], misc[0], misc[1], misc[2], misc[3], col[0], col[1], col[2], packed[0], packed[1], packed[2], other[0], other[1], other[2], otherPacked[0], otherPacked[1], otherPacked[2]);
    return this.n - 1;
  }
}

/** Half widths (m) of the line ribbons: Dyneema suspension lines ~1.4 mm, brake lines ~1.8 mm, riser webbing ~2.2 cm. */
export const LINE_HALF_WIDTH = 0.0007;
export const BRAKE_HALF_WIDTH = 0.0009;
export const RISER_HALF_WIDTH = 0.011;

/** Snivel shape: span squeezed, chord folded, same height (lines stretched). */
function pack(p: V3): V3 {
  // folded like a snivelling canopy: pleats across the span and a crumpled chord, not a smooth grey box
  const pleat = Math.sin(p[0] * 9.3 + p[2] * 4.1) * 0.5 + Math.sin(p[0] * 21 + 1.3) * 0.3;
  return [p[0] * 0.1 + 0.04 * pleat, p[1] - 0.25 + Math.abs(p[0]) * 0.03 + 0.09 * pleat, p[2] * 0.3 + 0.1 + 0.05 * Math.cos(p[0] * 7.7 + p[2] * 3.3)];
}

export interface CanopyGeometry {
  /** Arc point + radial frame for a span parameter s ∈ [−1, 1]. */
  point(s: number, c: number, side: 'upper' | 'lower', bulge?: number): V3;
}

export function canopyGeometry(): CanopyGeometry {
  const thMax = CANOPY_SPAN / 2 / ARC_R;
  return {
    point(s, c, side, bulge = 0) {
      const th = s * thMax;
      const chord = CANOPY_CHORD * (1 - 0.12 * s * s);
      const rx = Math.sin(th), ry = Math.cos(th);
      const cx = ARC_R * rx, cy = CANOPY_HEIGHT + ARC_R * (ry - 1);
      const t = thickness(c) * chord;
      const off = side === 'upper' ? 0.68 * t + bulge * t : -0.32 * t - bulge * t * 0.5;
      // slight angle of incidence: trailing edge lower
      const z = -chord * 0.5 + c * chord;
      const yInc = -0.08 * (c - 0.3) * chord;
      return [cx + rx * (off + yInc), cy + ry * (off + yInc), z];
    },
  };
}

export function buildCanopyMesh(spanSegPerCell = 4, chordSeg = 12): CanopyMeshData {
  const b = new Buf();
  const g = canopyGeometry();
  const nS = CELLS * spanSegPerCell;
  const cs: number[] = [];
  for (let k = 0; k <= chordSeg; k++) cs.push(0.5 - 0.5 * Math.cos((Math.PI * k) / chordSeg));

  // ---- upper and lower skins
  for (const side of ['upper', 'lower'] as const) {
    const kind = side === 'upper' ? KIND_UPPER : KIND_LOWER;
    const ids: number[][] = [];
    for (let i = 0; i <= nS; i++) {
      const s = -1 + (2 * i) / nS;
      const cell = Math.min(CELLS - 1, Math.floor(i / spanSegPerCell));
      const u = (i % spanSegPerCell) / spanSegPerCell;
      const bulge = (i % spanSegPerCell === 0 ? 0 : Math.sin(Math.PI * u)) * 0.34;
      const row: number[] = [];
      for (let k = 0; k <= chordSeg; k++) {
        const c = cs[k];
        const p = g.point(s, c, side, bulge * (side === 'upper' ? 1 : 0.6));
        // normal: radial (up for upper, down for lower), tilted at the leading edge
        const th = (s * CANOPY_SPAN) / 2 / ARC_R;
        const lead = Math.max(0, 1 - c * 8);
        let n: V3 = side === 'upper' ? [Math.sin(th), Math.cos(th), -lead] : [-Math.sin(th), -Math.cos(th), -lead];
        const l = Math.hypot(n[0], n[1], n[2]); n = [n[0] / l, n[1] / l, n[2] / l];
        const col = cell % 2 === 0 ? RED : WHITE;
        const shade: V3 = side === 'lower' ? [col[0] * 0.85, col[1] * 0.85, col[2] * 0.85] : col;
        row.push(b.vert(p, n, [kind, s < 0 ? -1 : 1, c, s], shade, pack(p)));
      }
      ids.push(row);
    }
    for (let i = 0; i < nS; i++) for (let k = 0; k < chordSeg; k++) {
      const a = ids[i][k], bb = ids[i + 1][k], c = ids[i + 1][k + 1], d = ids[i][k + 1];
      // CCW seen from outside: upper seen from above, lower from below
      if (side === 'upper') { b.i.push(a, d, c, a, c, bb); } else { b.i.push(a, c, d, a, bb, c); }
    }
  }
  // ---- ribs at every cell boundary (closed profile fans), red/white tips
  for (let r = 0; r <= CELLS; r++) {
    const s = -1 + (2 * r) / CELLS;
    const centre = g.point(s, 0.35, 'upper');
    const lo = g.point(s, 0.35, 'lower');
    const mid: V3 = [(centre[0] + lo[0]) / 2, (centre[1] + lo[1]) / 2, (centre[2] + lo[2]) / 2];
    const th = (s * CANOPY_SPAN) / 2 / ARC_R;
    const n: V3 = [Math.cos(th), -Math.sin(th), 0];
    const col: V3 = [0.7, 0.68, 0.66];
    const m = b.vert(mid, n, [KIND_RIB, s < 0 ? -1 : 1, 0.35, s], col, pack(mid));
    const ring: number[] = [];
    for (let k = 0; k <= chordSeg; k++) { const p = g.point(s, cs[k], 'upper'); ring.push(b.vert(p, n, [KIND_RIB, s < 0 ? -1 : 1, cs[k], s], col, pack(p))); }
    for (let k = chordSeg; k >= 0; k--) { const p = g.point(s, cs[k], 'lower'); ring.push(b.vert(p, n, [KIND_RIB, s < 0 ? -1 : 1, cs[k], s], col, pack(p))); }
    for (let k = 0; k < ring.length - 1; k++) b.i.push(m, ring[k], ring[k + 1]);
  }
  // ---- slider (rectangle between the line groups): inflated = down at the links, packed = up under the canopy
  {
    const y0 = LINK_Y + 0.4, yTop = CANOPY_HEIGHT - 0.9;
    // small reinforced slider (about 45 x 30 cm)
    const corners: V3[] = [[-0.23, 0, -0.15], [0.23, 0, -0.15], [0.23, 0, 0.15], [-0.23, 0, 0.15]];
    const ids = corners.map((c) => b.vert([c[0], y0, c[2]], [0, -1, 0], [KIND_SLIDER, c[0] < 0 ? -1 : 1, 0, 0], [0.2, 0.22, 0.3], [c[0] * 1.2, yTop, c[2]]));
    b.i.push(ids[0], ids[2], ids[1], ids[0], ids[3], ids[2]);
  }
  const clothCount = b.i.length;

  // ---- lines (camera-facing ribbons: 4 vertices per line, other endpoint in 'other')
  const lineStart = b.i.length;
  const addLine = (a: V3, aPacked: V3, c: V3, cPacked: V3, width: number, side: number, chordFrac: number, s: number, col: V3 = LINE) => {
    // vertices: (end a, +1), (end a, −1), (end c, +1), (end c, −1). misc.w = ±width
    const v0 = b.vert(a, [0, 0, 0], [KIND_LINE, side, chordFrac, width], col, aPacked, c, cPacked);
    const v1 = b.vert(a, [0, 0, 0], [KIND_LINE, side, chordFrac, -width], col, aPacked, c, cPacked);
    const v2 = b.vert(c, [0, 0, 0], [KIND_LINE, side, chordFrac, -width], col, cPacked, a, aPacked);
    const v3 = b.vert(c, [0, 0, 0], [KIND_LINE, side, chordFrac, width], col, cPacked, a, aPacked);
    b.i.push(v0, v1, v2, v0, v2, v3);
    void s;
  };
  const link = (side: number, rear: boolean): V3 => [side * 0.22, LINK_Y, rear ? 0.06 : -0.06];
  const linkPacked = (side: number, rear: boolean): V3 => link(side, rear);
  const rows = [0.04, 0.3, 0.58, 0.84];
  for (let r = 0; r <= CELLS; r++) {
    const s = -1 + (2 * r) / CELLS;
    const side = s < 0 ? -1 : s > 0 ? 1 : 1;
    rows.forEach((c, k) => {
      const p = g.point(s, c, 'lower');
      const L = link(side, k >= 2);
      addLine(L, linkPacked(side, k >= 2), p, pack(p), LINE_HALF_WIDTH, side, 0, s);
    });
  }
  // brake lines to the trailing edge (they deflect with the toggles)
  for (const side of [-1, 1]) {
    for (const f of [0.45, 0.65, 0.82, 1.0]) {
      const s = side * f;
      const p = g.point(s, 1, 'lower');
      const tog: V3 = [side * 0.25, LINK_Y - 0.05, 0.12];
      addLine(tog, tog, p, pack(p), BRAKE_HALF_WIDTH, side, 1, s);
    }
  }
  // risers (shoulders → links), wider
  for (const side of [-1, 1]) for (const rear of [false, true]) {
    const sh: V3 = [side * 0.17, 0.02, rear ? 0.05 : -0.03];
    const L = link(side, rear);
    addLine(sh, sh, L, L, RISER_HALF_WIDTH, side, 0, 0, WEBBING);
  }
  const lineCount = b.i.length - lineStart;
  return { vertices: new Float32Array(b.v), indices: new Uint32Array(b.i), clothCount, lineStart, lineCount, vertexCount: b.n };
}
