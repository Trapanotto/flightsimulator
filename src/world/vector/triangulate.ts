// Polygon triangulation with holes: ear clipping with hole bridging (algorithm after mapbox/earcut, rewritten here,
// without the z-order acceleration; fine for building/forest/lake polygons of a z14 tile).
import type { PolygonSet } from './types';

class Node {
  steiner = false;
  prev!: Node;
  next!: Node;
  constructor(public i: number, public x: number, public y: number) {}
}

const area = (p: Node, q: Node, r: Node) => (q.y - p.y) * (r.x - q.x) - (q.x - p.x) * (r.y - q.y);
const equals = (a: Node, b: Node) => a.x === b.x && a.y === b.y;
const sign = (n: number) => (n > 0 ? 1 : n < 0 ? -1 : 0);

function insertNode(i: number, x: number, y: number, last: Node | null): Node {
  const p = new Node(i, x, y);
  if (!last) { p.prev = p; p.next = p; } else { p.next = last.next; p.prev = last; last.next.prev = p; last.next = p; }
  return p;
}
function removeNode(p: Node) { p.next.prev = p.prev; p.prev.next = p.next; }

/** Build a circular list from vertices [start,end) of `c` (x,y interleaved); `positive` = want positive shoelace area. */
function linkedList(c: ArrayLike<number>, start: number, end: number, positive: boolean): Node | null {
  let a = 0;
  for (let i = start, j = end - 1; i < end; j = i++) a += c[2 * j] * c[2 * i + 1] - c[2 * i] * c[2 * j + 1];
  let last: Node | null = null;
  if (positive === a > 0) for (let i = start; i < end; i++) last = insertNode(i, c[2 * i], c[2 * i + 1], last);
  else for (let i = end - 1; i >= start; i--) last = insertNode(i, c[2 * i], c[2 * i + 1], last);
  if (last && equals(last, last.next)) { removeNode(last); last = last.next; }
  return last;
}

function filterPoints(start: Node | null, end?: Node | null): Node | null {
  if (!start) return start;
  if (!end) end = start;
  let p = start, again: boolean;
  do {
    again = false;
    if (!p.steiner && (equals(p, p.next) || area(p.prev, p, p.next) === 0)) {
      removeNode(p);
      p = end = p.prev;
      if (p === p.next) break;
      again = true;
    } else p = p.next;
  } while (again || p !== end);
  return end;
}

function pointInTriangle(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, px: number, py: number) {
  return (cx - px) * (ay - py) >= (ax - px) * (cy - py) && (ax - px) * (by - py) >= (bx - px) * (ay - py) && (bx - px) * (cy - py) >= (cx - px) * (by - py);
}

function isEar(ear: Node): boolean {
  const a = ear.prev, b = ear, c = ear.next;
  if (area(a, b, c) >= 0) return false; // reflex
  const x0 = Math.min(a.x, b.x, c.x), y0 = Math.min(a.y, b.y, c.y), x1 = Math.max(a.x, b.x, c.x), y1 = Math.max(a.y, b.y, c.y);
  let p = c.next;
  while (p !== a) {
    if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && !(a.x === p.x && a.y === p.y) && pointInTriangle(a.x, a.y, b.x, b.y, c.x, c.y, p.x, p.y) && area(p.prev, p, p.next) >= 0) return false;
    p = p.next;
  }
  return true;
}

function earcutLinked(earIn: Node | null, tris: number[], pass: number): void {
  if (!earIn) return;
  let ear: Node = earIn;
  let stop: Node = ear;
  while (ear.prev !== ear.next) {
    const prev: Node = ear.prev, next: Node = ear.next;
    if (isEar(ear)) {
      // (prev, ear, next) has positive shoelace area; emit reversed so the triangle faces +y (x east, z south).
      tris.push(prev.i, next.i, ear.i);
      removeNode(ear);
      ear = next.next; stop = next.next;
      continue;
    }
    ear = next;
    if (ear === stop) {
      if (pass === 0) earcutLinked(filterPoints(ear), tris, 1);
      else if (pass === 1) { const e = cureLocalIntersections(filterPoints(ear)!, tris); earcutLinked(e, tris, 2); }
      else if (pass === 2) splitEarcut(ear, tris);
      break;
    }
  }
}

function cureLocalIntersections(start: Node, tris: number[]): Node | null {
  let p = start;
  do {
    const a = p.prev, b = p.next.next;
    if (!equals(a, b) && intersects(a, p, p.next, b) && locallyInside(a, b) && locallyInside(b, a)) {
      tris.push(a.i, b.i, p.i);
      removeNode(p); removeNode(p.next);
      p = start = b;
    }
    p = p.next;
  } while (p !== start);
  return filterPoints(p);
}

function splitEarcut(start: Node, tris: number[]): void {
  let a = start;
  do {
    let b = a.next.next;
    while (b !== a.prev) {
      if (a.i !== b.i && isValidDiagonal(a, b)) {
        let c = splitPolygon(a, b);
        a = filterPoints(a, a.next)!;
        c = filterPoints(c, c.next)!;
        earcutLinked(a, tris, 0);
        earcutLinked(c, tris, 0);
        return;
      }
      b = b.next;
    }
    a = a.next;
  } while (a !== start);
}

function eliminateHoles(c: ArrayLike<number>, holes: Array<[number, number]>, outer: Node): Node {
  const queue: Node[] = [];
  for (const [s, e] of holes) {
    const list = linkedList(c, s, e, false);
    if (!list) continue;
    if (list === list.next) list.steiner = true;
    let p = list, left = list;
    do { if (p.x < left.x || (p.x === left.x && p.y < left.y)) left = p; p = p.next; } while (p !== list);
    queue.push(left);
  }
  queue.sort((a, b) => a.x - b.x);
  for (const hole of queue) {
    const bridge = findHoleBridge(hole, outer);
    if (!bridge) continue;
    const rev = splitPolygon(bridge, hole);
    filterPoints(rev, rev.next);
    outer = filterPoints(bridge, bridge.next)!;
  }
  return outer;
}

function findHoleBridge(hole: Node, outer: Node): Node | null {
  let p = outer;
  const hx = hole.x, hy = hole.y;
  let qx = -Infinity;
  let m: Node | null = null;
  if (equals(hole, p)) return p;
  do {
    if (equals(hole, p.next)) return p.next;
    else if (hy <= p.y && hy >= p.next.y && p.next.y !== p.y) {
      const x = p.x + ((hy - p.y) * (p.next.x - p.x)) / (p.next.y - p.y);
      if (x <= hx && x > qx) {
        qx = x;
        m = p.x < p.next.x ? p : p.next;
        if (x === hx) return m;
      }
    }
    p = p.next;
  } while (p !== outer);
  if (!m) return null;
  const stop = m, mx = m.x, my = m.y;
  let tanMin = Infinity;
  p = m;
  do {
    if (hx >= p.x && p.x >= mx && hx !== p.x && pointInTriangle(hy < my ? hx : qx, hy, mx, my, hy < my ? qx : hx, hy, p.x, p.y)) {
      const tan = Math.abs(hy - p.y) / (hx - p.x);
      if (locallyInside(p, hole) && (tan < tanMin || (tan === tanMin && (p.x > m.x || (p.x === m.x && sectorContainsSector(m, p)))))) { m = p; tanMin = tan; }
    }
    p = p.next;
  } while (p !== stop);
  return m;
}

const sectorContainsSector = (m: Node, p: Node) => area(m.prev, m, p.prev) < 0 && area(p.next, m, m.next) < 0;

function isValidDiagonal(a: Node, b: Node): boolean {
  return a.next.i !== b.i && a.prev.i !== b.i && !intersectsPolygon(a, b) &&
    ((locallyInside(a, b) && locallyInside(b, a) && middleInside(a, b) && (area(a.prev, a, b.prev) !== 0 || area(a, b.prev, b) !== 0)) ||
      (equals(a, b) && area(a.prev, a, a.next) > 0 && area(b.prev, b, b.next) > 0));
}
function intersects(p1: Node, q1: Node, p2: Node, q2: Node): boolean {
  const o1 = sign(area(p1, q1, p2)), o2 = sign(area(p1, q1, q2)), o3 = sign(area(p2, q2, p1)), o4 = sign(area(p2, q2, q1));
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(p1, p2, q1)) return true;
  if (o2 === 0 && onSegment(p1, q2, q1)) return true;
  if (o3 === 0 && onSegment(p2, p1, q2)) return true;
  if (o4 === 0 && onSegment(p2, q1, q2)) return true;
  return false;
}
const onSegment = (p: Node, q: Node, r: Node) => q.x <= Math.max(p.x, r.x) && q.x >= Math.min(p.x, r.x) && q.y <= Math.max(p.y, r.y) && q.y >= Math.min(p.y, r.y);
function intersectsPolygon(a: Node, b: Node): boolean {
  let p = a;
  do {
    if (p.i !== a.i && p.next.i !== a.i && p.i !== b.i && p.next.i !== b.i && intersects(p, p.next, a, b)) return true;
    p = p.next;
  } while (p !== a);
  return false;
}
function locallyInside(a: Node, b: Node): boolean {
  return area(a.prev, a, a.next) < 0 ? area(a, b, a.next) >= 0 && area(a, a.prev, b) >= 0 : area(a, b, a.prev) < 0 || area(a, a.next, b) < 0;
}
function middleInside(a: Node, b: Node): boolean {
  let p = a, inside = false;
  const px = (a.x + b.x) / 2, py = (a.y + b.y) / 2;
  do {
    if (p.y > py !== p.next.y > py && p.next.y !== p.y && px < ((p.next.x - p.x) * (py - p.y)) / (p.next.y - p.y) + p.x) inside = !inside;
    p = p.next;
  } while (p !== a);
  return inside;
}
function splitPolygon(a: Node, b: Node): Node {
  const a2 = new Node(a.i, a.x, a.y), b2 = new Node(b.i, b.x, b.y);
  const an = a.next, bp = b.prev;
  a.next = b; b.prev = a;
  a2.next = an; an.prev = a2;
  b2.next = a2; a2.prev = b2;
  bp.next = b2; b2.prev = bp;
  return b2;
}

/**
 * Triangulate one polygon given as ring vertex ranges [start,end) of `coords` (x,z interleaved); the first range is
 * the exterior. Appends triangle indices (vertex indices into `coords`) to `out`. Triangles face +y (counter-clockwise
 * seen from above when x is east and z is south ... i.e. outward normal up for the engine's world).
 */
export function triangulateRings(coords: ArrayLike<number>, rings: Array<[number, number]>, out: number[]): void {
  if (!rings.length) return;
  const [s0, e0] = rings[0];
  if (e0 - s0 < 3) return;
  let outer = linkedList(coords, s0, e0, true);
  if (!outer || outer.next === outer.prev) return;
  if (rings.length > 1) outer = eliminateHoles(coords, rings.slice(1).filter(([s, e]) => e - s >= 3), outer);
  earcutLinked(outer, out, 0);
}

/** Triangulate every polygon of a set. Indices refer to `set.coords` vertices (vertex v = coords[2v], coords[2v+1]). */
export function triangulatePolygonSet(set: PolygonSet): Uint32Array {
  const tris: number[] = [];
  const np = set.polygonOffsets.length - 1;
  const rings: Array<[number, number]> = [];
  for (let p = 0; p < np; p++) {
    rings.length = 0;
    for (let r = set.polygonOffsets[p]; r < set.polygonOffsets[p + 1]; r++) rings.push([set.ringOffsets[r], set.ringOffsets[r + 1]]);
    triangulateRings(set.coords, rings, tris);
  }
  return Uint32Array.from(tris);
}

/** Triangulate a single polygon `p` of a set. */
export function triangulatePolygon(set: PolygonSet, p: number): Uint32Array {
  const rings: Array<[number, number]> = [];
  for (let r = set.polygonOffsets[p]; r < set.polygonOffsets[p + 1]; r++) rings.push([set.ringOffsets[r], set.ringOffsets[r + 1]]);
  const tris: number[] = [];
  triangulateRings(set.coords, rings, tris);
  return Uint32Array.from(tris);
}
