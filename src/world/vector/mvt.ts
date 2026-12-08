// Dependency-free Mapbox Vector Tile (MVT, protobuf) decoder. Pure: no DOM, no fetch, runs in node/worker/main.
//
// Usage:
//   const tile = decodeMvt(rawProtobufBytes, { layers: new Set(['water', 'building']) });
//   for (const f of tile.layers.get('building')!.features) { const g = decodeGeometry(f); ... }
//
// Gzip: use `maybeGunzip(bytes)` (gzip.ts) first; browsers usually strip `Content-Encoding: gzip`
// themselves, but the swisstopo CDN also serves bodies that still start with 1f 8b.

export type MvtValue = string | number | boolean;

export const GEOM_POINT = 1;
export const GEOM_LINE = 2;
export const GEOM_POLYGON = 3;

export interface MvtFeature {
  id: number;
  /** 1 = point(s), 2 = linestring(s), 3 = polygon(s). */
  type: number;
  /** Decoded properties (key -> value). */
  props: Record<string, MvtValue>;
  /** Byte range of the packed geometry command stream inside `buf`. */
  geomStart: number;
  geomEnd: number;
  buf: Uint8Array;
}

export interface MvtLayer {
  name: string;
  version: number;
  extent: number;
  features: MvtFeature[];
}

export interface MvtTile {
  layers: Map<string, MvtLayer>;
}

export interface DecodeOptions {
  /** Only decode these source layers (others are skipped cheaply). */
  layers?: ReadonlySet<string>;
}

const utf8 = typeof TextDecoder !== 'undefined' ? new TextDecoder() : null;

class Reader {
  pos: number;
  constructor(readonly buf: Uint8Array, pos = 0, readonly end = buf.length) { this.pos = pos; }
  /** Unsigned varint up to 2^53 (higher bits are lost, irrelevant for MVT). */
  varint(): number {
    const b = this.buf;
    let p = this.pos;
    let byte = b[p++];
    let r = byte & 0x7f;
    if (byte < 0x80) { this.pos = p; return r; }
    let mul = 128;
    for (let i = 0; i < 9; i++) {
      byte = b[p++];
      r += (byte & 0x7f) * mul;
      if (byte < 0x80) break;
      mul *= 128;
    }
    this.pos = p;
    return r;
  }
  string(len: number): string {
    const s = this.buf.subarray(this.pos, this.pos + len);
    this.pos += len;
    if (utf8) return utf8.decode(s);
    let out = '';
    for (let i = 0; i < s.length; i++) out += String.fromCharCode(s[i]);
    return out;
  }
  skip(wire: number) {
    switch (wire) {
      case 0: this.varint(); break;
      case 1: this.pos += 8; break;
      case 2: this.pos += this.varint(); break;
      case 5: this.pos += 4; break;
      default: throw new Error('mvt: bad wire type ' + wire);
    }
  }
}

function zigzag64(n: number): number { return n % 2 === 1 ? -(n + 1) / 2 : n / 2; }

function readValue(r: Reader, end: number): MvtValue {
  let v: MvtValue = '';
  const dv = new DataView(r.buf.buffer, r.buf.byteOffset, r.buf.byteLength);
  while (r.pos < end) {
    const tag = r.varint();
    const field = tag >>> 3, wire = tag & 7;
    switch (field) {
      case 1: v = r.string(r.varint()); break;
      case 2: v = dv.getFloat32(r.pos, true); r.pos += 4; break;
      case 3: v = dv.getFloat64(r.pos, true); r.pos += 8; break;
      case 4: { const n = r.varint(); v = n; break; } // int64 (negatives need 10 bytes; rare)
      case 5: v = r.varint(); break;
      case 6: v = zigzag64(r.varint()); break;
      case 7: v = r.varint() !== 0; break;
      default: r.skip(wire);
    }
  }
  return v;
}

function readLayer(buf: Uint8Array, start: number, end: number, want: ReadonlySet<string> | undefined): MvtLayer | null {
  const r = new Reader(buf, start, end);
  let name = '';
  let version = 1;
  let extent = 4096;
  const keys: string[] = [];
  const values: MvtValue[] = [];
  const featRanges: number[] = []; // start,end pairs
  // First pass: name (usually first) – we must see it before deciding to skip, so read all cheaply.
  while (r.pos < end) {
    const tag = r.varint();
    const field = tag >>> 3, wire = tag & 7;
    if (field === 1 && wire === 2) name = r.string(r.varint());
    else if (field === 15 && wire === 0) version = r.varint();
    else if (field === 5 && wire === 0) extent = r.varint();
    else if (field === 2 && wire === 2) { const len = r.varint(); featRanges.push(r.pos, r.pos + len); r.pos += len; }
    else if (field === 3 && wire === 2) keys.push(r.string(r.varint()));
    else if (field === 4 && wire === 2) { const len = r.varint(); const e = r.pos + len; values.push(readValue(r, e)); r.pos = e; }
    else r.skip(wire);
  }
  if (want && !want.has(name)) return null;
  const features: MvtFeature[] = [];
  for (let i = 0; i < featRanges.length; i += 2) {
    const fr = new Reader(buf, featRanges[i], featRanges[i + 1]);
    let id = 0, type = 0, gs = 0, ge = 0;
    const props: Record<string, MvtValue> = {};
    while (fr.pos < fr.end) {
      const tag = fr.varint();
      const field = tag >>> 3, wire = tag & 7;
      if (field === 1 && wire === 0) id = fr.varint();
      else if (field === 3 && wire === 0) type = fr.varint();
      else if (field === 2 && wire === 2) {
        const len = fr.varint(); const e = fr.pos + len;
        while (fr.pos < e) {
          const k = fr.varint(), v = fr.varint();
          if (k < keys.length && v < values.length) props[keys[k]] = values[v];
        }
      } else if (field === 4 && wire === 2) { const len = fr.varint(); gs = fr.pos; ge = fr.pos + len; fr.pos = ge; }
      else fr.skip(wire);
    }
    features.push({ id, type, props, geomStart: gs, geomEnd: ge, buf });
  }
  return { name, version, extent, features };
}

/** Decode the layer structure + attributes of a (raw, ungzipped) MVT. Geometry is decoded lazily via `decodeGeometry`. */
export function decodeMvt(buf: Uint8Array, opts: DecodeOptions = {}): MvtTile {
  const layers = new Map<string, MvtLayer>();
  const r = new Reader(buf);
  while (r.pos < r.end) {
    const tag = r.varint();
    const field = tag >>> 3, wire = tag & 7;
    if (field === 3 && wire === 2) {
      const len = r.varint();
      const e = r.pos + len;
      const layer = readLayer(buf, r.pos, e, opts.layers);
      if (layer) {
        const prev = layers.get(layer.name);
        if (prev) prev.features.push(...layer.features); else layers.set(layer.name, layer);
      }
      r.pos = e;
    } else r.skip(wire);
  }
  return { layers };
}

/**
 * Decode a feature's geometry into parts.
 * - points: ONE part holding all points as interleaved x,y.
 * - lines: one part per linestring (interleaved x,y, absolute tile units).
 * - polygons: one part per ring, NOT repeating the first vertex at the end. Use `classifyRings`.
 */
export function decodeGeometry(f: MvtFeature): Int32Array[] {
  const r = new Reader(f.buf, f.geomStart, f.geomEnd);
  const parts: Int32Array[] = [];
  let cur: number[] = [];
  let x = 0, y = 0;
  const isPoint = f.type === GEOM_POINT;
  const flush = () => { if (cur.length) { parts.push(Int32Array.from(cur)); cur = []; } };
  while (r.pos < r.end) {
    const ci = r.varint();
    const cmd = ci & 7;
    let count = ci >>> 3;
    if (cmd === 7) { // ClosePath
      if (!isPoint) flush();
      continue;
    }
    if (cmd === 1 && !isPoint) flush(); // MoveTo starts a new part
    while (count-- > 0) {
      const dx = r.varint(), dy = r.varint();
      x += (dx >>> 1) ^ -(dx & 1);
      y += (dy >>> 1) ^ -(dy & 1);
      cur.push(x, y);
    }
  }
  flush();
  return parts;
}

/** Signed area (shoelace, tile y-down) of an interleaved ring. Positive = exterior ring per the MVT spec. */
export function ringArea(ring: ArrayLike<number>): number {
  const n = ring.length / 2;
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += ring[2 * j] * ring[2 * i + 1] - ring[2 * i] * ring[2 * j + 1];
  return a / 2;
}

/**
 * Group rings into polygons by winding: a ring with positive area starts a new polygon (exterior),
 * negative-area rings are holes of the most recent exterior. Zero-area rings are dropped; holes
 * before the first exterior are dropped.
 */
export function classifyRings(rings: Int32Array[]): Int32Array[][] {
  const polys: Int32Array[][] = [];
  for (const ring of rings) {
    if (ring.length < 6) continue;
    const a = ringArea(ring);
    if (a > 0) polys.push([ring]);
    else if (a < 0 && polys.length) polys[polys.length - 1].push(ring);
  }
  return polys;
}
