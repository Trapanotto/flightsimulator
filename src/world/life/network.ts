// Incremental line network (roads / rails) stitched across vector-tile seams.
//
// Unlike vector/roadgraph.ts (one-shot, whole tile set) this keeps a persistent node graph that tiles can be
// added to / removed from cheaply and incrementally (time-sliced ingestion), which is what moving agents need:
// pieces = tile-local polylines in world coordinates, densified so cached terrain heights at the vertices follow
// the ground; nodes = snapped line ends (≤ `snap` m apart), so a piece ending at a tile border continues in the
// neighbour tile. Agents hold direct NetPiece references and check `alive`.
import { LineFlag } from '../vector/classes';
import type { LineSet } from '../vector/types';

export interface NetNode {
  x: number;
  z: number;
  /** Piece ends touching this node. */
  refs: { piece: NetPiece; end: 0 | 1 }[];
}

export interface NetPiece {
  /** Unique, never reused. */
  id: number;
  /** Stable identity across reloads: hash of tile key + line index. */
  seed: number;
  tile: number;
  /** World x,z pairs (doubles), densified. One-way pieces run along the point order. */
  pts: Float64Array;
  cum: Float64Array;
  len: number;
  cls: number;
  flags: number;
  n0: NetNode;
  n1: NetNode;
  /** Cached terrain heights per vertex (NaN = unknown). */
  h: Float32Array;
  /** Next vertex to sample; camera distance when the heights were last (re)sampled. */
  hNext: number;
  hDist: number;
  /** Midpoint (for distance culling) and bounding radius. */
  mx: number;
  mz: number;
  rad: number;
  alive: boolean;
  /** Free slot for consumers (e.g. spawn slot count). */
  user: number;
}

export interface PathPoint { x: number; z: number; heading: number; y: number; piece?: NetPiece | null }

export interface NetworkOptions {
  snap?: number;
  /** Densify so no segment is longer than this (m). Default 40. */
  maxSegment?: number;
}

export class LineNetwork {
  readonly pieces = new Set<NetPiece>();
  private cells = new Map<number, NetNode[]>();
  private tiles = new Map<number, NetPiece[]>();
  private nextId = 1;
  readonly snap: number;
  readonly maxSegment: number;
  /** Incremented whenever pieces are added or removed. */
  version = 0;

  constructor(opts: NetworkOptions = {}) {
    this.snap = opts.snap ?? 1.0;
    this.maxSegment = opts.maxSegment ?? 40;
  }

  hasTile(tile: number) { return this.tiles.has(tile); }
  get tileKeys() { return this.tiles.keys(); }
  piecesOfTile(tile: number): readonly NetPiece[] { return this.tiles.get(tile) ?? []; }

  /**
   * Add lines [first, first+maxLines) of a tile's LineSet (coords relative to originX/Z). Returns the next line
   * index to process (== lineCount when done), so callers can time-slice large tiles.
   */
  addLines(tile: number, set: LineSet, originX: number, originZ: number, accept: (cls: number, flags: number) => boolean, first = 0, maxLines = Infinity): number {
    const n = set.lineOffsets.length - 1;
    let list = this.tiles.get(tile);
    if (!list) { list = []; this.tiles.set(tile, list); }
    const end = Math.min(n, first + maxLines);
    const tmp: number[] = [];
    for (let i = first; i < end; i++) {
      const cls = set.classes[i];
      let flags = set.flags[i];
      if (!accept(cls, flags)) continue;
      const v0 = set.lineOffsets[i], v1 = set.lineOffsets[i + 1];
      if (v1 - v0 < 2) continue;
      tmp.length = 0;
      const rev = (flags & LineFlag.REVERSE) !== 0;
      for (let k = 0; k < v1 - v0; k++) {
        const v = rev ? v1 - 1 - k : v0 + k;
        const x = originX + set.coords[2 * v], z = originZ + set.coords[2 * v + 1];
        if (tmp.length) {
          const px = tmp[tmp.length - 2], pz = tmp[tmp.length - 1];
          const d = Math.hypot(x - px, z - pz);
          if (d < 0.05) continue;
          const steps = Math.ceil(d / this.maxSegment);
          for (let s = 1; s < steps; s++) tmp.push(px + ((x - px) * s) / steps, pz + ((z - pz) * s) / steps);
        }
        tmp.push(x, z);
      }
      if (tmp.length < 4) continue;
      flags &= ~LineFlag.REVERSE;
      const p = this.makePiece(tile, i, Float64Array.from(tmp), cls, flags);
      list.push(p);
    }
    this.version++;
    return end;
  }

  /** Add one polyline directly (world x,z pairs). Used by tests and synthetic content. */
  addPolyline(tile: number, index: number, pts: ArrayLike<number>, cls: number, flags = 0): NetPiece {
    let list = this.tiles.get(tile);
    if (!list) { list = []; this.tiles.set(tile, list); }
    const p = this.makePiece(tile, index, Float64Array.from(pts), cls, flags);
    list.push(p);
    this.version++;
    return p;
  }

  private makePiece(tile: number, index: number, pts: Float64Array, cls: number, flags: number): NetPiece {
    const nv = pts.length / 2;
    const cum = new Float64Array(nv);
    let mx = 0, mz = 0;
    for (let k = 0; k < nv; k++) {
      if (k) cum[k] = cum[k - 1] + Math.hypot(pts[2 * k] - pts[2 * k - 2], pts[2 * k + 1] - pts[2 * k - 1]);
      mx += pts[2 * k]; mz += pts[2 * k + 1];
    }
    mx /= nv; mz /= nv;
    let rad = 0;
    for (let k = 0; k < nv; k++) rad = Math.max(rad, Math.hypot(pts[2 * k] - mx, pts[2 * k + 1] - mz));
    const h = new Float32Array(nv).fill(NaN);
    const p: NetPiece = {
      id: this.nextId++, seed: hashSeed(tile, index), tile, pts, cum, len: cum[nv - 1], cls, flags,
      n0: null as unknown as NetNode, n1: null as unknown as NetNode, h, hNext: 0, hDist: Infinity, mx, mz, rad, alive: true, user: 0,
    };
    p.n0 = this.nodeAt(pts[0], pts[1]);
    p.n1 = this.nodeAt(pts[2 * nv - 2], pts[2 * nv - 1]);
    p.n0.refs.push({ piece: p, end: 0 });
    p.n1.refs.push({ piece: p, end: 1 });
    this.pieces.add(p);
    return p;
  }

  removeTile(tile: number) {
    const list = this.tiles.get(tile);
    if (!list) return;
    for (const p of list) {
      p.alive = false;
      this.pieces.delete(p);
      this.unref(p.n0, p);
      this.unref(p.n1, p);
    }
    this.tiles.delete(tile);
    this.version++;
  }

  clear() {
    for (const t of [...this.tiles.keys()]) this.removeTile(t);
    this.cells.clear();
  }

  private cellKey(cx: number, cz: number) { return cx * 4194304 + cz; }

  private nodeAt(x: number, z: number): NetNode {
    const cs = this.snap * 2;
    const cx = Math.floor(x / cs), cz = Math.floor(z / cs);
    const s2 = this.snap * this.snap;
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      const l = this.cells.get(this.cellKey(cx + dx, cz + dz));
      if (!l) continue;
      for (const n of l) if ((n.x - x) ** 2 + (n.z - z) ** 2 <= s2) return n;
    }
    const n: NetNode = { x, z, refs: [] };
    const k = this.cellKey(cx, cz);
    const l = this.cells.get(k);
    if (l) l.push(n); else this.cells.set(k, [n]);
    return n;
  }

  private unref(n: NetNode, p: NetPiece) {
    for (let i = n.refs.length - 1; i >= 0; i--) if (n.refs[i].piece === p) n.refs.splice(i, 1);
    if (n.refs.length === 0) {
      const cs = this.snap * 2;
      const k = this.cellKey(Math.floor(n.x / cs), Math.floor(n.z / cs));
      const l = this.cells.get(k);
      if (l) { const i = l.indexOf(n); if (i >= 0) l.splice(i, 1); if (!l.length) this.cells.delete(k); }
    }
  }

  /**
   * Pieces an agent can enter after leaving piece `p` through end `e` (0 = start, 1 = end). Each result is a
   * {piece, end} where `end` is the entry end (0 → travel along the point order, dir +1). One-way pieces can only
   * be entered at their start. The piece itself (U-turn) is not included.
   */
  continuations(p: NetPiece, e: 0 | 1, out: { piece: NetPiece; end: 0 | 1 }[]): number {
    out.length = 0;
    const node = e ? p.n1 : p.n0;
    for (const r of node.refs) {
      if (r.piece === p && r.end === e) continue;
      if (!r.piece.alive) continue;
      if ((r.piece.flags & LineFlag.ONEWAY) && r.end !== 0) continue;
      out.push(r);
    }
    return out.length;
  }
}

function hashSeed(tile: number, index: number) {
  let h = Math.imul((tile % 2147483647) | 0, 0x9e3779b1) ^ Math.imul(Math.floor(tile / 2147483647) | 0, 0x85ebca77) ^ Math.imul(index | 0, 0xc2b2ae3d);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  return (h ^ (h >>> 15)) >>> 0;
}

/** Position + heading (direction of increasing s) at distance s along a piece. Binary search, no allocation. */
export function samplePiece(p: NetPiece, s: number, out: PathPoint): PathPoint {
  const c = p.cum, pts = p.pts, n = c.length;
  if (s <= 0) s = 0; else if (s > p.len) s = p.len;
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
  const seg = c[hi] - c[lo];
  const t = seg > 0 ? (s - c[lo]) / seg : 0;
  const dx = pts[2 * hi] - pts[2 * lo], dz = pts[2 * hi + 1] - pts[2 * lo + 1];
  out.x = pts[2 * lo] + dx * t;
  out.z = pts[2 * lo + 1] + dz * t;
  out.heading = Math.atan2(dx, -dz);
  const h0 = p.h[lo], h1 = p.h[hi];
  out.y = h0 + (h1 - h0) * t;
  out.piece = p;
  return out;
}

/** Sample up to `budget` missing vertex heights of a piece. Returns the number of terrain calls made. */
export function fillHeights(p: NetPiece, heightAt: (x: number, z: number) => number | null, budget: number, camDist: number): number {
  const n = p.h.length;
  let calls = 0;
  if (p.hNext >= n) return 0;
  while (p.hNext < n && calls < budget) {
    const i = p.hNext;
    const y = heightAt(p.pts[2 * i], p.pts[2 * i + 1]);
    calls++;
    if (y === null) return calls; // terrain not loaded there yet: retry later
    p.h[i] = y;
    p.hNext++;
  }
  if (p.hNext >= n) {
    p.hDist = camDist;
    // bridges span valleys: straight line between the abutments instead of following the terrain below
    if (p.flags & LineFlag.BRIDGE) { const a = p.h[0], b = p.h[n - 1]; for (let i = 0; i < n; i++) p.h[i] = a + ((b - a) * p.cum[i]) / Math.max(p.len, 1e-3); }
  }
  return calls;
}
export const heightsReady = (p: NetPiece) => p.hNext >= p.h.length;

/** A position on the network with a travel direction. */
export interface Cursor { piece: NetPiece; s: number; dir: 1 | -1 }

/** Choose among continuation candidates; return an index into `cands` or -1 (dead end → U-turn). */
export type JunctionPolicy = (from: NetPiece, cands: readonly { piece: NetPiece; end: 0 | 1 }[], seed: number) => number;

/** Default policy: prefer the straightest continuation of the same class, otherwise pseudo-random. */
export const straightestPolicy: JunctionPolicy = (from, cands, seed) => {
  if (!cands.length) return -1;
  let best = -1, bestScore = -Infinity;
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    const same = c.piece.cls === from.cls ? 1 : 0;
    const rnd = ((Math.imul(seed ^ c.piece.seed, 0x9e3779b1) >>> 0) / 4294967296);
    const score = same * 2 + rnd;
    if (score > bestScore) { bestScore = score; best = i; }
  }
  return best;
};

const _cands: { piece: NetPiece; end: 0 | 1 }[] = [];

/**
 * Advance a cursor by `dist` metres (≥ 0) along the network, crossing nodes with `policy`. At dead ends the
 * cursor turns around (U-turn) unless `onDeadEnd` returns false (then it stops at the end and returns false).
 * `history` (optional) receives pieces left behind, most recent first (bounded by its maxLength).
 */
/** True when leaving piece p through end e has no continuation. */
export function isDeadEnd(net: LineNetwork, p: NetPiece, e: 0 | 1): boolean { return net.continuations(p, e, _cands) === 0; }

export function advance(c: Cursor, net: LineNetwork, dist: number, policy: JunctionPolicy, seed: number, history?: HistoryBuf, allowUturn = true): boolean {
  let guard = 0;
  while (dist > 0 && guard++ < 64) {
    const p = c.piece;
    const room = c.dir > 0 ? p.len - c.s : c.s;
    if (dist <= room) { c.s += c.dir * dist; return true; }
    dist -= room;
    const exitEnd: 0 | 1 = c.dir > 0 ? 1 : 0;
    c.s = c.dir > 0 ? p.len : 0;
    net.continuations(p, exitEnd, _cands);
    const k = policy(p, _cands, (seed + Math.imul(p.id, 0x45d9f3b)) | 0);
    if (k < 0 || k >= _cands.length) {
      if (!allowUturn || (p.flags & LineFlag.ONEWAY)) return false;
      c.dir = c.dir > 0 ? -1 : 1;
      history?.push(p, c.dir > 0 ? -1 : 1);
      continue;
    }
    const nx = _cands[k];
    history?.push(p, c.dir);
    c.piece = nx.piece;
    c.dir = nx.end === 0 ? 1 : -1;
    c.s = nx.end === 0 ? 0 : nx.piece.len;
  }
  return true;
}

/** Ring buffer of pieces traversed (for articulated chains / trains). */
export class HistoryBuf {
  readonly pieces: (NetPiece | null)[];
  readonly dirs: Int8Array;
  count = 0;
  head = 0;
  constructor(readonly cap = 8) { this.pieces = new Array(cap).fill(null); this.dirs = new Int8Array(cap); }
  push(p: NetPiece, dir: number) {
    this.head = (this.head + 1) % this.cap;
    this.pieces[this.head] = p;
    this.dirs[this.head] = dir;
    this.count = Math.min(this.count + 1, this.cap);
  }
  /** i-th most recent (0 = last piece left behind). */
  get(i: number): NetPiece | null { return i < this.count ? this.pieces[(this.head - i + this.cap) % this.cap] : null; }
  dir(i: number): number { return this.dirs[(this.head - i + this.cap) % this.cap]; }
  clear() { this.count = 0; }
}

/**
 * Point `d` metres BEHIND the cursor along the path actually travelled (current piece, then history).
 * Beyond the known history the last piece is clamped at its end.
 */
export function pointBehind(c: Cursor, hist: HistoryBuf | null, d: number, out: PathPoint): PathPoint {
  let p = c.piece, s = c.s, dir: number = c.dir;
  let i = 0;
  for (;;) {
    const room = dir > 0 ? s : p.len - s;
    if (d <= room) { samplePiece(p, s - dir * d, out); break; }
    const prev = hist ? hist.get(i) : null;
    if (!prev || !prev.alive) { samplePiece(p, dir > 0 ? 0 : p.len, out); break; }
    d -= room;
    dir = hist!.dir(i);
    p = prev;
    s = dir > 0 ? p.len : 0;
    i++;
  }
  if (dir < 0) out.heading += Math.PI;
  return out;
}
