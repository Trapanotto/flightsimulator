// Cesium quantized-mesh-1.0 decoder (pure, worker-safe). Layout: docs/swisstopo-api.md §2.4.
import type { AvailRect } from './tileMath';

export interface QMHeader {
  centerX: number; centerY: number; centerZ: number;
  minHeight: number; maxHeight: number;
  sphereX: number; sphereY: number; sphereZ: number; sphereRadius: number;
  horizonX: number; horizonY: number; horizonZ: number;
}

export interface QMMetadata {
  geometricerror?: number;
  surfacearea?: number;
  leaf?: boolean;
  /** available[i] = rectangles of level (tileLevel + 1 + i). */
  available?: AvailRect[][];
}

export interface QuantizedMesh {
  header: QMHeader;
  vertexCount: number;
  /** Decoded quantized coordinates 0..32767 (u west->east, v south->north, h min->max). */
  u: Uint16Array;
  v: Uint16Array;
  h: Uint16Array;
  /** Triangle list (CCW seen from above in u/v). */
  indices: Uint16Array | Uint32Array;
  west: Uint32Array;
  south: Uint32Array;
  east: Uint32Array;
  north: Uint32Array;
  /** Oct-encoded normals (2 bytes per vertex) if the extension is present. */
  octNormals: Uint8Array | null;
  metadata: QMMetadata | null;
}

export const QM_MAX = 32767;

const zigzag = (n: number) => (n >> 1) ^ -(n & 1);

export function decodeQuantizedMesh(buf: ArrayBuffer): QuantizedMesh {
  const dv = new DataView(buf);
  const len = buf.byteLength;
  if (len < 92) throw new Error('quantized-mesh: buffer too small');
  let o = 0;
  const f64 = () => { const r = dv.getFloat64(o, true); o += 8; return r; };
  const f32 = () => { const r = dv.getFloat32(o, true); o += 4; return r; };
  const header: QMHeader = {
    centerX: f64(), centerY: f64(), centerZ: f64(),
    minHeight: f32(), maxHeight: f32(),
    sphereX: f64(), sphereY: f64(), sphereZ: f64(), sphereRadius: f64(),
    horizonX: f64(), horizonY: f64(), horizonZ: f64(),
  };
  const n = dv.getUint32(o, true); o += 4;
  if (o + n * 6 > len) throw new Error('quantized-mesh: vertex data truncated');
  const u = new Uint16Array(n), v = new Uint16Array(n), h = new Uint16Array(n);
  const readZ = (arr: Uint16Array) => {
    let acc = 0;
    for (let i = 0; i < n; i++) {
      acc += zigzag(dv.getUint16(o, true)); o += 2;
      arr[i] = acc;
    }
  };
  readZ(u); readZ(v); readZ(h);

  const wide = n > 65536;
  if (wide) { if (o % 4) o += 4 - (o % 4); } else if (o % 2) o += 1;
  const triCount = dv.getUint32(o, true); o += 4;
  const ic = triCount * 3;
  const isz = wide ? 4 : 2;
  if (o + ic * isz > len) throw new Error('quantized-mesh: index data truncated');
  const indices = n > 65535 ? new Uint32Array(ic) : new Uint16Array(ic);
  let highest = 0;
  for (let i = 0; i < ic; i++) {
    const code = wide ? dv.getUint32(o, true) : dv.getUint16(o, true); o += isz;
    indices[i] = highest - code;
    if (code === 0) highest++;
  }
  const readEdge = () => {
    const c = dv.getUint32(o, true); o += 4;
    const e = new Uint32Array(c);
    for (let i = 0; i < c; i++) { e[i] = wide ? dv.getUint32(o, true) : dv.getUint16(o, true); o += isz; }
    return e;
  };
  const west = readEdge(), south = readEdge(), east = readEdge(), north = readEdge();

  let octNormals: Uint8Array | null = null;
  let metadata: QMMetadata | null = null;
  while (o + 5 <= len) {
    const id = dv.getUint8(o); o += 1;
    const elen = dv.getUint32(o, true); o += 4;
    if (o + elen > len) break;
    if (id === 1 && elen >= n * 2) {
      octNormals = new Uint8Array(buf.slice(o, o + n * 2));
    } else if (id === 4 && elen >= 4) {
      const jl = dv.getUint32(o, true);
      try {
        const txt = new TextDecoder().decode(new Uint8Array(buf, o + 4, Math.min(jl, elen - 4)));
        metadata = JSON.parse(txt) as QMMetadata;
      } catch { metadata = null; }
    }
    o += elen;
  }
  return { header, vertexCount: n, u, v, h, indices, west, south, east, north, octNormals, metadata };
}

/** Oct-decode (Cesium octDecodeInRange, range 255) into out[off..off+2]. */
export function octDecode(x: number, y: number, out: Float64Array | number[], off = 0) {
  let fx = (x / 255) * 2 - 1, fy = (y / 255) * 2 - 1;
  const fz = 1 - Math.abs(fx) - Math.abs(fy);
  if (fz < 0) {
    const ox = fx;
    fx = (1 - Math.abs(fy)) * (ox >= 0 ? 1 : -1);
    fy = (1 - Math.abs(ox)) * (fy >= 0 ? 1 : -1);
  }
  const l = Math.hypot(fx, fy, fz) || 1;
  out[off] = fx / l; out[off + 1] = fy / l; out[off + 2] = fz / l;
  return out;
}
