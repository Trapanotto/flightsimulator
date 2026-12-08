// Stitch the per-tile LineSets (roads, rails, ...) into continuous world-space paths and a node graph.
// Tile lines are clipped to the tile box by the builder, so a road crossing a tile border ends at the border in
// both tiles; endpoints closer than `snap` metres are merged. Two lines are joined into one path where exactly
// two line ends meet, they share class and flags and (for one-way lines) the directions chain up.
import { LineFlag } from './classes';
import { cumulativeLengths } from './geom';
import type { LineSet, VectorTile } from './types';

export interface GraphPath {
  /** Absolute world x,z pairs. For one-way paths (flags & ONEWAY) the travel direction is the point order. */
  pts: Float64Array;
  cls: number;
  flags: number;
  length: number;
  /** Cumulative length per vertex. */
  cum: Float64Array;
  /** Node ids (index into RoadGraph.nodes) at the start and end of the path. */
  startNode: number;
  endNode: number;
}

export interface RoadGraph {
  paths: GraphPath[];
  /** Node positions (x,z pairs): path ends where paths meet or terminate. */
  nodes: Float64Array;
  /** For each node, the indices of the paths touching it. */
  nodePaths: number[][];
}

export interface RoadGraphOptions {
  /** Endpoint snapping distance in metres (default 1.0; lines are quantised to ~0.4 m at z14). */
  snap?: number;
  /** Select the line set of a tile (default: tile.roads). */
  source?: (tile: VectorTile) => LineSet;
  /** Keep only lines for which this returns true. */
  accept?: (cls: number, flags: number) => boolean;
}

interface Piece { pts: number[]; cls: number; flags: number }

export function buildRoadGraph(tiles: Iterable<VectorTile>, opts: RoadGraphOptions = {}): RoadGraph {
  const snap = opts.snap ?? 1.0;
  const source = opts.source ?? ((t: VectorTile) => t.roads);
  const pieces: Piece[] = [];
  for (const t of tiles) {
    const s = source(t);
    const n = s.lineOffsets.length - 1;
    for (let i = 0; i < n; i++) {
      const cls = s.classes[i];
      let flags = s.flags[i];
      if (opts.accept && !opts.accept(cls, flags)) continue;
      const v0 = s.lineOffsets[i], v1 = s.lineOffsets[i + 1];
      if (v1 - v0 < 2) continue;
      const pts: number[] = [];
      for (let v = v0; v < v1; v++) pts.push(t.originX + s.coords[2 * v], t.originZ + s.coords[2 * v + 1]);
      if (flags & LineFlag.REVERSE) { // normalise: ONEWAY always means "along point order"
        const r: number[] = [];
        for (let k = pts.length - 2; k >= 0; k -= 2) r.push(pts[k], pts[k + 1]);
        pts.length = 0; pts.push(...r);
        flags &= ~LineFlag.REVERSE;
      }
      pieces.push({ pts, cls, flags });
    }
  }

  const np = pieces.length;
  // End e: piece = e>>1, start if even, end if odd.
  const endX = (e: number) => { const p = pieces[e >> 1].pts; return e & 1 ? p[p.length - 2] : p[0]; };
  const endZ = (e: number) => { const p = pieces[e >> 1].pts; return e & 1 ? p[p.length - 1] : p[1]; };

  // Union-find over ends via spatial hash.
  const parent = new Int32Array(np * 2);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const cell = Math.max(snap, 1e-3);
  const hash = new Map<number, number[]>();
  const key = (cx: number, cz: number) => cx * 1_000_003 + cz;
  const snap2 = snap * snap;
  for (let e = 0; e < np * 2; e++) {
    const x = endX(e), z = endZ(e);
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const lst = hash.get(key(cx + dx, cz + dz));
      if (!lst) continue;
      for (const o of lst) {
        const ddx = endX(o) - x, ddz = endZ(o) - z;
        if (ddx * ddx + ddz * ddz <= snap2) { const a = find(e), b = find(o); if (a !== b) parent[a] = b; }
      }
    }
    const k = key(cx, cz);
    const l = hash.get(k);
    if (l) l.push(e); else hash.set(k, [e]);
  }
  const members = new Map<number, number[]>();
  for (let e = 0; e < np * 2; e++) { const r = find(e); const l = members.get(r); if (l) l.push(e); else members.set(r, [e]); }

  // Link pairs of ends that can be merged.
  const link = new Int32Array(np * 2).fill(-1);
  for (const m of members.values()) {
    if (m.length !== 2) continue;
    const [a, b] = m;
    const pa = pieces[a >> 1], pb = pieces[b >> 1];
    if (pa.cls !== pb.cls || pa.flags !== pb.flags) continue;
    if (pa.flags & LineFlag.ONEWAY) { if ((a & 1) === (b & 1)) continue; } // need end -> start
    link[a] = b; link[b] = a;
  }

  // Walk chains.
  const used = new Uint8Array(np);
  const paths: Array<{ pts: number[]; cls: number; flags: number; startEnd: number; endEnd: number }> = [];
  const walk = (first: number, startAtEnd: number) => {
    // startAtEnd: the end id (of piece `first`) at which the path begins.
    const pts: number[] = [];
    let e = startAtEnd; // current entry end
    let piece = first;
    const startEnd = startAtEnd;
    let lastExit = -1;
    for (;;) {
      used[piece] = 1;
      const p = pieces[piece].pts;
      const entryIsStart = (e & 1) === 0;
      if (entryIsStart) { for (let k = pts.length ? 2 : 0; k < p.length; k += 2) pts.push(p[k], p[k + 1]); }
      else { for (let k = p.length - (pts.length ? 4 : 2); k >= 0; k -= 2) pts.push(p[k], p[k + 1]); }
      const exit = e ^ 1;
      lastExit = exit;
      const nxt = link[exit];
      if (nxt < 0 || used[nxt >> 1]) break;
      piece = nxt >> 1; e = nxt;
    }
    const pc = pieces[first];
    paths.push({ pts, cls: pc.cls, flags: pc.flags, startEnd, endEnd: lastExit });
  };
  for (let i = 0; i < np; i++) {
    if (used[i]) continue;
    if (link[2 * i] < 0) walk(i, 2 * i); // begins at its start (chain start, or isolated)
    else if (link[2 * i + 1] < 0 && !(pieces[i].flags & LineFlag.ONEWAY)) walk(i, 2 * i + 1); // starts at its end: traverse reversed
  }
  // Pure loops (every end linked).
  for (let i = 0; i < np; i++) if (!used[i]) walk(i, 2 * i);
  // NOTE: for one-way pieces, walking from the start end keeps the travel direction. A chain that begins at a
  // piece's END only occurs for non-one-way pieces (a one-way chain always has an unlinked start first).

  // Nodes: one per union-find root of path end clusters.
  const nodeOf = new Map<number, number>();
  const nodePos: number[] = [];
  const nodePaths: number[][] = [];
  const nodeFor = (end: number) => {
    const r = find(end);
    let id = nodeOf.get(r);
    if (id === undefined) { id = nodePos.length / 2; nodeOf.set(r, id); nodePos.push(endX(end), endZ(end)); nodePaths.push([]); }
    return id;
  };
  const outPaths: GraphPath[] = paths.map((p, idx) => {
    const pts = Float64Array.from(p.pts);
    const cum = cumulativeLengths(pts);
    const s = nodeFor(p.startEnd), e = nodeFor(p.endEnd);
    nodePaths[s].push(idx);
    if (e !== s) nodePaths[e].push(idx);
    return { pts, cls: p.cls, flags: p.flags, length: cum[cum.length - 1] ?? 0, cum, startNode: s, endNode: e };
  });
  return { paths: outPaths, nodes: Float64Array.from(nodePos), nodePaths };
}
